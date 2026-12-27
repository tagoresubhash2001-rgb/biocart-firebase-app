import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { db, REGION, requireAccess, audit, nowIso } from './core';

/** Content fields a vendor may propose for a live product (mirrors submitProductChange). */
const CONTENT_KEYS = [
  'name', 'description', 'shortDescription', 'images', 'image', 'price', 'mrp', 'weightVariants', 'selectedVariant', 'sizePrices',
  'category', 'categoryId', 'subCategory', 'sku', 'features', 'benefits', 'usageInstructions', 'howToUse', 'ingredients',
  'materials', 'dimensions', 'badge', 'faqs', 'tags', 'unit', 'weightGrams', 'lengthCm', 'widthCm', 'heightCm', 'hsnCode',
  'minOrderQuantity', 'maxOrderQuantity', 'quantityLabel', 'netQuantity', 'netUnit', 'seoTitle', 'seoDescription',
];

/**
 * Admin decision on a vendor's proposed changes to a live product.
 * approve → the pending fields are applied to the live product (customers see them at once via listeners).
 * reject  → the live product is unchanged; the vendor sees the reason.
 * Idempotent: a second call after the decision is a no-op.
 */
export const reviewProductChange = onCall({ region: REGION }, async (request) => {
  const admin = await requireAccess(request.auth, 'products', 'edit');
  const productId = String(request.data?.productId || '').slice(0, 200);
  const action = String(request.data?.action || '');
  const feedback = String(request.data?.feedback || '').trim().slice(0, 2000);
  if (!productId) throw new HttpsError('invalid-argument', 'Product is required.');
  if (!['approve', 'reject'].includes(action)) throw new HttpsError('invalid-argument', 'Choose approve or reject.');
  if (action === 'reject' && !feedback) throw new HttpsError('invalid-argument', 'Give the vendor a reason for rejecting the change.');

  const ref = db().collection('products').doc(productId);
  const result = await db().runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Product not found.');
    const p = snap.data()!;
    if (p.pendingChangesStatus !== 'pending' || !p.pendingChanges) return { alreadyDone: true, vendorId: p.vendorId, name: p.name };
    const now = nowIso();
    if (action === 'approve') {
      const apply: Record<string, any> = {};
      for (const k of CONTENT_KEYS) if (k in p.pendingChanges) apply[k] = p.pendingChanges[k];
      if (Number(apply.price ?? p.price) > Number(apply.mrp ?? p.mrp ?? Infinity)) {
        throw new HttpsError('failed-precondition', 'Selling price in the proposed change is above MRP. Reject it with a reason.');
      }
      t.update(ref, {
        ...apply,
        pendingChanges: null, pendingChangesStatus: 'approved', pendingChangesFeedback: null,
        pendingChangesReviewedAt: now, pendingChangesReviewedBy: admin.uid, updatedAt: now,
      });
    } else {
      t.update(ref, {
        pendingChanges: null, pendingChangesStatus: 'rejected', pendingChangesFeedback: feedback,
        pendingChangesReviewedAt: now, pendingChangesReviewedBy: admin.uid, updatedAt: now,
      });
    }
    return { alreadyDone: false, vendorId: p.vendorId, name: p.name };
  });

  if (!result.alreadyDone) {
    const vendorSnap = result.vendorId ? await db().collection('vendors').doc(result.vendorId).get() : null;
    const ownerUid = vendorSnap?.data()?.ownerUid || result.vendorId;
    await db().collection('notifications').doc(`product_change_${productId}_${Date.now()}`).set({
      userId: ownerUid,
      vendorId: result.vendorId,
      type: action === 'approve' ? 'product_change_approved' : 'product_change_rejected',
      title: action === 'approve' ? 'Product changes approved' : 'Product changes not approved',
      message: action === 'approve'
        ? `Your changes to “${result.name}” are now live.`
        : `Your changes to “${result.name}” were not approved: ${feedback}`,
      productId,
      createdAt: nowIso(),
      read: false,
    });
    await audit(admin.uid, `product_change_${action}`, 'product', productId, { feedback });
  }
  return { success: true, alreadyDone: result.alreadyDone };
});
