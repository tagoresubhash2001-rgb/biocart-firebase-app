import React, { useEffect, useMemo, useState } from 'react';
import { Download, Printer, RefreshCw, Search, Share2 } from 'lucide-react';
import { collectionGroup, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { BUSINESS_CONFIG } from '../../config/businessConfig';
import { useApp } from '../../context/AppContext';
import { useStoreSettings } from '../../hooks/useStoreSettings';
import { useVendor } from '../../hooks/useVendor';
import { ShippingService } from '../../services/ShippingService';
import { sellerOrderStatusLabel } from '../../constants/orderStatus';
import {
  loadPrintSetup, orderPrintPdf, PAPER_SIZES, PaperSize, PrintContent, PrintJob, PrintSetup, savePrintSetup, sheetCount, sheetGrid, slipFromOrder,
} from '../../utils/orderPrint';

const MAX_ORDERS = 30;
const SIZES = Object.keys(PAPER_SIZES) as PaperSize[];
const time = (v: any) => (v?.seconds ? v.seconds * 1000 : new Date(v || 0).getTime());
const DONE = ['shipped', 'delivered', 'cancelled', 'rejected'];

/** Print one order or many: paper, slip size and the place on the sheet are remembered for the next time. */
export const VendorPrint: React.FC<{ initialOrders?: string[] }> = ({ initialOrders = [] }) => {
  const { vendorId } = useVendor();
  const { addToast } = useApp();
  const { settings } = useStoreSettings();
  const [orders, setOrders] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string[]>(initialOrders);
  const [setup, setSetup] = useState<PrintSetup>(() => loadPrintSetup(vendorId || ''));
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(initialOrders.length > 0);
  const [busy, setBusy] = useState('');
  const [file, setFile] = useState<{ url: string; file: File; skipped: string[] } | null>(null);

  useEffect(() => {
    if (!vendorId) return;
    setSetup(loadPrintSetup(vendorId));
    return onSnapshot(query(collectionGroup(db, 'vendor_orders'), where('vendorId', '==', vendorId)), (snap) => {
      setFailed(false);
      setOrders(snap.docs.map((d) => d.data() as any)
        .filter((o) => !['awaiting_payment', 'payment_expired'].includes(String(o.status || '')))
        .sort((a, b) => time(b.createdAt) - time(a.createdAt)));
    }, () => setFailed(true));
  }, [vendorId]);

  const grid = sheetGrid(setup.paper, setup.slip)!;
  const perSheet = grid.cols * grid.rows;
  const statusOf = (o: any) => String(o.orderStatus || o.status || 'new');
  const shown = useMemo(() => (orders || []).filter((o) => {
    const t = search.trim().toLowerCase();
    if (t) return String(o.orderNumber).toLowerCase().includes(t) || String(o.fulfilment?.name || '').toLowerCase().includes(t);
    return all || !DONE.includes(statusOf(o)) || picked.includes(o.orderNumber);
  }), [orders, search, all, picked]);

  // A finished PDF belongs to the choices it was made from.
  useEffect(() => { setFile((f) => { if (f) URL.revokeObjectURL(f.url); return null; }); }, [picked, setup]);
  const change = (next: Partial<PrintSetup>) => {
    const s = { ...setup, ...next };
    if (!sheetGrid(s.paper, s.slip)) s.slip = s.paper;
    const g = sheetGrid(s.paper, s.slip)!;
    s.start = Math.min(s.start, g.cols * g.rows - 1);
    setSetup(s);
    if (vendorId) savePrintSetup(vendorId, s);
  };
  const toggle = (id: string) => setPicked((p) => {
    if (p.includes(id)) return p.filter((x) => x !== id);
    if (p.length >= MAX_ORDERS) { addToast(`You can print up to ${MAX_ORDERS} orders in one PDF.`, 'warning'); return p; }
    return [...p, id];
  });
  const ids = shown.slice(0, MAX_ORDERS).map((o) => o.orderNumber);
  const allPicked = ids.length > 0 && ids.every((id) => picked.includes(id));

  const make = async () => {
    const list = (orders || []).filter((o) => picked.includes(o.orderNumber)).sort((a, b) => time(a.createdAt) - time(b.createdAt));
    if (!list.length) return;
    setBusy('Making the PDF…');
    try {
      const jobs: PrintJob[] = []; const skipped: string[] = [];
      for (const [i, o] of list.entries()) {
        const awb = o.awbNumber || o.trackingNumber || null;
        const job: PrintJob = {};
        if (setup.content !== 'label') job.slip = slipFromOrder(o, awb);
        if (setup.content !== 'slip') {
          setBusy(`Getting courier label ${i + 1} of ${list.length}…`);
          try { if (!awb) throw new Error('not booked'); job.label = await ShippingService.getShippingLabelPdf(awb); } catch { skipped.push(o.orderNumber); }
        }
        if (job.slip || job.label) jobs.push(job);
      }
      if (!jobs.length) { addToast('These orders have no courier label yet. Book the courier first, or choose "Order slip".', 'warning'); return; }
      const bytes = await orderPrintPdf(jobs, setup, {
        phone: settings?.contactPhone || BUSINESS_CONFIG.contact.supportPhoneDisplay, email: settings?.contactEmail || BUSINESS_CONFIG.contact.supportEmail,
      });
      const name = `BioCart-${list.length === 1 ? list[0].orderNumber : `${list.length}-orders`}-${PAPER_SIZES[setup.paper].label.replace(/\W+/g, '-')}.pdf`;
      const made = new File([bytes as any], name, { type: 'application/pdf' });
      setFile({ url: URL.createObjectURL(made), file: made, skipped });
    } catch (e: any) {
      console.error('Print PDF failed:', e);
      addToast('The PDF could not be made. Please try again.', 'error');
    } finally { setBusy(''); }
  };

  const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  const canShare = Boolean(file && navigator.canShare?.({ files: [file.file] }));
  const share = () => { if (file) navigator.share({ files: [file.file], title: file.file.name }).catch(() => undefined); };
  const print = () => {
    if (!file) return;
    // Phones cannot print a PDF from inside a page: the share sheet or the PDF viewer has the Print button.
    if (touch) { if (canShare) share(); else window.open(file.url, '_blank'); return; }
    document.getElementById('biocart-print-frame')?.remove();
    const frame = document.createElement('iframe');
    frame.id = 'biocart-print-frame'; frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; frame.src = file.url;
    frame.onload = () => { try { frame.contentWindow!.focus(); frame.contentWindow!.print(); } catch { window.open(file.url, '_blank'); } };
    document.body.appendChild(frame);
  };
  const download = () => { if (!file) return; const a = document.createElement('a'); a.href = file.url; a.download = file.file.name; document.body.appendChild(a); a.click(); a.remove(); };

  const places = picked.length * (setup.content === 'both' ? 2 : 1);
  const select = 'w-full mt-1 px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-900';

  return (
    <div className="space-y-5" data-testid="vendor-print">
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2"><Printer className="w-5 h-5 text-emerald-600" /> Print orders</h1>
        <p className="text-sm text-slate-600 mt-1">Choose one order, or many together. Your phone number is never printed; customers see BioCart customer care.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px] items-start">
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 min-w-0">
          <h2 className="font-bold text-slate-900">1. Orders <span className="text-emerald-700" data-testid="print-picked">({picked.length} chosen)</span></h2>
          <label className="relative block">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search orders" placeholder="Order number or customer name" className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm" />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" onClick={() => setPicked(allPicked ? [] : ids)} disabled={!ids.length} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-800 disabled:opacity-50 cursor-pointer">{allPicked ? 'Clear all' : `Choose all (${ids.length})`}</button>
            <button type="button" onClick={() => setAll(!all)} aria-pressed={all} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-800 cursor-pointer">{all ? 'Show only orders to send' : 'Show old orders too'}</button>
          </div>
          {failed && <p className="text-sm text-red-700">Orders could not be loaded. Check your internet and open this page again.</p>}
          {!orders && !failed && <p className="text-sm text-slate-500">Loading orders…</p>}
          {orders && !shown.length && <p className="text-sm text-slate-600 py-6 text-center">{orders.length ? 'No orders waiting to be sent. Use "Show old orders too" to print an older one.' : 'No orders yet.'}</p>}
          <ul className="divide-y divide-slate-100 max-h-[55vh] overflow-y-auto">
            {shown.map((o) => (
              <li key={o.orderNumber}>
                <label className="flex items-start gap-3 py-3 px-1 cursor-pointer">
                  <input type="checkbox" checked={picked.includes(o.orderNumber)} onChange={() => toggle(o.orderNumber)} className="w-5 h-5 mt-0.5 shrink-0 accent-emerald-700" />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex flex-wrap justify-between gap-x-3"><strong className="text-slate-900 break-all">{o.orderNumber}</strong><span className="text-xs font-semibold text-emerald-800">{sellerOrderStatusLabel(statusOf(o) as any)}</span></span>
                    <span className="block text-slate-700">{[o.fulfilment?.name, o.fulfilment?.city].filter(Boolean).join(', ')}</span>
                    <span className="block text-xs text-slate-500 truncate">{(o.items || []).map((i: any) => `${i.name} ×${i.quantity}`).join(', ')}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 lg:sticky lg:top-4">
          <h2 className="font-bold text-slate-900">2. Print setup</h2>
          <label className="block text-sm font-semibold text-slate-700">What to print
            <select value={setup.content} onChange={(e) => change({ content: e.target.value as PrintContent })} className={select}>
              <option value="slip">Order slip</option><option value="label">Courier label (EKART)</option><option value="both">Order slip and courier label</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-semibold text-slate-700">Paper in printer
              <select value={setup.paper} onChange={(e) => change({ paper: e.target.value as PaperSize, start: 0 })} className={select}>
                {SIZES.map((k) => <option key={k} value={k}>{PAPER_SIZES[k].label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-slate-700">Size of each slip
              <select value={setup.slip} onChange={(e) => change({ slip: e.target.value as PaperSize, start: 0 })} className={select}>
                {SIZES.filter((k) => sheetGrid(setup.paper, k)).map((k) => { const g = sheetGrid(setup.paper, k)!; return <option key={k} value={k}>{PAPER_SIZES[k].label}{g.cols * g.rows > 1 ? ` (×${g.cols * g.rows})` : ''}</option>; })}
              </select>
            </label>
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-700">{perSheet > 1 ? 'Tap the place where printing starts' : 'One slip on each sheet'}</p>
            <div className="mt-2 mx-auto grid border-2 border-slate-400 bg-slate-50" style={{ gridTemplateColumns: `repeat(${grid.cols}, 1fr)`, gridTemplateRows: `repeat(${grid.rows}, 1fr)`, aspectRatio: `${grid.w} / ${grid.h}`, width: grid.w > grid.h ? 230 : 170 }}>
              {Array.from({ length: perSheet }, (_, i) => {
                const filled = i >= setup.start && i < setup.start + Math.max(1, places);
                return (
                  <button key={i} type="button" onClick={() => change({ start: i })} disabled={perSheet === 1} aria-pressed={i === setup.start}
                    aria-label={`Start at row ${Math.floor(i / grid.cols) + 1}, column ${(i % grid.cols) + 1}`}
                    className={`border border-dashed border-slate-400 text-xs font-bold cursor-pointer min-w-0 ${filled ? 'bg-emerald-700 !text-white' : 'bg-white text-slate-500'}`}>
                    {filled ? i - setup.start + 1 : ''}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-600 mt-2 text-center">{picked.length ? `${picked.length} order${picked.length > 1 ? 's' : ''}, ${sheetCount(places, setup)} sheet${sheetCount(places, setup) > 1 ? 's' : ''} of ${PAPER_SIZES[setup.paper].label}` : 'Choose orders first'}. This setup is saved for next time.</p>
          </div>

          {!file ? (
            <button type="button" onClick={make} disabled={!picked.length || Boolean(busy)} className="w-full py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 !text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer">
              {busy ? <><RefreshCw className="w-4 h-4 animate-spin" /> {busy}</> : 'Make PDF'}
            </button>
          ) : (
            <div className="space-y-2" data-testid="print-ready">
              <p className="text-sm font-bold text-emerald-800">PDF is ready.</p>
              {file.skipped.length > 0 && <p className="text-sm text-amber-800">No courier label for: {file.skipped.join(', ')}</p>}
              <button type="button" onClick={print} className="w-full py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 !text-white font-bold flex items-center justify-center gap-2 cursor-pointer"><Printer className="w-4 h-4" /> Print</button>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={download} className="py-2.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-800 flex items-center justify-center gap-2 cursor-pointer"><Download className="w-4 h-4" /> Download</button>
                {canShare ? <button type="button" onClick={share} className="py-2.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-800 flex items-center justify-center gap-2 cursor-pointer"><Share2 className="w-4 h-4" /> Share</button>
                  : <a href={file.url} target="_blank" rel="noreferrer" className="py-2.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-800 flex items-center justify-center">Open PDF</a>}
              </div>
              <p className="text-xs text-slate-600">{touch ? 'On a phone: Print opens the share menu, then choose Print or your printer app. ' : ''}In the printer window choose {PAPER_SIZES[setup.paper].label} paper and "Actual size" (100%).</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
