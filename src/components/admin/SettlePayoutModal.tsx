import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { X } from 'lucide-react';
import { db } from '../../config/firebase';
import { formatPaise } from '../../utils/sellerMoney';
import { WeeklyReportDownload } from '../ui/WeeklyReportDownload';
import type { SettlementBatchItem } from './AdminPayouts';
import { settlementLines } from './PayoutDayCard';

interface SettlePayoutModalProps {
  item: SettlementBatchItem;
  mode: 'settle' | 'hold' | 'report';
  /** Live Cashfree Payouts keys exist, so one click can send the money. */
  canSend: boolean;
  busy: boolean;
  onClose: () => void;
  onSend: () => void;
  onMarkPaid: (utr: string, paidOn: string) => void;
  onHold: (reason: string) => void;
}

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const field = 'mt-1 w-full min-h-11 px-3 rounded-xl border border-slate-300 text-sm font-normal text-slate-900';

/** One seller's payout: how it was calculated, then settle it, hold it, or download the bill. */
export const SettlePayoutModal: React.FC<SettlePayoutModalProps> = ({ item, mode, canSend, busy, onClose, onSend, onMarkPaid, onHold }) => {
  const [bank, setBank] = useState<any>(item.bankDetails || {});
  const [byHand, setByHand] = useState(!canSend);
  const [utr, setUtr] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [reason, setReason] = useState('');

  // Full account details are readable by administrators only; finance staff keep the masked number.
  useEffect(() => {
    if (mode !== 'settle') return;
    getDoc(doc(db, 'vendors', item.vendorId, 'private', 'settlement')).then((d) => { if (d.exists()) setBank((b: any) => ({ ...b, ...d.data() })); }).catch(() => undefined);
  }, [item.vendorId, mode]);

  const name = item.vendorName || item.vendorId;
  const lines = settlementLines(item);
  const account: Array<[string, string]> = [['Name', bank.beneficiaryName], ['Account', bank.accountNumber || bank.accountNumberMasked], ['IFSC', bank.ifscCode], ['Bank', bank.bankName]].filter((r): r is [string, string] => Boolean(r[1]));
  const primary = 'w-full min-h-12 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold disabled:opacity-50 cursor-pointer';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label={`${name} payout`}>
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{mode === 'hold' ? `Hold ${name}'s payout` : mode === 'report' ? `${name}: weekly bill` : `Settle ${name}`}</h2>
            <p className="text-sm text-slate-600">{item.orderCount || 0} delivered order(s), {item.cycleId || item.batchId}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-11 h-11 -m-2 flex items-center justify-center text-slate-600 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        {mode === 'report' ? <WeeklyReportDownload vendorId={item.vendorId} sellerName={name} initialCycleId={item.cycleId || item.batchId} /> : (
          <dl className="space-y-1.5 text-sm" data-testid="settle-lines">
            {(lines || []).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4"><dt className="text-slate-600">{label}</dt><dd className="font-mono text-slate-900 whitespace-nowrap">{value < 0 ? '- ' : ''}{formatPaise(Math.abs(value))}</dd></div>
            ))}
            <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 text-base font-bold text-slate-900"><dt>Seller gets</dt><dd className="font-mono whitespace-nowrap">{formatPaise(item.amountPaise)}</dd></div>
          </dl>
        )}

        {mode === 'hold' && (
          <form onSubmit={(e) => { e.preventDefault(); onHold(reason.trim()); }} className="space-y-3">
            <label className="block text-xs font-semibold text-slate-600">Reason (the seller sees this)
              <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={200} className={field} />
            </label>
            <button type="submit" disabled={busy} className="w-full min-h-12 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-bold disabled:opacity-50 cursor-pointer">{busy ? 'Saving…' : `Hold ${formatPaise(item.amountPaise)}`}</button>
          </form>
        )}

        {mode === 'settle' && (
          <>
            <dl className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm space-y-1">
              {account.map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="text-slate-500">{label}</dt><dd className="font-mono text-slate-900 select-all text-right break-all">{value}</dd></div>)}
              {!account.length && <p className="text-rose-700">Bank details are missing. Add them in Vendors → Commercials.</p>}
            </dl>
            {canSend && !byHand && (
              <div className="space-y-2">
                <button type="button" data-need="owner" onClick={onSend} disabled={busy || item.needsBankDetails} className={primary}>{busy ? 'Sending…' : `Send ${formatPaise(item.amountPaise)} now`}</button>
                <button type="button" onClick={() => setByHand(true)} className="w-full min-h-11 text-sm font-semibold text-slate-700 underline cursor-pointer">I already paid this from my bank</button>
              </div>
            )}
            {byHand && (
              <form onSubmit={(e) => { e.preventDefault(); onMarkPaid(utr.trim(), paidOn); }} className="space-y-3">
                <p className="text-sm text-slate-600">Pay {formatPaise(item.amountPaise)} from your bank to this account, then save the UTR.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-slate-600">UTR / reference number<input value={utr} onChange={(e) => setUtr(e.target.value)} required minLength={6} maxLength={30} pattern="[A-Za-z0-9]+" className={field} /></label>
                  <label className="block text-xs font-semibold text-slate-600">Payment date<input type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} required className={field} /></label>
                </div>
                <button type="submit" data-need="edit" disabled={busy || item.needsBankDetails} className={primary}>{busy ? 'Saving…' : 'Save as paid'}</button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};
