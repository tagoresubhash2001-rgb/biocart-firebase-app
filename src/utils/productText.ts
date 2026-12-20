/**
 * Net quantity (e.g. "500 g", "1 L", "12 pcs") and automatic SEO text for products.
 * Kept in step with src/utils/productText.ts (the web form shows the same preview).
 * Only facts the vendor entered are used: no health, yield or certification claims are invented.
 */

export const QUANTITY_UNITS = ['g', 'kg', 'ml', 'L', 'pcs', 'pack'] as const;
export type QuantityUnit = (typeof QUANTITY_UNITS)[number];

const UNIT_ALIASES: Record<string, QuantityUnit> = {
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g', gr: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: 'ml', mls: 'ml', millilitre: 'ml', milliliter: 'ml', millilitres: 'ml', milliliters: 'ml',
  l: 'L', ltr: 'L', ltrs: 'L', litre: 'L', liter: 'L', litres: 'L', liters: 'L',
  pc: 'pcs', pcs: 'pcs', piece: 'pcs', pieces: 'pcs', nos: 'pcs', no: 'pcs', unit: 'pcs', units: 'pcs', seeds: 'pcs',
  pack: 'pack', packs: 'pack', packet: 'pack', packets: 'pack', set: 'pack', sets: 'pack', box: 'pack',
};

export function normalizeUnit(raw: unknown): QuantityUnit | '' {
  const key = String(raw ?? '').trim().toLowerCase().replace(/\.$/, '');
  return UNIT_ALIASES[key] || '';
}

export function formatQuantity(amount: unknown, unit: unknown): string {
  const n = Number(amount);
  const u = normalizeUnit(unit);
  if (!Number.isFinite(n) || n <= 0 || !u) return '';
  const num = Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
  return `${num} ${u}`;
}

/** Grams for the courier: g, kg, and liquids at 1 ml ≈ 1 g. Pieces/packs have no weight. */
export function quantityToGrams(amount: unknown, unit: unknown): number | undefined {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  switch (normalizeUnit(unit)) {
    case 'g': case 'ml': return Math.round(n);
    case 'kg': case 'L': return Math.round(n * 1000);
    default: return undefined;
  }
}

const clip = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).trim()}…`;
};

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'of', 'a', 'an', 'in', 'to', 'by', 'set', 'pack', 'biocart']);

/** Up to 8 search keywords from the product's own name and category. */
export function productKeywords(name: string, category: string): string[] {
  const words = `${name} ${category}`.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= 8) break;
  }
  return out;
}

export interface ProductTextInput {
  name: string;
  category?: string;
  quantityLabel?: string;
  description?: string;
  vendorName?: string;
}

/** SEO title (≤ 60 chars): "Name – 500 g | Category | BioCart". */
export function buildSeoTitle(p: ProductTextInput): string {
  const name = String(p.name || '').trim();
  const qty = p.quantityLabel && !name.toLowerCase().includes(p.quantityLabel.toLowerCase()) ? ` – ${p.quantityLabel}` : '';
  const full = `${name}${qty} | ${String(p.category || '').trim() || 'Organic Gardening'} | BioCart`;
  if (full.length <= 60) return full;
  const short = `${name}${qty} | BioCart`;
  return short.length <= 60 ? short : clip(`${name}${qty}`, 50) + ' | BioCart';
}

/** Meta description (≤ 158 chars) built from the vendor's own text plus name, size and category keywords. */
export function buildSeoDescription(p: ProductTextInput): string {
  const name = String(p.name || '').trim();
  const cat = String(p.category || '').trim();
  const qty = p.quantityLabel ? ` (${p.quantityLabel})` : '';
  const firstSentence = String(p.description || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] || '';
  const lead = `Buy ${name}${qty} online at BioCart${cat ? ` – ${cat}` : ''}.`;
  const tail = ' Delivered across India. Shop secure checkout on biocart.in.';
  const body = firstSentence && firstSentence.toLowerCase() !== name.toLowerCase() ? ` ${firstSentence}` : '';
  return clip(`${lead}${body}${tail}`, 158);
}

/** A plain product description when the vendor left it empty (facts only). */
export function buildDefaultDescription(p: ProductTextInput): string {
  const name = String(p.name || '').trim();
  const cat = String(p.category || '').trim();
  const parts = [`${name}${p.quantityLabel ? `, ${p.quantityLabel} pack` : ''}.`];
  if (cat) parts.push(`Category: ${cat}.`);
  if (p.vendorName) parts.push(`Sold by ${p.vendorName} on BioCart.`);
  return parts.join(' ');
}

/** What to show under the price: the net quantity, else the first size option that is a quantity. */
export function productQuantityLabel(p: any): string {
  if (!p) return '';
  const own = String(p.quantityLabel || '').trim() || formatQuantity(p.netQuantity, p.netUnit);
  if (own) return own;
  // Only a size the seller actually set (the product listener fills a missing size list with a placeholder).
  const v = String(p.selectedVariant || '').trim();
  return /\d/.test(v) && v.length <= 24 ? v : '';
}
