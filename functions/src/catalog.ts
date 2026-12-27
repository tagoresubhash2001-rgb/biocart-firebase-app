import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { createHash, randomUUID } from 'node:crypto';
import { getStorage } from 'firebase-admin/storage';
import { db, REGION, getCaller, requireAccess, staffCan, callerOwnsApprovedVendor, audit } from './core';
import { applyStockOnHand } from './policyAdmin';
import { owesOnboardingFee } from './onboardingFee';
import { normalizeUnit, formatQuantity, quantityToGrams, buildSeoTitle, buildSeoDescription, buildDefaultDescription } from './productText';

type CatalogProduct = {
  id: string;
  name: string;
  description: string;
  category: string;
  categoryId?: string;
  originalPrice: number;
  mrp: number;
  price: number;
  image: string;
  images?: string[];
  weight?: number;
  unit?: string;
  stockQuantity?: number;
  variants?: string[];
  seoTitle?: string;
  seoDescription?: string;
};

/** Most products a vendor can send in one bulk submission. Keep in step with the web and Android forms. */
export const MAX_BATCH = 200;

const clean = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

function isVendorAsset(path: string, vendorId: string, batchId: string, submissionId: string): boolean {
  return (
    typeof path === 'string' &&
    path.startsWith(`vendor_catalog_submissions/${vendorId}/${batchId}/${submissionId}/`) &&
    !path.includes('..')
  );
}

function toGrams(weight?: number, unit?: string): number | undefined {
  return quantityToGrams(weight, unit);
}

export const MAX_EXTRA_IMAGES = 3;
export const MIN_TOTAL_IMAGES = 2;

/** Keeps the 4-image theme marker (e.g. "biocart-theme1-details-auto") from the source file name. */
export function themeMarkerFromPath(sourcePath: string): string {
  const name = decodeURIComponent(String(sourcePath || '').split('?')[0].split('/').pop() || '');
  const m = name.match(/biocart-theme1-[a-z0-9]+(?:-auto)?/i);
  return m ? `_${m[0].toLowerCase()}` : '';
}

