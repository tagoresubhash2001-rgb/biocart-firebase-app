import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Boxes, Save, Search } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { useVendor } from '../../hooks/useVendor';
import { useApp } from '../../context/AppContext';

type Row = { id: string; name: string; sku?: string; available: number; reserved: number; productStock: number; soldOut: boolean };

/**
 * Vendor stock on hand. Reads the vendor's own products and inventory records live; a change goes
 * through the setProductStock function (server checks ownership and keeps reserved units intact).
 */
export const VendorInventory: React.FC = () => {
  const { vendorId } = useVendor();
  const { addToast } = useApp();
  const [products, setProducts] = useState<Record<string, any>>({});
  const [inventory, setInventory] = useState<Record<string, any>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string>('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!vendorId) return;
    const a = onSnapshot(query(collection(db, 'products'), where('vendorId', '==', vendorId)),
      (s) => setProducts(Object.fromEntries(s.docs.map((d) => [d.id, { id: d.id, ...d.data() }]))),
      () => setError('Could not load your products. Please refresh.'));
    const b = onSnapshot(query(collection(db, 'inventory'), where('vendorId', '==', vendorId)),
      (s) => setInventory(Object.fromEntries(s.docs.map((d) => [String(d.data().productId || d.id), d.data()]))),
      () => undefined);
    return () => { a(); b(); };
  }, [vendorId]);

  const rows: Row[] = useMemo(() => Object.values(products)
    .filter((p: any) => p.active !== false || p.approvalStatus === 'pending')
    .map((p: any) => {
      const inv = inventory[p.id] || {};
      return { id: p.id, name: p.name, sku: p.sku, available: Number(inv.availableQuantity ?? p.stockQuantity ?? 0),
        reserved: Number(inv.reservedQuantity || 0), productStock: Number(p.stockQuantity || 0), soldOut: p.soldOut === true };
    })
    .filter((r) => !search.trim() || `${r.name} ${r.sku || ''}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((x, y) => x.available - y.available), [products, inventory, search]);

  const save = async (r: Row) => {
    const raw = edits[r.id];
    const n = Number(raw);
    if (raw === undefined || raw === '' || !Number.isInteger(n) || n < 0) { addToast('Enter stock as a whole number (0 or more).', 'warning'); return; }
    if (saving) return;
    setSaving(r.id);
    try {
      await httpsCallable(functions, 'setProductStock')({ productId: r.id, stockOnHand: n });
      setEdits((e) => { const next = { ...e }; delete next[r.id]; return next; });
      addToast(`Stock for "${r.name}" updated to ${n}.`, 'success');
    } catch (e: any) {
      addToast(e?.message || 'Stock could not be saved. Please try again.', 'warning');
    } finally {
      setSaving('');
    }
  };

  const toggleSoldOut = async (r: Row) => {
    if (saving) return;
    setSaving(r.id);
    try {
      await httpsCallable(functions, 'setProductSoldOut')({ productId: r.id, soldOut: !r.soldOut });
      addToast(!r.soldOut ? `Customers now see "Sold out" for "${r.name}". Your stock number is kept.` : `"${r.name}" can be bought again.`, 'success');
    } catch (e: any) {
      addToast(e?.message || 'Could not change Sold out. Please try again.', 'warning');
    } finally {
      setSaving('');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><Boxes className="w-6 h-6 text-emerald-700" /> Inventory</h1>
        <p className="text-sm text-slate-500 mt-1">Units you have on hand. Units already in customers' unpaid or open orders are shown as reserved.</p>
      </div>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product or SKU"
          className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl" />
      </div>
      <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr><th className="p-3 text-left">Product</th><th className="p-3">Available</th><th className="p-3">Reserved</th><th className="p-3">Set stock on hand</th><th className="p-3">Sold out</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="p-3"><p className="font-semibold text-slate-800">{r.name}</p><p className="text-[11px] text-slate-400 font-mono">{r.sku}</p></td>
                <td className={`p-3 text-center font-bold ${r.available <= 0 ? 'text-rose-700' : r.available <= 10 ? 'text-amber-700' : 'text-emerald-700'}`}>{r.available}</td>
                <td className="p-3 text-center text-slate-600">{r.reserved}</td>
                <td className="p-3">
                  <div className="flex items-center gap-2 justify-center">
                    <input type="number" min={0} step={1} inputMode="numeric" value={edits[r.id] ?? ''} placeholder={String(r.available + r.reserved)}
                      onChange={(e) => setEdits((x) => ({ ...x, [r.id]: e.target.value }))}
                      className="w-24 px-2 py-1.5 border border-slate-200 rounded-lg text-sm" aria-label={`Stock on hand for ${r.name}`} />
                    <button type="button" onClick={() => save(r)} disabled={saving === r.id || edits[r.id] === undefined}
                      className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer">
                      <Save className="w-3.5 h-3.5" /> {saving === r.id ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </td>
                <td className="p-3 text-center">
                  <button type="button" role="switch" aria-checked={r.soldOut} onClick={() => toggleSoldOut(r)} disabled={saving === r.id}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer disabled:opacity-40 ${r.soldOut ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-600 border-slate-300'}`}
                    data-testid={`vendor-soldout-${r.id}`}>
                    {r.soldOut ? 'Sold out: ON' : 'Off'}
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="p-10 text-center text-slate-500">No products yet. Add products from Bulk Upload.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};
