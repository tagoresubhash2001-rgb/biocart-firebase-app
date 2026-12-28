/**
 * Web addresses of the public pages. Products and categories have their own readable address, so each
 * one can be found, shared and opened on its own:
 *   /product/coco-peat-block-5kg/prod-pot-1      /category/organic-fertilizers
 * Kept in step with functions/src/storefrontHtml.ts, which serves the same addresses to search engines.
 */
import type React from 'react';

export const SITE_URL = 'https://biocart.in';

export const slugify = (text: string) =>
  String(text || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

export const productPath = (p: { id: string; name?: string }) => `/product/${slugify(p.name || '') || 'item'}/${encodeURIComponent(p.id)}`;

export const categoryPath = (name: string) => (!name || name === 'All' ? '/shop' : `/category/${slugify(name)}`);

export const absoluteUrl = (pathOrUrl: string) => (/^https?:/i.test(pathOrUrl) ? pathOrUrl : `${SITE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`);

/** The product id in a product address, new (/product/name/id) or old (/product-details?product=id). */
export function productIdFromUrl(pathname: string, search: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'product' && parts.length > 1) {
    try { return decodeURIComponent(parts[parts.length - 1]); } catch { return ''; }
  }
  return parts[0] === 'product-details' ? new URLSearchParams(search).get('product') || '' : '';
}

/** The category whose address is /category/<slug>, from the given list. */
export const categoryBySlug = <T extends { name: string; slug?: string; aliases?: string[] }>(slug: string, list: T[]): T | undefined =>
  list.find((c) => slugify(c.name) === slug) || list.find((c) => c.slug === slug || c.aliases?.includes(slug));

/**
 * A real link that opens inside the app on a normal click. Search engines can follow it, and shoppers can
 * open it in a new tab or copy it.
 */
export const linkProps = (href: string, open: () => void) => ({
  href,
  onClick: (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) { e.stopPropagation(); return; }
    e.preventDefault();
    e.stopPropagation();
    open();
  },
});
