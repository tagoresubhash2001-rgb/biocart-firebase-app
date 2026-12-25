import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { Caller, db, REGION, requireAdmin, loadPolicy, nowIso, audit, getCaller, isAdminCaller, callerOwnsApprovedVendor, staffCan, loadCourierRates, COD_FLOOR_PAISE } from './core';
import { normaliseCourierRates } from './courierRates';

/** Admin: edit the marketplace rules (shipping fee, free-shipping threshold, COD switch, payout hold). */
export const updateFinancialPolicy = onCall({ region: REGION }, async (request) => {
  const caller = await requireAdmin(request.auth);
  const d = request.data || {};
  const cur = await loadPolicy();
  const next: Record<string, any> = {};
  const rupeesToPaise = (v: any, label: string, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpsError('invalid-argument', `${label} must be between 0 and ${max}.`);
    return Math.round(n * 100);
  };
  if (d.shippingFee !== undefined) next.shippingFeePaise = rupeesToPaise(d.shippingFee, 'Shipping fee (₹)', 1000);
  if (d.freeShippingThreshold !== undefined) next.freeShippingThresholdPaise = rupeesToPaise(d.freeShippingThreshold, 'Free-shipping threshold (₹)', 100000);
  if (d.codEnabled !== undefined) next.codEnabled = d.codEnabled === true;
  if (d.freeShippingEnabled !== undefined) next.freeShippingEnabled = d.freeShippingEnabled === true;
  if (d.codMinOrder !== undefined) {
    next.codMinOrderPaise = rupeesToPaise(d.codMinOrder, 'COD minimum order (₹)', 100000);
    // Owner rule (20 Dec 2026): Cash on Delivery only for orders of ₹999 or more.
    if (next.codMinOrderPaise < COD_FLOOR_PAISE) throw new HttpsError('invalid-argument', `COD minimum cannot be below ₹${COD_FLOOR_PAISE / 100}.`);
  }
  if (d.codMaxOrder !== undefined) next.codMaxOrderPaise = rupeesToPaise(d.codMaxOrder, 'COD maximum order (₹)', 100000);
  const minP = next.codMinOrderPaise ?? cur.codMinOrderPaise, maxP = next.codMaxOrderPaise ?? cur.codMaxOrderPaise;
  if (minP > maxP) throw new HttpsError('invalid-argument', 'COD minimum cannot be more than the COD maximum.');
  if (d.payoutHoldDaysAfterDelivery !== undefined) {
    const n = Number(d.payoutHoldDaysAfterDelivery);
    if (!Number.isInteger(n) || n < 0 || n > 30) throw new HttpsError('invalid-argument', 'Hold days must be 0–30.');
    next.payoutHoldDaysAfterDelivery = n;
  }
  // EKART rate card (settings/courierRates). Applies to orders placed from now on; existing orders keep the rates copied onto them.
  let courierRatesAfter: Record<string, any> | null = null;
  if (d.courierRates && typeof d.courierRates === 'object') {
    const before = await loadCourierRates();
    const fields = ['upTo2kg', 'additionalPerKg', 'codFixed', 'codPercent', 'fuelPercent', 'gstPercent', 'volumetricDivisor', 'rtoUpTo2kg', 'rtoAdditionalKg', 'packagingAllowanceGrams'];
    for (const k of fields) {
      if (d.courierRates[k] === undefined) continue;
      const n = Number(d.courierRates[k]);
      if (!Number.isFinite(n) || n < 0 || (k === 'volumetricDivisor' && n <= 0)) throw new HttpsError('invalid-argument', `Courier rate "${k}" must be a number of 0 or more.`);
    }
    courierRatesAfter = normaliseCourierRates({ ...before, ...d.courierRates });
    await db().collection('settings').doc('courierRates').set({ ...courierRatesAfter, updatedAt: nowIso(), updatedBy: caller.uid }, { merge: true });
    await audit(caller.uid, 'courier_rates_updated', 'settings', 'courierRates', { before, after: courierRatesAfter });
  }
  if (!Object.keys(next).length) {
    if (courierRatesAfter) return { success: true, policy: cur, courierRates: courierRatesAfter };
    throw new HttpsError('invalid-argument', 'Nothing to update.');
  }
  const version = `${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
  await db().collection('settings').doc('financialPolicy').set({ ...next, policyVersion: version, updatedAt: nowIso(), updatedBy: caller.uid }, { merge: true });
  await audit(caller.uid, 'financial_policy_updated', 'settings', 'financialPolicy', { before: cur, after: next, version });
  return { success: true, policy: await loadPolicy() };
});

/** One rule for everyone (owner, 20 Dec 2026): 10 units or fewer available = Low Stock. */
export const LOW_STOCK_AT = 10;

/**
 * Customer-facing stock flags. A product the seller or admin marked "Sold out" shows Sold out and
 * cannot be bought, whatever the stock count says (the count itself is kept).
 */
export function stockFlags(available: number, soldOut: boolean) {
  const inStock = !soldOut && available > 0;
  const stockStatus = !inStock ? 'Out of Stock' : available <= LOW_STOCK_AT ? 'Low Stock' : 'In Stock';
  return { inStock, stockStatus };
}

/**
 * Stock on hand → inventory, without breaking open reservations.
 * availableQuantity = stockOnHand − reservedQuantity (never negative).
 */
export async function applyStockOnHand(productId: string, stockOnHand: number) {
  const invRef = db().collection('inventory').doc(productId);
  const prodRef = db().collection('products').doc(productId);
  return db().runTransaction(async (t) => {
    const [inv, prod] = await Promise.all([t.get(invRef), t.get(prodRef)]);
    if (!prod.exists) throw new HttpsError('not-found', 'Product not found.');
    const reserved = Math.max(0, Number(inv.data()?.reservedQuantity || 0));
    const available = Math.max(0, stockOnHand - reserved);
    const ts = nowIso();
    const { inStock, stockStatus } = stockFlags(available, prod.data()!.soldOut === true);
    t.set(invRef, { productId, vendorId: prod.data()!.vendorId || 'biocart', quantity: stockOnHand, availableQuantity: available, reservedQuantity: reserved, stockStatus, inStock, updatedAt: ts }, { merge: true });
    t.update(prodRef, { stockQuantity: stockOnHand, inStock, stockStatus, updatedAt: ts });
    return { productId, stockOnHand, reserved, available };
  });
}

/** Admin, or staff whose role can edit products or inventory. */
async function canManageStock(caller: Caller): Promise<boolean> {
  return isAdminCaller(caller) || (await staffCan(caller, 'inventory', 'edit')) || (await staffCan(caller, 'products', 'edit'));
}

/** Seller (own product) or admin: switch "Sold out" on or off. The stock count is not changed. */
export const setProductSoldOut = onCall({ region: REGION }, async (request) => {
  const caller = await getCaller(request.auth);
  const productId = String(request.data?.productId || '');
  const soldOut = request.data?.soldOut === true;
  if (!productId) throw new HttpsError('invalid-argument', 'Product is required.');
  const prodRef = db().collection('products').doc(productId);
  const invRef = db().collection('inventory').doc(productId);
  const prod = await prodRef.get();
  if (!prod.exists) throw new HttpsError('not-found', 'Product not found.');
  const admin = await canManageStock(caller);
  if (!admin && !(await callerOwnsApprovedVendor(caller, prod.data()!.vendorId || 'biocart'))) throw new HttpsError('permission-denied', 'An approved vendor account is required to change product availability.');
  const result = await db().runTransaction(async (t) => {
    const inv = await t.get(invRef);
    const available = Math.max(0, Number(inv.data()?.availableQuantity ?? 0));
    const { inStock, stockStatus } = stockFlags(available, soldOut);
    const ts = nowIso();
    t.update(prodRef, { soldOut, soldOutBy: soldOut ? (admin ? 'admin' : 'vendor') : null, soldOutAt: soldOut ? ts : null, inStock, stockStatus, updatedAt: ts });
    if (inv.exists) t.update(invRef, { inStock, stockStatus, updatedAt: ts });
    return { available, inStock, stockStatus };
  });
  await audit(caller.uid, soldOut ? 'product_marked_sold_out' : 'product_back_in_stock', 'product', productId, { by: admin ? 'admin' : 'vendor' });
  return { success: true, soldOut, ...result };
});

export const setProductStock = onCall({ region: REGION }, async (request) => {
  const caller = await getCaller(request.auth);
  const productId = String(request.data?.productId || '');
  const stock = Number(request.data?.stockOnHand);
  if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) throw new HttpsError('invalid-argument', 'Stock must be a whole number of units.');
  const prod = await db().collection('products').doc(productId).get();
  if (!prod.exists) throw new HttpsError('not-found', 'Product not found.');
  const ownerVendor = prod.data()!.vendorId || 'biocart';
  if (!(await canManageStock(caller)) && !(await callerOwnsApprovedVendor(caller, ownerVendor))) throw new HttpsError('permission-denied', 'An approved vendor account is required to manage inventory.');
  return { success: true, ...(await applyStockOnHand(productId, stock)) };
});
