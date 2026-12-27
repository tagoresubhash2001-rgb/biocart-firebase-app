import React, { useEffect, useState } from 'react';
import { useVendor } from '../../hooks/useVendor';
import { db } from '../../config/firebase';
import { doc, collection, onSnapshot, query, where } from 'firebase/firestore';
import { Wallet, TrendingUp, DollarSign, Clock, AlertCircle, CheckCircle, Landmark } from 'lucide-react';
import { WalletEntity } from '../../types';
import { AdminService } from '../../services/AdminService';
import { formatPaise as formatMoney, isSellerLedgerLine, ledgerAmountText } from '../../utils/sellerMoney';
import { WeeklyReportDownload } from '../ui/WeeklyReportDownload';
import { BioCartLoader } from '../ui/BioCartLoader';

/** Payout problems on BioCart's side read as "being checked": the seller has nothing to do unless we write to them. */
const PAYOUT_STATUS: Record<string, string> = {
  paid: 'Paid', processing: 'On the way', ready_for_payment: 'To be paid', on_hold: 'On hold', failed: 'Being checked', needs_review: 'Being checked', offset_by_adjustments: 'Adjusted',
};

export const VendorWallet: React.FC = () => {
  const { vendorId, loading: vendorLoading } = useVendor();
  const [wallet, setWallet] = useState<Partial<WalletEntity>>({});
  const [dataLoading, setDataLoading] = useState(true);
  const [ledgerEntries, setLedgerEntries] = useState<any[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [settlements, setSettlements] = useState<any[]>([]);

  useEffect(() => {
    if (vendorLoading) return;
    if (!vendorId) {
      setDataLoading(false);
      setLedgerLoading(false);
      return;
    }
    
    const unsubWallet = onSnapshot(doc(db, 'vendor_wallets', vendorId), (docSnap) => {
      if (docSnap.exists()) {
        setWallet(docSnap.data() as WalletEntity);
      } else {
        setWallet({
          pending: 0,
          onHold: 0,
          available: 0,
          settling: 0,
          paidOut: 0,
          lifetimeGross: 0,
          lifetimeCommission: 0,
          lifetimeSettled: 0
        });
      }
      setDataLoading(false);
    });

    const unsubLedger = AdminService.subscribeToFinancialLedger((entries) => {
      setLedgerEntries(entries.filter(isSellerLedgerLine));
      setLedgerLoading(false);
    }, vendorId);

    const settlementsQuery = query(collection(db, 'vendor_settlements'), where('vendorId', '==', vendorId));
    const unsubSettlements = onSnapshot(
      settlementsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setSettlements(list);
      },
      () => undefined
    );

    return () => {
      unsubWallet();
      unsubLedger();
      unsubSettlements();
    };
  }, [vendorId, vendorLoading]);

  if (vendorLoading || dataLoading) {
    return (
      <div className="flex justify-center p-12">
        <BioCartLoader message="Loading wallet and settlement ledger..." size="md" />
      </div>
    );
  }

  const toDeduct = Number((wallet as any).adjustmentDue) || 0;

  return (
    <div className="max-w-5xl mx-auto space-y-6 p-4">
      <h2 className="text-2xl font-bold font-display text-charcoal-900 flex items-center gap-3">
        <Wallet className="w-8 h-8 text-emerald-600" />
        Wallet & Earnings
      </h2>
      
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white rounded-2xl border border-slate-150 shadow-sm flex items-center gap-4">
          <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600">
            <CheckCircle className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Available Balance</p>
            <p className="text-2xl font-bold text-charcoal-900">{formatMoney(wallet.available)}</p>
            {toDeduct > 0 && (
              <p className="text-[11px] text-amber-800">{formatMoney(toDeduct)} will be deducted. You get {formatMoney(Math.max(0, (wallet.available || 0) - toDeduct))}.</p>
            )}
          </div>
        </div>
        
        <div className="p-5 bg-white rounded-2xl border border-slate-150 shadow-sm flex items-center gap-4">
          <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center text-amber-600">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Pending (not delivered yet)</p>
            <p className="text-2xl font-bold text-charcoal-900">{formatMoney((wallet as any).pendingBalance ?? wallet.pending)}</p>
          </div>
        </div>

        <div className="p-5 bg-white rounded-2xl border border-slate-150 shadow-sm flex items-center gap-4">
          <div className="w-10 h-10 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">In this week&rsquo;s payout</p>
            <p className="text-2xl font-bold text-charcoal-900">{formatMoney(wallet.settling)}</p>
          </div>
        </div>

        <div className="p-5 bg-white rounded-2xl border border-slate-150 shadow-sm flex items-center gap-4">
          <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center text-red-600">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">On Hold</p>
            <p className="text-2xl font-bold text-charcoal-900">{formatMoney(wallet.onHold)}</p>
          </div>
        </div>

        <div className="p-5 bg-slate-50 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 md:col-span-2">
          <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-600">
            <DollarSign className="w-5 h-5" />
          </div>
          <div className="flex gap-12 w-full">
            <div>
              <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Total Paid Out</p>
              <p className="text-2xl font-bold text-charcoal-900">{formatMoney(wallet.paidOut)}</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Total sales, before commission and courier</p>
              <p className="text-2xl font-bold text-charcoal-900">{formatMoney(wallet.lifetimeGross)}</p>
            </div>
          </div>
        </div>
      </div>
      
      {vendorId && (
        <section className="bg-white rounded-2xl border border-slate-150 shadow-sm p-6 mt-6 space-y-4">
          <div>
            <h3 className="font-bold text-lg text-charcoal-900">Weekly billing report</h3>
            <p className="text-sm text-slate-600">Orders you shipped, commission, courier and what you get, order by order.</p>
          </div>
          <WeeklyReportDownload vendorId={vendorId} />
        </section>
      )}

      {/* Weekly Tuesday Settlements */}
      <div className="bg-white rounded-2xl border border-slate-150 shadow-sm p-6 mt-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-bold text-lg text-charcoal-900 flex items-center gap-2">
              <Landmark className="w-5 h-5 text-emerald-600" />
              Tuesday Settlement Batches
            </h3>
            <p className="text-xs text-slate-500">Scheduled weekly cycles (Tue–Mon IST) with bank transfer UTR verification.</p>
          </div>
          {toDeduct > 0 && (
            <span className="text-xs font-bold px-3 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg">
              To deduct from next payout: {formatMoney(toDeduct)}
            </span>
          )}
        </div>

        {settlements.length === 0 ? (
          <div className="text-center py-6 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
            <p className="text-xs text-slate-500 font-medium">No weekly settlement batches generated yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-2.5 px-3">Cycle</th>
                  <th className="py-2.5 px-3">Orders</th>
                  <th className="py-2.5 px-3">You get</th>
                  <th className="py-2.5 px-3">UTR Reference</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-150">
                {settlements.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/50">
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">{s.cycleId || s.id}</td>
                    <td className="py-2.5 px-3 text-slate-600">{s.orderCount || 0} order(s)</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-emerald-700">{formatMoney(s.amountPaise)}
                      {s.adjustmentsPaise > 0 && <div className="text-[10px] font-normal text-slate-500">{formatMoney(s.grossPaise)} − {formatMoney(s.adjustmentsPaise)} deducted</div>}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{s.utr ? `${s.utr} (${s.paidOn || ''})` : '—'}</td>
                    <td className="py-2.5 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                        s.status === 'paid'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {PAYOUT_STATUS[s.status] || 'To be paid'}
                      </span>
                      {s.status === 'on_hold' && s.holdReason && <p className="mt-1 text-[11px] text-slate-600">{s.holdReason}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-150 shadow-sm p-6 mt-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-bold text-lg text-charcoal-900">Wallet & Settlement Ledger</h3>
            <p className="text-xs text-slate-500">Immutable double-entry audit history of order credits and Tuesday settlements.</p>
          </div>
          <span className="text-[11px] font-mono font-semibold px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg border border-slate-200">
            Settlement: every Tuesday
          </span>
        </div>

        {ledgerLoading ? (
          <div className="flex justify-center py-8">
            <BioCartLoader message="Syncing ledger transactions..." size="sm" />
          </div>
        ) : ledgerEntries.length === 0 ? (
          <div className="text-center py-8 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
            <p className="text-xs text-slate-500 font-medium">No financial transactions recorded yet.</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Earnings and settlement transfers will populate here in real-time.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Transaction Type</th>
                  <th className="py-2.5 px-3">Order / Batch</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-150">
                {ledgerEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/50">
                    <td className="py-2.5 px-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                      {entry.createdAt ? new Date(entry.createdAt).toLocaleDateString('en-IN', {
                        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
                      }) : '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        entry.direction === 'credit'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                      }`}>
                        {entry.entryType.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">
                      {entry.orderNumber || entry.batchId || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate">
                      {entry.description}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono font-bold whitespace-nowrap ${
                      entry.direction === 'credit' ? 'text-emerald-700' : 'text-slate-800'
                    }`}>
                      {ledgerAmountText(entry)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        entry.status === 'settled'
                          ? 'bg-emerald-100 text-emerald-800'
                          : entry.status === 'pending'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}>
                        {entry.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

