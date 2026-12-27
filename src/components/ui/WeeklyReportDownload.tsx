import React, { useMemo, useState } from 'react';
import { collection, collectionGroup, getDocs, query, where } from 'firebase/firestore';
import { Download } from 'lucide-react';
import { db } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { formatPaise } from '../../utils/sellerMoney';
import { WeeklyReport, buildWeeklyReport, reportFileName, reportSummary, reportWeeks, weeklyReportCsv, weeklyReportPdf } from '../../utils/weeklyReport';

const save = (data: BlobPart, type: string, name: string) => {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** Pick a week, see the calculation, download it as PDF or Excel (CSV). Used by the seller and by the admin. */
export const WeeklyReportDownload: React.FC<{ vendorId: string; sellerName?: string; initialCycleId?: string }> = ({ vendorId, sellerName, initialCycleId }) => {
  const { addToast } = useApp();
  const weeks = useMemo(() => {
    const list = reportWeeks(new Date());
    return !initialCycleId || list.some((w) => w.cycleId === initialCycleId) ? list : reportWeeks(new Date(), 104).filter((w, i) => i < 13 || w.cycleId === initialCycleId);
  }, [initialCycleId]);
  const [cycleId, setCycleId] = useState(initialCycleId || weeks[0].cycleId);
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      const mine = where('vendorId', '==', vendorId);
      const [orders, settlements] = await Promise.all([
        getDocs(query(collectionGroup(db, 'vendor_orders'), mine)), getDocs(query(collection(db, 'vendor_settlements'), mine)),
      ]);
      const list = orders.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
      const settlement = settlements.docs.map((d) => d.data() as any).find((s) => s.cycleId === cycleId) || null;
      const week = weeks.find((w) => w.cycleId === cycleId)!;
      setReport(buildWeeklyReport(week, sellerName || settlement?.vendorName || list[0]?.vendorStoreName || vendorId, list, settlement));
    } catch (err: any) {
      addToast(err?.message || 'Could not load the report.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const pdf = async (r: WeeklyReport) => {
    try { save(await weeklyReportPdf(r) as BlobPart, 'application/pdf', reportFileName(r, 'pdf')); }
    catch (err: any) { addToast(err?.message || 'Could not make the PDF.', 'error'); }
  };

  const button = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50';
  return (
    <div className="space-y-4" data-testid="weekly-report">
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <label className="flex-1 text-xs font-semibold text-slate-600">
          Week (Tuesday to Monday)
          <select value={cycleId} onChange={(e) => { setCycleId(e.target.value); setReport(null); }} className="mt-1 w-full min-h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm font-normal text-slate-900">
            {weeks.map((w) => <option key={w.cycleId} value={w.cycleId}>{w.label}{w.current ? ' (this week)' : ''}</option>)}
          </select>
        </label>
        <button type="button" onClick={load} disabled={busy} className={`${button} bg-slate-900 text-white hover:bg-slate-800`}>{busy ? 'Loading…' : 'Show report'}</button>
      </div>
      {report && (
        <div className="rounded-xl border border-slate-200 p-4 space-y-3 text-sm">
          <p className="font-semibold text-slate-900">{report.shipped.length} order(s) shipped, {report.billed.length} delivered order(s) in this payout</p>
          <dl className="max-w-md space-y-1">
            {reportSummary(report).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4"><dt className="text-slate-600">{label}</dt><dd className="font-mono text-slate-900 whitespace-nowrap">{value < 0 ? '- ' : ''}{formatPaise(Math.abs(value))}</dd></div>
            ))}
            <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 font-bold text-emerald-800"><dt>{sellerName ? 'Seller gets' : 'You get'}</dt><dd className="font-mono whitespace-nowrap">{formatPaise(report.totals.payoutPaise)}</dd></div>
          </dl>
          <p className="text-xs text-slate-600">{report.status}{report.holdReason ? `: ${report.holdReason}` : ''}{report.utr ? `. UTR ${report.utr}, ${report.paidOn}` : ''}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => pdf(report)} className={`${button} bg-emerald-700 text-white hover:bg-emerald-800`}><Download className="w-4 h-4" /> PDF</button>
            <button type="button" onClick={() => save(weeklyReportCsv(report), 'text/csv;charset=utf-8', reportFileName(report, 'csv'))} className={`${button} border border-slate-300 bg-white text-slate-900 hover:bg-slate-100`}><Download className="w-4 h-4" /> Excel (CSV)</button>
          </div>
        </div>
      )}
    </div>
  );
};
