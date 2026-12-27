/**
 * Pack sizes a shopper can choose, and the price of each. Keep in step with functions/src/sizes.ts,
 * which is what the order is really priced with.
 */
import type { Product, SizePrice } from '../types';

const text = (v: unknown) => String(v ?? '').trim();
const WEIGHT = /(\d+(?:\.\d+)?)\s*(kgs?|kilo(?:gram)?s?|kilos?|grams?|gms?|gm|g|ltrs?|litres?|liters?|l|ml)\b/i;
type Sized = Partial<Pick<Product, 'weightVariants' | 'selectedVariant' | 'sizePrices'>> | null | undefined;

export function sizePriceList(p: Sized): SizePrice[] {
  return (Array.isArray(p?.sizePrices) ? p!.sizePrices! : [])
    .map((x) => ({ size: text(x?.size), price: Number(x?.price), ...(Number(x?.mrp) > 0 ? { mrp: Number(x.mrp) } : {}) }))
    .filter((x) => x.size && Number.isFinite(x.price) && x.price > 0);
}

export function listedSizes(p: Sized): string[] {
  return Array.from(new Set((Array.isArray(p?.weightVariants) ? p!.weightVariants! : []).map(text).filter(Boolean)));
}

/** Sizes on sale. Weight sizes that were listed without their own price are not offered (except the main one). */
export function sellableSizes(p: Sized): string[] {
  const listed = listedSizes(p);
  if (listed.length <= 1) return listed;
  const priced = new Set(sizePriceList(p).map((x) => x.size));
  if (priced.size) return listed.filter((s) => priced.has(s));
  if (listed.join('|') === '1kg|5kg') return []; // the old made-up default, never chosen by a seller
  if (listed.every((s) => !WEIGHT.test(s))) return listed; // colours, designs: one price is fine
  const chosen = text(p?.selectedVariant);
  return [listed.includes(chosen) ? chosen : listed[0]];
}

export function defaultSize(p: Sized): string {
  const sizes = sellableSizes(p);
  const chosen = text(p?.selectedVariant);
  return sizes.includes(chosen) ? chosen : sizes[0] || '';
}

/** Price and MRP of one size; the product's own price when the size has none. */
export function sizePricing(p: Product, size?: string): { price: number; mrp: number; discount: number } {
  const own = size ? sizePriceList(p).find((x) => x.size === size) : undefined;
  if (!own) return { price: p.price, mrp: p.mrp, discount: p.discount || 0 };
  const mrp = own.mrp || own.price;
  return { price: own.price, mrp, discount: mrp > own.price ? Math.round((1 - own.price / mrp) * 100) : 0 };
}

/** One cart line per product and size. */
export const cartLineKey = (item: { id: string; cartSize?: string }) => `${item.id}|${item.cartSize || ''}`;

/** A product as a cart line: the chosen size with its own price, and the size in the name. */
export function toCartLine(product: Product, quantity: number, size?: string): Product {
  const sizes = sellableSizes(product);
  const cartSize = size && sizes.includes(size) ? size : defaultSize(product);
  const { price, mrp, discount } = sizePricing(product, cartSize);
  const name = cartSize && !product.name.endsWith(`(${cartSize})`) ? `${product.name} (${cartSize})` : product.name;
  return { ...product, name, price, mrp, discount, cartSize, quantityInCart: quantity };
}

/** What a product form saves: sizes with prices decide the size list, and the first one is the main price. */
export function withSizeFields<T extends Partial<Product>>(product: T): T {
  const rows = (product.sizePrices || []).filter((r) => text(r.size) || Number(r.price) > 0);
  if (!rows.length) return { ...product, sizePrices: [], ...(listedSizes(product).join('|') === '1kg|5kg' ? { weightVariants: [], selectedVariant: '' } : {}) };
  for (const r of rows) {
    if (!text(r.size)) throw new Error('Every size needs a name, for example 500 g.');
    if (!(Number(r.price) > 0)) throw new Error(`Enter a price above ₹0 for the size ${r.size}.`);
    if (Number(r.mrp) > 0 && Number(r.price) > Number(r.mrp)) throw new Error(`The price of ${r.size} cannot be more than its MRP.`);
  }
  const sizePrices = rows.map((r) => ({ size: text(r.size), price: Number(r.price), ...(Number(r.mrp) > 0 ? { mrp: Number(r.mrp) } : {}) }));
  if (new Set(sizePrices.map((r) => r.size.toLowerCase())).size !== sizePrices.length) throw new Error('Each size can be listed only once.');
  const first = sizePrices[0];
  return { ...product, sizePrices, weightVariants: sizePrices.map((r) => r.size), selectedVariant: first.size, price: first.price, mrp: first.mrp || first.price };
}
