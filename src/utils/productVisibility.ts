/**
 * Single source of truth for "can a customer see and buy this product?".
 * Mirrors the server rule in functions/src/orders.ts (isSellable): a product with an
 * approvalStatus must be 'approved'; archived/suspended/inactive products are never shown.
 * Keep these two in step — if the site shows a product the server refuses, checkout breaks.
 */
export function isPubliclyVisible(p: any): boolean {
  if (!p || p.active === false) return false;
  const status = String(p.status || '').toLowerCase();
  if (status === 'archived' || status === 'suspended') return false;
  if (p.approvalStatus !== undefined && p.approvalStatus !== null && p.approvalStatus !== '') {
    return String(p.approvalStatus).toLowerCase() === 'approved';
  }
  return p.source !== 'vendor_created'; // legacy admin-created catalogue items
}

export const isShopVisible = (p: any) => isPubliclyVisible(p) && p.shopVisible !== false;
export const isHomepageVisible = (p: any) => isPubliclyVisible(p) && p.homepageVisible !== false;

/**
 * Authoritative sold-out check used across product lists, search results, category pages, and store views.
 */
export function isProductSoldOut(p: any): boolean {
  if (!p) return true;
  if (p.soldOut === true) return true;
  if (p.inStock === false) return true;
  const stockStatus = String(p.stockStatus || '').toLowerCase();
  if (stockStatus === 'out_of_stock' || stockStatus === 'sold_out') return true;
  if (typeof p.stockQuantity === 'number' && Number.isFinite(p.stockQuantity) && p.stockQuantity <= 0) return true;
  if (typeof p.stock === 'number' && Number.isFinite(p.stock) && p.stock <= 0) return true;
  return false;
}

/**
 * Places available items before sold-out items while preserving the existing ranking comparator within each group.
 */
export function sortAvailableFirst<T>(items: T[], comparator?: (a: T, b: T) => number): T[] {
  const copy = [...items];
  copy.sort((a, b) => {
    const aOut = isProductSoldOut(a) ? 1 : 0;
    const bOut = isProductSoldOut(b) ? 1 : 0;
    if (aOut !== bOut) return aOut - bOut;
    return comparator ? comparator(a, b) : 0;
  });
  return copy;
}
