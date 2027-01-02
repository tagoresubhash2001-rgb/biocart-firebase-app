import type { Product } from '../types';
import { isProductSoldOut } from './productVisibility';

export interface ShopFilters { price: string; brands: string[]; offer: boolean; rated: boolean; inStock: boolean }
export const NO_FILTERS: ShopFilters = { price: '', brands: [], offer: false, rated: false, inStock: false };

export const PRICE_BANDS = [
  { id: '0-199', label: 'Under ₹200', min: 0, max: 199.99 },
  { id: '200-499', label: '₹200 to ₹499', min: 200, max: 499.99 },
  { id: '500-999', label: '₹500 to ₹999', min: 500, max: 999.99 },
  { id: '1000', label: '₹1,000 and above', min: 1000, max: Infinity },
];

export const SORTS = [
  { id: 'default', label: 'Popular' },
  { id: 'price-low', label: 'Price: low to high' },
  { id: 'price-high', label: 'Price: high to low' },
  { id: 'offer', label: 'Biggest discount' },
  { id: 'rating', label: 'Customer rating' },
  { id: 'new', label: 'Newest first' },
];

export const brandOf = (p: Product) => String(p.vendorName || '').trim();
export const discountOf = (p: Product) => (p.mrp > p.price ? (p.mrp - p.price) / p.mrp : 0);
const ratingOf = (p: Product) => ((p.reviewsCount || 0) > 0 ? Number(p.rating) || 0 : 0);

export function applyFilters(list: Product[], f: ShopFilters): Product[] {
  const band = PRICE_BANDS.find((b) => b.id === f.price);
  return list.filter((p) =>
    (!band || (p.price >= band.min && p.price <= band.max))
    && (!f.brands.length || f.brands.includes(brandOf(p)))
    && (!f.offer || discountOf(p) > 0)
    && (!f.rated || ratingOf(p) >= 4)
    && (!f.inStock || !isProductSoldOut(p)));
}

export const countFilters = (f: ShopFilters) => (f.price ? 1 : 0) + f.brands.length + Number(f.offer) + Number(f.rated) + Number(f.inStock);

export const sorterFor = (id: string): ((a: Product, b: Product) => number) | undefined => ({
  'price-low': (a: Product, b: Product) => a.price - b.price,
  'price-high': (a: Product, b: Product) => b.price - a.price,
  offer: (a: Product, b: Product) => discountOf(b) - discountOf(a),
  rating: (a: Product, b: Product) => ratingOf(b) - ratingOf(a),
  new: (a: Product, b: Product) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
}[id]);

/** Every word typed must be somewhere in the product's name, category, brand, keywords or text. */
export function searchProducts(list: Product[], query: string): Product[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const hits = list.flatMap((p) => {
    const name = p.name.toLowerCase();
    const text = [name, p.category, brandOf(p), p.targetKeyword, ...(p.secondaryKeywords || []), p.shortDescription, p.description].join(' ').toLowerCase();
    return words.every((w) => text.includes(w)) ? [{ p, inName: words.every((w) => name.includes(w)) ? 0 : 1 }] : [];
  });
  return hits.sort((a, b) => a.inName - b.inName).map((h) => h.p);
}
