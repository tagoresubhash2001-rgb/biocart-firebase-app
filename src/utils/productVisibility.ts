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
