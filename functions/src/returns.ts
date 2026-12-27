/**
 * Customer return requests (policy page: "7-day transit damage replacement or refund", with photos).
 *
 * - The buyer asks for one seller's delivered items, within 7 days of delivery, with a reason and at least one photo.
 * - One request per seller parcel. A request never moves money: BioCart decides, and a refund still goes
 *   through processOrderRefund (which needs the cancel/refund level).
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getStorage } from 'firebase-admin/storage';
import { randomUUID } from 'node:crypto';
import { db, REGION, getCaller, requireAccess, rateLimit, audit } from './core';

export const RETURN_WINDOW_DAYS = 7;
/** Keep in step with src/constants/returnRequests.ts. */
export const RETURN_REASONS = ['Damaged or leaking', 'Wrong product', 'Item missing', 'Quality problem'];
const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

export const returnRequestId = (orderId: string, vendorId: string) => `${orderId}__${vendorId}`;

export function returnWindowOpen(deliveredAt: unknown, now = Date.now()): boolean {
  const t = new Date(String(deliveredAt || '')).getTime();
  return Number.isFinite(t) && now - t <= RETURN_WINDOW_DAYS * 86400_000;
}

function photoBytes(dataUrl: unknown): { bytes: Buffer; type: string } {
  const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new HttpsError('invalid-argument', 'Photos must be JPG, PNG or WebP.');
  const bytes = Buffer.from(m[2], 'base64');
  const isImage = m[1] === 'image/jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8
    : m[1] === 'image/png' ? bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))
    : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!isImage || bytes.length > MAX_PHOTO_BYTES) throw new HttpsError('invalid-argument', 'Each photo must be a real image of 3 MB or less.');
  return { bytes, type: m[1] };
}

export const requestReturn = onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  const caller = await getCaller(request.auth);
  if (['suspended', 'blocked'].includes(String(caller.status))) throw new HttpsError('permission-denied', 'This account cannot ask for a return.');
  await rateLimit(`return_${caller.uid}`, 10, 600);
  const orderId = String(request.data?.orderId || '').trim();
  const vendorId = String(request.data?.vendorId || '').trim();
  if (![orderId, vendorId].every((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id))) throw new HttpsError('invalid-argument', 'Order not recognised.');
  const reason = String(request.data?.reason || '');
  if (!RETURN_REASONS.includes(reason)) throw new HttpsError('invalid-argument', 'Choose what went wrong.');
  const wants = request.data?.wants === 'replacement' ? 'replacement' : 'refund';
  const details = String(request.data?.details || '').replace(/[<>]/g, '').trim().slice(0, 1000);
  const rawPhotos: unknown[] = Array.isArray(request.data?.photos) ? request.data.photos : [];
  if (rawPhotos.length < 1 || rawPhotos.length > MAX_PHOTOS) throw new HttpsError('invalid-argument', `Add 1 to ${MAX_PHOTOS} photos of the problem.`);
  const photos = rawPhotos.map(photoBytes);

  const orderRef = db().collection('orders').doc(orderId);
  const ref = db().collection('return_requests').doc(returnRequestId(orderId, vendorId));
  const [order, sub, prior] = await db().getAll(orderRef, orderRef.collection('vendor_orders').doc(vendorId), ref);
  if (!order.exists || order.data()!.userId !== caller.uid) throw new HttpsError('permission-denied', 'You can ask only for your own orders.');
  if (!sub.exists || sub.data()!.status !== 'delivered') throw new HttpsError('failed-precondition', 'A return can be asked for only after the parcel is delivered.');
  if (!returnWindowOpen(sub.data()!.deliveredAt)) throw new HttpsError('failed-precondition', `Returns can be asked for within ${RETURN_WINDOW_DAYS} days of delivery. Please contact BioCart support.`);
  if (prior.exists) throw new HttpsError('already-exists', 'You have already asked for a return for these items.');

  const bucket = getStorage().bucket();
  const photoUrls = await Promise.all(photos.map(async ({ bytes, type }) => {
    const path = `return_requests/${ref.id}/${randomUUID()}.${type.split('/')[1]}`;
    const token = randomUUID();
    await bucket.file(path).save(bytes, { resumable: false, metadata: { contentType: type, metadata: { firebaseStorageDownloadTokens: token } } });
    return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  }));
  const now = new Date().toISOString();
  const so = sub.data()!;
  const items = (so.items || []).map((it: any) => ({ productId: it.productId, name: it.name, quantity: it.quantity }));
  // create(): of two taps at the same moment only one goes in.
  await ref.create({
    id: ref.id, orderId, vendorId, vendorName: so.vendorStoreName || '', userId: caller.uid, customerName: order.data()!.shippingAddress?.name || '',
    items, amountPaise: so.customerPaidPaise || 0, reason, details, wants, photos: photoUrls, status: 'requested',
    deliveredAt: so.deliveredAt, createdAt: now, updatedAt: now,
  }).catch((e: any) => {
    if (e?.code === 6) throw new HttpsError('already-exists', 'You have already asked for a return for these items.');
    throw e;
  });
  const [admins, vendor] = await Promise.all([
    db().collection('users').where('role', 'in', ['admin', 'super_admin']).get(),
    db().collection('vendors').doc(vendorId).get(),
  ]);
  const batch = db().batch();
  const notify = (userId: string, extra: object) => batch.set(db().collection('notifications').doc(`return_${ref.id}_${userId}`), {
    userId, type: 'return_requested', orderId, title: `Return asked · ${orderId}`, message: `${reason}: ${items.map((it: any) => it.name).join(', ')}`.slice(0, 300),
    createdAt: now, read: false, ...extra,
  });
  admins.docs.filter((d) => d.data().status === 'active').slice(0, 400).forEach((a) => notify(a.id, {}));
  const ownerUid = vendor.data()?.ownerUid;
  if (ownerUid) notify(ownerUid, { vendorId });
  await batch.commit();
  await audit(caller.uid, 'return_requested', 'order', orderId, { vendorId, reason, wants });
  return { success: true, id: ref.id };
});

