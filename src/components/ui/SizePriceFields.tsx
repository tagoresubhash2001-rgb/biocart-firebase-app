import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Product, SizePrice } from '../../types';
import { defaultSize, listedSizes } from '../../utils/productSizes';

/** Pack sizes with their own prices. The first size is the one shown on product cards. */
export const SizePriceFields: React.FC<{
  value: Partial<Product>;
  onChange: (patch: Partial<Product>) => void;
}> = ({ value, onChange }) => {
  const rows = value.sizePrices || [];
  const listed = listedSizes(value);
  const unpriced = !rows.length && listed.length > 1 && listed.join('|') !== '1kg|5kg' ? listed : [];
  const setRows = (next: SizePrice[]) => onChange({
    sizePrices: next,
    ...(next.length ? { price: Number(next[0].price) || value.price, mrp: Number(next[0].mrp) || Number(next[0].price) || value.mrp } : {}),
  });
  const change = (i: number, patch: Partial<SizePrice>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const start = (sizes: string[]) => {
    const main = defaultSize(value);
    setRows(sizes.map((size) => (size === main || sizes.length === 1
      ? { size, price: Number(value.price) || 0, mrp: Number(value.mrp) || undefined }
      : { size, price: 0 })));
  };
  const input = 'w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500';
  return (
    <div className="space-y-2" data-testid="size-price-fields">
      <p className="text-[#777777]">Pack sizes (only if you sell more than one size)</p>
      {unpriced.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
          <p>These sizes have no price of their own: {unpriced.join(', ')}. Customers can buy only {defaultSize(value)} until you add prices.</p>
          <button type="button" onClick={() => start(unpriced)} className="min-h-10 px-4 rounded-xl bg-amber-700 text-white font-bold cursor-pointer">Add prices for these sizes</button>
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
          <label className="block"><span className="block text-[#777777] mb-1">Size</span>
            <input className={input} value={r.size} placeholder="e.g. 5 kg" maxLength={60} onChange={(e) => change(i, { size: e.target.value })} /></label>
          <label className="block"><span className="block text-[#777777] mb-1">Price (₹)</span>
            <input className={input} type="number" min="1" step="any" value={r.price || ''} onChange={(e) => change(i, { price: Number(e.target.value) })} /></label>
          <label className="block"><span className="block text-[#777777] mb-1">MRP (₹)</span>
            <input className={input} type="number" min="0" step="any" value={r.mrp || ''} onChange={(e) => change(i, { mrp: Number(e.target.value) || undefined })} /></label>
          <button type="button" aria-label={`Remove size ${r.size || i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))} className="w-10 h-10 flex items-center justify-center rounded-xl border border-rose-200 text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
        </div>
      ))}
      {rows.length < 12 && !unpriced.length && (
        <button type="button" onClick={() => (rows.length ? setRows([...rows, { size: '', price: 0 }]) : start([defaultSize(value) || '', '']))} className="min-h-10 px-4 rounded-xl border border-emerald-300 text-emerald-800 font-bold inline-flex items-center gap-1.5 cursor-pointer">
          <Plus className="w-4 h-4" /> Add a size
        </button>
      )}
      {rows.length > 0 && <p className="text-[11px] text-slate-500">The first size is shown on product cards. Each size is charged at its own price.</p>}
    </div>
  );
};
