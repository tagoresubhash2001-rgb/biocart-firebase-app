/**
 * Real customer reviews (owner rules, 20 Dec 2026).
 *
 * - Only a buyer whose item was delivered can review it: per product, or the whole order.
 * - 1–5 stars; each star has a meaning and two preset reason chips; optional text and up to 3 photos.
 * - Reviews are written only by this server function (never straight from the browser), shown on the
 *   product page when published, and only an administrator can edit, hide or delete them. Vendors cannot.
 * - The product's rating and review count are recomputed from published product reviews on every change,
 *   so no rating is ever invented.
 *
 * Keep STAR_MEANING / STAR_REASONS in step with src/constants/reviewReasons.ts.
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getStorage } from 'firebase-admin/storage';
import { createHash, randomUUID } from 'node:crypto';
import { db, REGION, getCaller, rateLimit } from './core';

export const STAR_MEANING: Record<number, string> = { 1: 'Very poor', 2: 'Poor', 3: 'Average', 4: 'Good', 5: 'Excellent' };
export const STAR_REASONS: Record<number, [string, string]> = {
  1: ['Poor quality', 'Not as described'],
  2: ['Below expectations', 'Damaged packing'],
  3: ['Okay for the price', 'Slow results'],
  4: ['Good quality', 'Fast delivery'],
  5: ['Excellent results', 'Great value'],
};

const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

const isDelivered = (vo: any) => String(vo?.status || '') === 'delivered' || String(vo?.shipmentStatus || '') === 'delivered';

export function reviewDocId(orderId: string, productId: string | null, uid: string) {
  return `${orderId}__${productId || 'order'}__${uid}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 300);
}

/** "Anita Sharma" → "Anita S." — the public name on a review. */
export function publicName(raw: unknown) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'BioCart customer';
  return parts.length === 1 ? parts[0].slice(0, 30) : `${parts[0].slice(0, 30)} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function validateReviewInput(d: any) {
  const rating = Number(d?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpsError('invalid-argument', 'Choose 1 to 5 stars.');
  const allowed = STAR_REASONS[rating];
  const reasons = Array.isArray(d?.reasons) ? Array.from(new Set(d.reasons.map((x: any) => String(x)))) as string[] : [];
  if (reasons.some((r) => !allowed.includes(r))) throw new HttpsError('invalid-argument', 'Pick reasons shown for the stars you chose.');
  const text = typeof d?.text === 'string' ? d.text.replace(/[<>]/g, '').trim().slice(0, 1000) : '';
  const photos = Array.isArray(d?.photos) ? d.photos.filter((p: any) => typeof p === 'string') : [];
  if (photos.length > MAX_PHOTOS) throw new HttpsError('invalid-argument', `Add up to ${MAX_PHOTOS} photos.`);
  return { rating, reasons, text, photos };
}

async function savePhoto(reviewId: string, dataUrl: string, i: number): Promise<string> {
  if (/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/reviews%2F/.test(dataUrl)) return dataUrl; // already uploaded (edit)
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new HttpsError('invalid-argument', 'Photos must be JPG, PNG or WebP.');
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new HttpsError('invalid-argument', 'Each photo must be 3 MB or smaller.');
  const ok = m[1] === 'image/jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8
    : m[1] === 'image/png' ? bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))
    : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!ok) throw new HttpsError('invalid-argument', 'A photo file is damaged or not an image.');
  const bucket = getStorage().bucket();
  const path = `reviews/${reviewId}/${i}_${randomUUID().slice(0, 8)}.${m[1].split('/')[1].replace('jpeg', 'jpg')}`;
  const token = createHash('sha256').update(`biocart-review-${path}`).digest('hex');
  await bucket.file(path).save(bytes, { resumable: false, metadata: { contentType: m[1], cacheControl: 'public, max-age=31536000', metadata: { firebaseStorageDownloadTokens: token } } });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

export const submitProductReview = onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  const caller = await getCaller(request.auth);
  if (caller.status === 'suspended' || caller.status === 'blocked') throw new HttpsError('permission-denied', 'This account cannot post reviews.');
  await rateLimit(`review_${caller.uid}`, 20, 600);
  const orderId = String(request.data?.orderId || '').trim();
  const productId = request.data?.productId ? String(request.data.productId).trim() : null;
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(orderId) || (productId && !/^[A-Za-z0-9_-]{1,200}$/.test(productId))) {
    throw new HttpsError('invalid-argument', 'Order or product not recognised.');
  }
  const input = validateReviewInput(request.data);

  const orderRef = db().collection('orders').doc(orderId);
  const [order, subs] = await Promise.all([orderRef.get(), orderRef.collection('vendor_orders').get()]);
  if (!order.exists || String(order.data()?.userId || '') !== caller.uid) {
    throw new HttpsError('permission-denied', 'You can review only your own orders.');
  }
  let productName = '';
  let vendorId: string | null = null;
  if (productId) {
    const sub = subs.docs.find((s) => (s.data().items || []).some((it: any) => String(it.productId) === productId));
    if (!sub) throw new HttpsError('failed-precondition', 'This product is not in that order.');
    if (!isDelivered(sub.data())) throw new HttpsError('failed-precondition', 'You can review this product after it is delivered.');
    const item = (sub.data().items || []).find((it: any) => String(it.productId) === productId);
    productName = String(item?.name || '');
    vendorId = String(sub.data().vendorId || sub.id);
  } else if (!subs.docs.some((s) => isDelivered(s.data()))) {
    throw new HttpsError('failed-precondition', 'You can review the order after it is delivered.');
  }

  const id = reviewDocId(orderId, productId, caller.uid);
  const ref = db().collection('reviews').doc(id);
  const prior = await ref.get();
  const photos: string[] = [];
  for (let i = 0; i < input.photos.length; i++) photos.push(await savePhoto(id, input.photos[i], i));
  const now = new Date().toISOString();
  const name = publicName(caller.data?.name || caller.data?.displayName || order.data()?.shippingAddress?.name || '');
  await ref.set({
    id,
    kind: productId ? 'product' : 'order',
    orderId,
    productId: productId || null,
    productName,
    vendorId,
    userId: caller.uid,
    user: name,
    reviewerName: name,
    rating: input.rating,
    ratingMeaning: STAR_MEANING[input.rating],
    reasons: input.reasons,
    comment: input.text,
    photos,
    verifiedPurchase: true,
    // An admin's "hidden" decision survives the customer editing the review.
    status: prior.exists && prior.data()?.status === 'hidden' ? 'hidden' : 'published',
    isApproved: true,
    date: now.slice(0, 10),
    updatedAt: now,
    ...(prior.exists ? { editedAt: now } : { createdAt: now }),
  }, { merge: true });
  return { success: true, reviewId: id, edited: prior.exists };
});

/** Recomputes a product's rating and review count from its published product reviews. */
export async function recomputeProductRating(productId: string) {
  if (!productId) return;
  const snap = await db().collection('reviews').where('productId', '==', productId).where('status', '==', 'published').get();
  const ratings = snap.docs.filter((d) => d.data().kind !== 'order').map((d) => Number(d.data().rating)).filter((r) => r >= 1 && r <= 5);
  const count = ratings.length;
  const avg = count ? Math.round((ratings.reduce((a, b) => a + b, 0) / count) * 10) / 10 : 0;
  const prod = db().collection('products').doc(productId);
  if (!(await prod.get()).exists) return;
  await prod.update({ rating: avg, reviewsCount: count, ratingUpdatedAt: new Date().toISOString() });
}

export const onReviewWritten = onDocumentWritten({ document: 'reviews/{reviewId}', region: REGION }, async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  const ids = new Set([before?.productId, after?.productId].filter(Boolean).map(String));
  for (const pid of ids) await recomputeProductRating(pid);
});