/** BioCart's answer. "refunded" is recorded only when the seller's items on the order were really refunded. */
export const decideReturnRequest = onCall({ region: REGION }, async (request) => {
  const caller = await requireAccess(request.auth, 'orders', 'edit');
  const id = String(request.data?.id || '');
  const decision = String(request.data?.decision || '');
  const note = String(request.data?.note || '').trim().slice(0, 500);
  if (!/^[A-Za-z0-9_-]{3,260}$/.test(id) || !['replacement_approved', 'refunded', 'rejected'].includes(decision)) throw new HttpsError('invalid-argument', 'Unknown return decision.');
  if (decision === 'rejected' && note.length < 3) throw new HttpsError('invalid-argument', 'Write the reason the customer will see.');
  const ref = db().collection('return_requests').doc(id);
  const r = await db().runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Return request not found.');
    const cur = snap.data()!;
    if (cur.status !== 'requested') throw new HttpsError('failed-precondition', 'This return request is already answered.');
    if (decision === 'refunded') {
      const so = (await t.get(db().collection('orders').doc(cur.orderId).collection('vendor_orders').doc(cur.vendorId))).data();
      if (so?.earnings?.state !== 'reversed') throw new HttpsError('failed-precondition', 'Start the refund first.');
    }
    const now = new Date().toISOString();
    t.update(ref, { status: decision, note: note || null, decidedBy: caller.uid, decidedAt: now, updatedAt: now });
    t.set(db().collection('notifications').doc(`return_${id}_decision`), {
      userId: cur.userId, type: 'return_decided', orderId: cur.orderId, title: `Return update · ${cur.orderId}`,
      message: decision === 'rejected' ? `Your return request was not accepted: ${note}` : decision === 'refunded' ? 'Your return is accepted. The refund has been started.' : 'Your return is accepted. BioCart will send a replacement.',
      createdAt: now, read: false,
    });
    return cur;
  });
  await audit(caller.uid, `return_${decision}`, 'order', r.orderId, { vendorId: r.vendorId, note });
  return { success: true, status: decision };
});
