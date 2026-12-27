import { variantWeightGrams } from './weight';

/**
 * Pack sizes a shopper can choose, and the price of each. Keep in step with src/utils/productSizes.ts.
 *
 * products/{id}.weightVariants lists the sizes; products/{id}.sizePrices holds [{ size, price, mrp? }].
 * Older products were all saved with the made-up list ["1kg", "5kg"] at one price. Selling 5 kg for the
 * price of 1 kg is never right, so weight sizes without their own price are not offered.
 */
const text = (v: unknown) => String(v ?? '').trim();

export interface SizePrice { size: string; price: number; mrp?: number }

export function sizePriceList(p: any): SizePrice[] {
  return (Array.isArray(p?.sizePrices) ? p.sizePrices : [])
    .map((x: any) => ({ size: text(x?.size), price: Number(x?.price), ...(Number(x?.mrp) > 0 ? { mrp: Number(x.mrp) } : {}) }))
    .filter((x: SizePrice) => x.size && Number.isFinite(x.price) && x.price > 0);
}

export function sellableSizes(p: any): string[] {
  const listed: string[] = Array.from(new Set<string>((Array.isArray(p?.weightVariants) ? p.weightVariants : []).map(text).filter(Boolean)));
  if (listed.length <= 1) return listed;
  const priced = new Set(sizePriceList(p).map((x) => x.size));
  if (priced.size) return listed.filter((s) => priced.has(s));
  if (listed.join('|') === '1kg|5kg') return []; // the old made-up default, never chosen by a seller
  if (listed.every((s) => variantWeightGrams(s) === null)) return listed; // colours, designs: one price is fine
  const chosen = text(p?.selectedVariant);
  return [listed.includes(chosen) ? chosen : listed[0]];
}

export function defaultSize(p: any, sizes = sellableSizes(p)): string {
  const chosen = text(p?.selectedVariant);
  return sizes.includes(chosen) ? chosen : sizes[0];
}

/** The size's own price in rupees, or null when the product's normal price applies. */
export function priceForSize(p: any, size: string | null): number | null {
  if (!size) return null;
  return sizePriceList(p).find((x) => x.size === size)?.price ?? null;
}

/** Validates sizes typed by a seller. Throws a plain message the screen can show. */
export function cleanSizePrices(raw: any): SizePrice[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 12) throw new Error('A product can have up to 12 sizes.');
  const list: SizePrice[] = raw.map((x: any) => {
    const size = text(x?.size).slice(0, 60);
    const price = Number(x?.price);
    const mrp = Number(x?.mrp || 0);
    if (!size) throw new Error('Every size needs a name, for example 500 g.');
    if (!Number.isFinite(price) || price <= 0) throw new Error(`Enter a price above ₹0 for the size ${size}.`);
    if (!Number.isFinite(mrp) || mrp < 0 || (mrp > 0 && price > mrp)) throw new Error(`The price of ${size} cannot be more than its MRP.`);
    return { size, price, ...(mrp > 0 ? { mrp } : {}) };
  });
  if (new Set(list.map((x) => x.size.toLowerCase())).size !== list.length) throw new Error('Each size can be listed only once.');
  return list;
}