async function publishAsset(
  sourcePath: string,
  productId: string,
  submissionId: string,
  index: number
): Promise<string> {
  const bucket = getStorage().bucket();
  const source = bucket.file(sourcePath);
  const [metadata] = await source.getMetadata();
  const [buffer] = await source.download();
  const publicPath = `products/vendor/${productId}/${submissionId}_${index}${themeMarkerFromPath(sourcePath)}`;
  const token = createHash('sha256').update(`biocart-published-${submissionId}-${index}`).digest('hex');
  await bucket.file(publicPath).save(buffer, {
    resumable: false,
    metadata: {
      contentType: metadata.contentType || 'image/jpeg',
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(publicPath)}?alt=media&token=${token}`;
}

export const uploadVendorCatalogAsset = onCall({ region: REGION, timeoutSeconds: 120 }, async (request) => {
  const vendorId = clean(request.data?.vendorId, 128);
  const caller = await getCaller(request.auth);
  const isAdmin =
    (['admin', 'super_admin'].includes(String(caller.role)) &&
      caller.status === 'active' &&
      request.auth?.token?.email_verified === true) ||
    (await staffCan(caller, 'approvals', 'edit'));
  if (!isAdmin) await vendorContext(request.auth, vendorId);
  if (
    !/^[a-zA-Z0-9_-]{12,80}$/.test(clean(request.data?.batchId, 80)) ||
    !/^[a-zA-Z0-9_-]{12,80}$/.test(clean(request.data?.submissionId, 80))
  ) {
    throw new HttpsError('invalid-argument', 'Invalid batch or product submission ID.');
  }
  const dataUrl = request.data?.dataUrl;
  if (typeof dataUrl !== 'string' || dataUrl.length > 9_000_000) {
    throw new HttpsError('invalid-argument', 'Image must be 6 MB or smaller.');
  }
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new HttpsError('invalid-argument', 'Upload a JPEG, PNG, or WebP image.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 6 * 1024 * 1024) {
    throw new HttpsError('invalid-argument', 'Image must be 6 MB or smaller.');
  }
  const validSignature =
    match[1] === 'image/jpeg'
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : match[1] === 'image/png'
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!validSignature) {
    throw new HttpsError('invalid-argument', 'The file contents do not match the selected image type.');
  }
  const safeName = clean(request.data?.filename, 120).replace(/[^a-zA-Z0-9._-]/g, '_') || 'image';
  const path = `vendor_catalog_submissions/${vendorId}/${request.data.batchId}/${request.data.submissionId}/${randomUUID()}_${safeName}`;
  await getStorage()
    .bucket()
    .file(path)
    .save(bytes, { resumable: false, metadata: { contentType: match[1], cacheControl: 'private, no-store' } });
  return { success: true, path };
});

/** Authorized download/preview helper for private vendor catalog submission images. */
export const getVendorCatalogAsset = onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  const path = clean(request.data?.path, 2048);
  if (!path || path.includes('..') || !path.startsWith('vendor_catalog_submissions/')) {
    throw new HttpsError('invalid-argument', 'Invalid private catalog asset path.');
  }
  const segments = path.split('/');
  const vendorId = segments[1] || '';
  if (!vendorId) throw new HttpsError('invalid-argument', 'Missing vendor scope in path.');
  const caller = await getCaller(request.auth);
  const isAdmin =
    (['admin', 'super_admin'].includes(String(caller.role)) &&
      caller.status === 'active' &&
      request.auth?.token?.email_verified === true) ||
    (await staffCan(caller, 'approvals', 'view'));
  if (!isAdmin) await vendorContext(request.auth, vendorId);

  const file = getStorage().bucket().file(path);
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError('not-found', 'Catalog asset not found.');
  const [metadata] = await file.getMetadata();
  const [buffer] = await file.download();
  const contentType = metadata.contentType || 'image/jpeg';
  return {
    success: true,
    contentType,
    dataUrl: `data:${contentType};base64,${buffer.toString('base64')}`,
  };
});

function validateProduct(raw: any, requireComplete = true): CatalogProduct {
  const p = raw || {};
  const name = clean(p.name, 200);
  const description = clean(p.description, 5000);
  const category = clean(p.category, 120);
  const image = clean(p.image, 2048);
  const originalPrice = p.originalPrice === '' || p.originalPrice === undefined ? 0 : Number(p.originalPrice);
  const mrp = p.mrp === '' || p.mrp === undefined ? 0 : Number(p.mrp);
  const price = p.price === '' || p.price === undefined ? 0 : Number(p.price);
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(String(p.id || ''))) {
    throw new HttpsError('invalid-argument', 'Invalid product submission ID.');
  }
  // Description is optional: when it is left empty, a plain one is written from the product's facts at publish.
  if (requireComplete && (!name || !category || !image)) {
    throw new HttpsError('invalid-argument', 'Image, name and category are required.');
  }
  const weightNum = Number(p.weight);
  const unit = normalizeUnit(p.unit);
  if (requireComplete && !(Number.isFinite(weightNum) && weightNum > 0 && unit)) {
    throw new HttpsError('invalid-argument', `“${name || 'A product'}”: enter the quantity (e.g. 500) and its unit (g, kg, ml, L, pcs or pack).`);
  }
  if (requireComplete && ![originalPrice, mrp, price].every((n) => Number.isFinite(n) && n > 0 && n <= 10_000_000)) {
    throw new HttpsError('invalid-argument', 'All three prices must be greater than zero.');
  }
  if (
    !requireComplete &&
    [p.originalPrice, p.mrp, p.price].some(
      (v) => v !== '' && v !== undefined && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 10_000_000)
    )
  ) {
    throw new HttpsError('invalid-argument', 'Prices must be valid non-negative amounts.');
  }
  if (requireComplete && price > mrp) {
    throw new HttpsError('invalid-argument', 'BioCart Selling Price cannot exceed MRP.');
  }
  // Owner rule (25 Dec 2026): 4 photos per product = 1 main + up to 3 more; at least 2 in total.
  const images = Array.isArray(p.images)
    ? p.images
        .slice(0, MAX_EXTRA_IMAGES)
        .map((x: unknown) => clean(x, 2048))
        .filter(Boolean)
    : [];
  if (requireComplete && 1 + images.length < MIN_TOTAL_IMAGES) {
    throw new HttpsError('invalid-argument', `“${name || 'A product'}”: add at least ${MIN_TOTAL_IMAGES} photos (1 main + 1 more). Up to 4 photos per product.`);
  }
  const stockQuantity =
    p.stockQuantity === '' || p.stockQuantity === undefined
      ? 0
      : Number.isInteger(Number(p.stockQuantity)) && Number(p.stockQuantity) >= 0
      ? Number(p.stockQuantity)
      : -1;
  if (stockQuantity < 0) {
    throw new HttpsError('invalid-argument', 'Stock Quantity must be a non-negative whole number.');
  }
  return {
    id: p.id,
    name,
    description,
    category,
    categoryId: clean(p.categoryId, 128),
    originalPrice,
    mrp,
    price,
    image,
    images,
    weight: Number.isFinite(weightNum) && weightNum > 0 ? weightNum : undefined,
    unit: unit || clean(p.unit, 32),
    seoTitle: clean(p.seoTitle, 70) || undefined,
    seoDescription: clean(p.seoDescription, 170) || undefined,
    stockQuantity,
    variants: Array.isArray(p.variants)
      ? p.variants
          .slice(0, 20)
          .map((x: unknown) => clean(x, 100))
          .filter(Boolean)
      : [],
  };
}

async function vendorContext(auth: any, vendorId: string) {
  if (auth?.token?.email_verified !== true && !auth?.token?.phone_number) {
    throw new HttpsError('permission-denied', 'Verify your email or mobile number before uploading product catalogs.');
  }
  const caller = await getCaller(auth);
  if (!(await callerOwnsApprovedVendor(caller, vendorId))) {
    throw new HttpsError('permission-denied', 'An active verified vendor account is required (approved by BioCart Admin) before creating or submitting products.');
  }
  return caller;
}

/** Save drafts or submit a batch. The server derives identity; submitted products remain private. */
export const saveVendorCatalog = onCall({ region: REGION, timeoutSeconds: 120 }, async (request) => {
  const vendorId = clean(request.data?.vendorId, 128);
  const products = request.data?.products;
  const caller = await vendorContext(request.auth, vendorId);
  if (!Array.isArray(products) || products.length < 1 || products.length > MAX_BATCH) {
    throw new HttpsError('invalid-argument', `A batch must contain 1–${MAX_BATCH} products.`);
  }
  const batchId = clean(request.data?.batchId, 80) || db().collection('vendor_catalog_batches').doc().id;
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(batchId)) {
    throw new HttpsError('invalid-argument', 'Invalid batch ID.');
  }
  const status = request.data?.submit === true ? 'PENDING_REVIEW' : 'DRAFT';
  const normalized = products.map((p: any) => validateProduct(p, status !== 'DRAFT'));
  if (new Set(normalized.map((p) => p.id)).size !== normalized.length) {
    throw new HttpsError('invalid-argument', 'Duplicate product submission IDs are not allowed.');
  }
  const now = new Date().toISOString();
  const vendorDoc = await db().collection('vendors').doc(vendorId).get();
  const vendorName = vendorDoc.data()?.storeName || vendorDoc.data()?.businessName || '';
  const refs = normalized.map((p) => db().collection('vendor_catalog_submissions').doc(p.id));
  const existing = await db().getAll(...refs);
  existing.forEach((snap) => {
    if (!snap.exists) return;
    const prior = snap.data()!;
    if (prior.vendorId !== vendorId) {
      throw new HttpsError('permission-denied', 'A submission ID belongs to another vendor.');
    }
  });
  // Safe retry: if the network dropped after a successful submit (or the button was pressed twice),
  // the same batch arrives again with every product already PENDING_REVIEW in this batch → answer
  // "done" without writing anything or notifying admins a second time.
  if (
    status === 'PENDING_REVIEW' &&
    existing.every((snap) => snap.exists && snap.data()!.status === 'PENDING_REVIEW' && snap.data()!.batchId === batchId)
  ) {
    return { success: true, batchId, count: normalized.length, status, alreadySubmitted: true };
  }
  existing.forEach((snap) => {
    if (!snap.exists) return;
    if (!['DRAFT', 'REVISION_REQUIRED'].includes(String(snap.data()!.status))) {
      throw new HttpsError(
        'failed-precondition',
        `“${snap.data()!.name || 'A product'}” is already in review or finished. Remove it from this batch and submit again.`
      );
    }
  });
  for (let i = 0; i < normalized.length; i += 400) {
    const batch = db().batch();
    normalized.slice(i, i + 400).forEach((p, localIndex) => {
      const ref = db().collection('vendor_catalog_submissions').doc(p.id);
      const prior = existing[i + localIndex]?.data();
      if (p.image && !isVendorAsset(p.image, vendorId, batchId, p.id)) {
        throw new HttpsError(
          'invalid-argument',
          'Product images must be uploaded to this product’s BioCart submission folder.'
        );
      }
      if ((p.images || []).some((path) => !isVendorAsset(path, vendorId, batchId, p.id))) {
        throw new HttpsError(
          'invalid-argument',
          'Additional images must be uploaded to this product’s BioCart submission folder.'
        );
      }
      batch.set(
        ref,
        {
          ...p,
          batchId,
          vendorId,
          vendorName,
          authenticatedUserId: caller.uid,
          status,
          submittedAt: status === 'PENDING_REVIEW' ? now : null,
          updatedAt: now,
          adminFeedback: null,
          editedProduct: null,
          canonicalProductId: null,
          revisionHistory:
            prior?.status === 'REVISION_REQUIRED'
              ? [
                  ...(prior.revisionHistory || []).slice(-9),
                  {
                    submittedAt: prior.submittedAt || null,
                    updatedAt: prior.updatedAt,
                    name: prior.name,
                    description: prior.description,
                    category: prior.category,
                    originalPrice: prior.originalPrice,
                    mrp: prior.mrp,
                    price: prior.price,
                    image: prior.image,
                    editedProduct: prior.editedProduct || null,
                  },
                ]
              : prior?.revisionHistory || [],
        },
        { merge: true }
      );
    });
    await batch.commit();
  }
  if (status === 'PENDING_REVIEW') {
    const admins = await db().collection('users').where('role', 'in', ['admin', 'super_admin']).get();
    const batch = db().batch();
    admins.docs
      .filter((d) => d.data().status === 'active')
      .slice(0, 400)
      .forEach((a) =>
        batch.set(db().collection('notifications').doc(`${batchId}_catalog_${a.id}`), {
          userId: a.id,
          type: 'catalog_submission',
          title: 'Vendor catalog submitted',
          message: `${normalized.length} product(s) from ${vendorName || vendorId} are ready for review.`,
          batchId,
          createdAt: now,
          read: false,
        })
      );
    if (!admins.empty) await batch.commit();
    if (owesOnboardingFee(vendorDoc.data())) {
      await db().collection('notifications').doc(`onboarding_fee_open_${vendorId}`).set({
        userId: caller.uid, vendorId, type: 'onboarding_fee_open', title: 'Products received: one step left',
        message: 'Pay the one-time onboarding fee on biocart.in (Vendor → Onboarding Fee) so your approved products can go live.',
        createdAt: now, read: false,
      });
    }
    await audit(caller.uid, 'vendor_catalog_submitted', 'catalog_batch', batchId, {
      vendorId,
      count: normalized.length,
    });
  }
  return { success: true, batchId, count: normalized.length, status };
});

/** Admin actions apply to one product record at a time. Approval never publishes. */
export const reviewVendorCatalogProduct = onCall({ region: REGION }, async (request) => {
  const admin = await requireAccess(request.auth, 'approvals', 'edit');
  return reviewOneSubmission(admin, request.data || {});
});

function assertOwnImages(p: { image?: string; images?: string[] }, current: any, id: string) {
  if ([p.image, ...(p.images || [])].some((path) => path && !isVendorAsset(path, current.vendorId, current.batchId, id))) {
    throw new HttpsError('invalid-argument', 'Product images must remain in the submission’s original asset folder.');
  }
}

async function reviewOneSubmission(admin: { uid: string }, input: any) {
  const request = { data: input };
  const id = clean(request.data?.submissionId, 80);
  const action = clean(request.data?.action, 32);
  const ref = db().collection('vendor_catalog_submissions').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Submission not found.');
  const current = snap.data()!;
  // BioCart can fill in a seller's draft: SAVE_DRAFT keeps it with the seller, APPROVED also finishes it for them.
  const isDraft = current.status === 'DRAFT';
  if (action === 'SAVE_DRAFT') {
    if (!isDraft) throw new HttpsError('failed-precondition', 'This product is no longer a draft. Please refresh.');
    const { id: _id, ...filled } = validateProduct({ ...current, ...(request.data?.editedProduct || {}), id }, false);
    assertOwnImages(filled, current, id);
    await db().runTransaction(async (t) => {
      if ((await t.get(ref)).data()?.status !== 'DRAFT') throw new HttpsError('aborted', 'The seller has just sent this product. Please refresh.');
      t.update(ref, { ...filled, updatedAt: new Date().toISOString(), filledByAdmin: admin.uid });
    });
    await audit(admin.uid, 'vendor_catalog_draft_filled', 'product', id, { vendorId: current.vendorId });
    return { success: true, status: 'DRAFT' };
  }
  if (isDraft && (action !== 'APPROVED' || !request.data?.editedProduct)) {
    throw new HttpsError('failed-precondition', 'This is still a draft with the seller. Fill in the missing details first.');
  }
  if (action === 'publish') {
    if (current.canonicalProductId) {
      return { success: true, productId: current.canonicalProductId, alreadyPublished: true };
    }
    if (current.status !== 'APPROVED') {
      throw new HttpsError('failed-precondition', 'Approve this submission before publishing.');
    }
    // A new seller can prepare products before approval, but nothing goes live until the store is approved.
    const seller = (await db().collection('vendors').doc(current.vendorId).get()).data();
    const sellerStatus = String(seller?.status || '').toLowerCase();
    if (!['active', 'approved'].includes(sellerStatus)) {
      throw new HttpsError('failed-precondition', 'This seller is not approved yet. Approve the seller in Admin → Vendors first, then publish.');
    }
    if (owesOnboardingFee(seller)) {
      throw new HttpsError('failed-precondition', 'This seller has not paid the onboarding fee yet. Products can go live after they pay, or after you waive it in Admin → Payouts.');
    }
    const p = current.editedProduct || current;
    const productId = `vendor_${id}`;
    const assetPaths = [p.editedImage || p.image, ...(p.images || [])].filter(Boolean);
    if (assetPaths.some((path: string) => !isVendorAsset(path, current.vendorId, current.batchId, id))) {
      throw new HttpsError(
        'failed-precondition',
        'The approved submission contains an image outside its private vendor asset folder.'
      );
    }
    const publicImages = await Promise.all(
      assetPaths.map((path: string, i: number) => publishAsset(path, productId, id, i))
    );
    const now = new Date().toISOString();
    const productRef = db().collection('products').doc(productId);
    await db().runTransaction(async (t) => {
      const [fresh, existing] = await Promise.all([t.get(ref), t.get(productRef)]);
      if (fresh.data()?.status !== 'APPROVED') {
        throw new HttpsError('failed-precondition', 'Submission is no longer approved.');
      }
      if (fresh.data()?.canonicalProductId) return;
      if (existing.exists) {
        throw new HttpsError('already-exists', 'A canonical product already uses this publication ID.');
      }
      const data = fresh.data()!;
      const item = data.editedProduct || data;
      const quantityLabel = formatQuantity(item.weight, item.unit);
      const weightLabel = quantityLabel || (item.weight ? `${item.weight} ${item.unit || ''}`.trim() : '');
      const textInput = {
        name: String(item.name || ''),
        category: String(item.category || ''),
        quantityLabel,
        description: String(item.description || ''),
        vendorName: String(data.vendorName || ''),
      };
      const description = String(item.description || '').trim() || buildDefaultDescription(textInput);
      const rawVariants = Array.isArray(item.variants) ? item.variants : [];
      const weightVariants = Array.from(new Set([...(weightLabel ? [weightLabel] : []), ...rawVariants]));
      const unitWeightGrams = toGrams(Number(item.weight), item.unit);
      const stockQty = Number(item.stockQuantity) || 0;
      const product = {
        id: productId,
        name: item.name,
        description,
        shortDescription: description.slice(0, 180),
        // Net quantity shown under the price, and search-engine text written from the product's own facts
        // (an admin may have typed their own during review: that wins).
        ...(quantityLabel ? { quantityLabel, netQuantity: Number(item.weight), netUnit: normalizeUnit(item.unit) } : {}),
        seoTitle: String(item.seoTitle || '').trim() || buildSeoTitle(textInput),
        seoDescription: String(item.seoDescription || '').trim() || buildSeoDescription(textInput),
        category: item.category,
        categoryId: item.categoryId || '',
        vendorId: data.vendorId,
        vendorName: data.vendorName || '',
        originalPrice: item.originalPrice,
        mrp: item.mrp,
        price: item.price,
        sku: `VC-${id.slice(0, 12)}`,
        rating: 0,
        reviewsCount: 0,
        image: publicImages[0],
        images: publicImages,
        features: [],
        benefits: [],
        usageInstructions: [],
        weightVariants,
        selectedVariant: weightVariants[0] || undefined,
        ...(unitWeightGrams ? { unitWeightGrams } : {}),
        stockStatus: stockQty > 0 ? (stockQty <= 10 ? 'Low Stock' : 'In Stock') : 'Out of Stock',
        inStock: stockQty > 0,
        stockQuantity: stockQty,
        active: true,
        shopVisible: true,
        homepageVisible: true,
        approvalStatus: 'approved',
        source: 'vendor_created',
        submissionId: id,
        submissionBatchId: data.batchId,
        createdAt: now,
        updatedAt: now,
        approvedBy: admin.uid,
        approvedAt: now,
      };
      t.create(productRef, product);
      t.update(ref, {
        status: 'PUBLISHED',
        canonicalProductId: productId,
        publishedAt: now,
        publishedBy: admin.uid,
        updatedAt: now,
      });
    });
    await applyStockOnHand(productId, Number(p.stockQuantity) || 0);
    await db()
      .collection('notifications')
      .doc(`vendor_catalog_${id}_PUBLISHED`)
      .set(
        {
          userId: current.authenticatedUserId,
          vendorId: current.vendorId,
          type: 'catalog_published',
          title: `🟢 Live now · ${p.name || current.name}`,
          message: `Your product “${p.name || current.name}” is now live in the BioCart catalog.`,
          submissionId: id,
          productId,
          createdAt: now,
          read: false,
        },
        { merge: true }
      );
    await audit(admin.uid, 'vendor_catalog_published', 'product', productId, {
      submissionId: id,
      vendorId: current.vendorId,
    });
    return { success: true, productId };
  }

  const allowed = ['UNDER_REVIEW', 'REVISION_REQUIRED', 'APPROVED', 'REJECTED'];
  if (!allowed.includes(action)) throw new HttpsError('invalid-argument', 'Unsupported review action.');
  const feedback = clean(request.data?.feedback, 2000);
  if (['REVISION_REQUIRED', 'REJECTED'].includes(action) && !feedback) {
    throw new HttpsError('invalid-argument', 'Provide feedback for revisions or rejections.');
  }
  let editedProduct: any = current.editedProduct || null;
  if (request.data?.editedProduct) {
    editedProduct = {
      ...validateProduct({ ...current, ...request.data.editedProduct, id }),
      editedImage: clean(request.data.editedProduct.editedImage, 2048) || undefined,
    };
    if (editedProduct.editedImage && !isVendorAsset(editedProduct.editedImage, current.vendorId, current.batchId, id)) {
      throw new HttpsError(
        'invalid-argument',
        'Edited images must be stored in the submission’s separate BioCart asset folder.'
      );
    }
    if (editedProduct.image && !isVendorAsset(editedProduct.image, current.vendorId, current.batchId, id)) {
      throw new HttpsError(
        'invalid-argument',
        'Product images must remain in the submission’s original asset folder.'
      );
    }
  }
  const now = new Date().toISOString();
  await ref.update({
    ...(isDraft ? { submittedAt: now, filledByAdmin: admin.uid } : {}),
    status: action,
    adminFeedback: feedback || null,
    editedProduct,
    reviewedAt: now,
    reviewedBy: admin.uid,
    updatedAt: now,
  });
  await db()
    .collection('notifications')
    .doc(`vendor_catalog_${id}_${action}`)
    .set(
      {
        userId: current.authenticatedUserId,
        vendorId: current.vendorId,
        type: `catalog_${action.toLowerCase()}`,
        title: ({
          UNDER_REVIEW: `In review · ${current.name}`,
          REVISION_REQUIRED: `Changes needed · ${current.name}`,
          APPROVED: `Approved · ${current.name}`,
          REJECTED: `Not approved · ${current.name}`,
        } as Record<string, string>)[action] || `Product update · ${current.name}`,
        message: feedback
          ? (action === 'REVISION_REQUIRED' ? `BioCart asks you to fix: ${feedback}` : feedback)
          : `Your product “${current.name}” is ${action.toLowerCase().replaceAll('_', ' ')}.`,
        submissionId: id,
        createdAt: now,
        read: false,
      },
      { merge: true }
    );
  await audit(admin.uid, `vendor_catalog_${action.toLowerCase()}`, 'product', id, {
    vendorId: current.vendorId,
    feedback,
    previousStatus: current.status,
    editedProduct,
  });
  return { success: true, status: action };
}

/**
 * Admin bulk decision on many products of a vendor batch (up to 200).
 * action: APPROVE_AND_PUBLISH | APPROVED | REVISION_REQUIRED | REJECTED (feedback required for the last two).
 * Each product is handled independently with the same single-product logic, so one bad item never blocks
 * the rest, and a repeated click is harmless (already-published items report alreadyPublished).
 */
export const reviewVendorCatalogBatch = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  const admin = await requireAccess(request.auth, 'approvals', 'edit');
  const ids: string[] = Array.isArray(request.data?.submissionIds)
    ? Array.from(new Set(request.data.submissionIds.map((x: unknown) => clean(x, 80)).filter(Boolean)))
    : [];
  const action = clean(request.data?.action, 32);
  const feedback = clean(request.data?.feedback, 2000);
  if (!ids.length || ids.length > MAX_BATCH) throw new HttpsError('invalid-argument', `Select 1–${MAX_BATCH} products.`);
  if (!['APPROVE_AND_PUBLISH', 'APPROVED', 'REVISION_REQUIRED', 'REJECTED'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Unsupported bulk action.');
  }
  if (['REVISION_REQUIRED', 'REJECTED'].includes(action) && !feedback) {
    throw new HttpsError('invalid-argument', 'Write the reason the vendor will see.');
  }
  const results: { submissionId: string; ok: boolean; error?: string; productId?: string }[] = [];
  const queue = [...ids];
  const worker = async () => {
    while (queue.length) {
      const submissionId = queue.shift()!;
      try {
        if (action === 'APPROVE_AND_PUBLISH') {
          const snap = await db().collection('vendor_catalog_submissions').doc(submissionId).get();
          const st = String(snap.data()?.status || '');
          if (st !== 'APPROVED' && st !== 'PUBLISHED') await reviewOneSubmission(admin, { submissionId, action: 'APPROVED', feedback });
          const r: any = await reviewOneSubmission(admin, { submissionId, action: 'publish' });
          results.push({ submissionId, ok: true, productId: r.productId });
        } else {
          await reviewOneSubmission(admin, { submissionId, action, feedback });
          results.push({ submissionId, ok: true });
        }
      } catch (e: any) {
        results.push({ submissionId, ok: false, error: String(e?.message || e).slice(0, 200) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, ids.length) }, worker));
  await audit(admin.uid, 'vendor_catalog_bulk_review', 'catalog_batch', ids[0], {
    action, count: ids.length, failed: results.filter((r) => !r.ok).length,
  });
  return { success: true, done: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok), results };
});

export const submitVendorApplication = onCall({ region: REGION }, async (request) => {
  const caller = await getCaller(request.auth);
  if (caller.status === 'suspended') {
    throw new HttpsError('permission-denied', 'This account cannot submit a vendor application.');
  }
  if (caller.role === 'vendor' && caller.status === 'active') {
    throw new HttpsError('failed-precondition', 'This account is already an active vendor.');
  }
  if (caller.role === 'staff') {
    throw new HttpsError('failed-precondition', 'BioCart staff accounts cannot apply as a vendor. Use a separate email.');
  }
  if (request.auth?.token?.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verify your email before applying to become a vendor.');
  }
  const d = request.data || {};
  const storeName = clean(d.storeName, 120);
  const ownerName = clean(d.ownerName, 120);
  const phone = clean(d.phone, 32);
  const category = clean(d.category, 120);
  const message = clean(d.message, 2000);
  if (!storeName || !ownerName || !phone || !category) {
    throw new HttpsError('invalid-argument', 'Business name, contact name, phone and product category are required.');
  }
  const ref = db().collection('vendor_applications').doc(caller.uid);
  const old = await ref.get();
  if (old.exists && !['REVISION_REQUIRED', 'REJECTED'].includes(String(old.data()?.status))) {
    throw new HttpsError('already-exists', 'Your vendor application is already on file.');
  }
  const now = new Date().toISOString();
  await ref.set(
    {
      applicantUid: caller.uid,
      email: caller.email || caller.data?.email || '',
      storeName,
      ownerName,
      phone,
      category,
      message,
      status: 'RECEIVED',
      adminFeedback: null,
      updatedAt: now,
      createdAt: old.data()?.createdAt || now,
    },
    { merge: true }
  );
  await audit(caller.uid, 'vendor_application_submitted', 'vendor', caller.uid, { storeName, category });
  return { success: true };
});

export const reviewVendorApplication = onCall({ region: REGION }, async (request) => {
  const admin = await requireAccess(request.auth, 'approvals', 'edit');
  const applicantUid = clean(request.data?.applicantUid, 128);
  const action = clean(request.data?.action, 40);
  const feedback = clean(request.data?.feedback, 2000);
  const valid = ['UNDER_REVIEW', 'REVISION_REQUIRED', 'APPROVED_FOR_ONBOARDING', 'REJECTED'];
  if (!valid.includes(action)) throw new HttpsError('invalid-argument', 'Unsupported application status.');
  if (['REVISION_REQUIRED', 'REJECTED'].includes(action) && !feedback) {
    throw new HttpsError('invalid-argument', 'Feedback is required for this decision.');
  }
  const ref = db().collection('vendor_applications').doc(applicantUid);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Vendor application not found.');
  const now = new Date().toISOString();
  await ref.update({
    status: action,
    adminFeedback: feedback || null,
    reviewedBy: admin.uid,
    reviewedAt: now,
    updatedAt: now,
  });
  await db().collection('notifications').add({
    userId: applicantUid,
    type: 'vendor_application_update',
    title: 'Vendor application updated',
    message: feedback || `Your application status is ${action.toLowerCase().replaceAll('_', ' ')}.`,
    createdAt: now,
    read: false,
  });
  await audit(admin.uid, 'vendor_application_reviewed', 'vendor', applicantUid, { status: action });
  return { success: true, status: action };
});
