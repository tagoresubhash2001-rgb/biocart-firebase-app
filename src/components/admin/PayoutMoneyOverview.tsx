import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ArrowRight, Landmark, Store, Wallet } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { useApp } from '../../context/AppContext';

const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const num = (v: unknown) => Number(v) || 0;

const FEE_LABEL: Record<string, string> = { due: 'Not paid', paid: 'Paid', waived: 'Waived' };

/** Where customers' money is right now, and what each seller is owed. Read-only except the onboarding-fee switch. */
export const PayoutMoneyOverview: React.FC = () => {
  const { addToast } = useApp();
  const [wallets, setWallets] = useState<Record<string, any>>({});
  const [vendors, setVendors] = useState<any[]>([]);
  const [atCashfree, setAtCashfree] = useState<{ paise: number; orders: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyVendor, setBusyVendor] = useState('');

  useEffect(() => {
    const onError = (e: Error) => { console.warn('[payout overview]', e.message); setFailed(true); };
    const stops = [
      onSnapshot(collection(db, 'vendor_wallets'), (s) => setWallets(Object.fromEntries(s.docs.map((d) => [d.id, d.data()]))), onError),
      onSnapshot(collection(db, 'vendors'), (s) => setVendors(s.docs.map((d) => ({ ...d.data(), id: d.id }))), onError),
      onSnapshot(
        query(
          collection(db, 'orders'),
          where('paymentMethod', '==', 'cashfree'),
          where('financialsAllocated', '==', true),
          where('financialSummary.gatewayFeeStatus', '==', 'pending_reconciliation')
        ),
        (s) => {
          const open = s.docs.map((d) => d.data()).filter((o) => o.paymentStatus === 'paid');
          setAtCashfree({ paise: open.reduce((t, o) => t + num(o.totalAmountPaise), 0), orders: open.length });
        },
        onError
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  const rows = useMemo(
    () =>
      vendors
        .map((v) => {
          const w = wallets[v.id] || {};
          return {
            id: v.id,
            name: v.storeName || v.businessName || v.id,
            // Below zero when the courier costs more than the orders. One seller's shortfall must not hide another seller's money.
            waiting: Math.max(0, num(w.pending)),
            courierOver: Math.max(0, -num(w.pending)),
            ready: num(w.available),
            toPay: num(w.settling),
            held: num(w.onHold),
            deduct: num(w.adjustmentDue),
            paid: num(w.paidOut),
            bankReady: Boolean(v.settlement?.hasBankDetails) && v.settlement?.verificationStatus !== 'pending',
            fee: v.onboardingFee || null,
          };
        })
        .sort((a, b) => b.ready + b.toPay + b.waiting - (a.ready + a.toPay + a.waiting)),
    [vendors, wallets]
  );
  const sum = (k: 'waiting' | 'ready' | 'toPay' | 'held' | 'paid' | 'courierOver') => rows.reduce((t, r) => t + r[k], 0);

  const changeFee = async (vendorId: string, action: 'require' | 'waive', name: string) => {
    if (!window.confirm(action === 'require' ? `Ask ${name} to pay the onboarding fee? New products will not go live until they pay.` : `Waive the onboarding fee for ${name}?`)) return;
    setBusyVendor(vendorId);
    try {
      await httpsCallable(functions, 'vendorOnboardingFee')({ action, vendorId });
      addToast(action === 'require' ? 'Onboarding fee requested.' : 'Onboarding fee waived.', 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not change the onboarding fee.', 'error');
    } finally {
      setBusyVendor('');
    }
  };

  const steps = [
    { icon: Wallet, title: '1. With Cashfree', value: atCashfree ? money(atCashfree.paise) : '…', note: `${atCashfree?.orders ?? 0} paid order(s) not yet confirmed as sent to your bank. Cashfree sends it to your bank by itself.` },
    { icon: Landmark, title: '2. Sellers’ money to keep in your bank', value: money(sum('waiting') + sum('ready') + sum('toPay') + sum('held')), note: `Not delivered yet ${money(sum('waiting'))} · delivered ${money(sum('ready'))} · calculated, to pay ${money(sum('toPay'))} · on hold ${money(sum('held'))}${sum('courierOver') ? `. Courier is ${money(sum('courierOver'))} more than the order value; it is taken from later payouts.` : ''}` },
    { icon: Store, title: '3. Paid to sellers', value: money(sum('paid')), note: 'Counted only once there is a bank UTR.' },
  ];

  return (
    <section className="space-y-4" data-testid="payout-money-overview">
      <h2 className="text-base font-bold text-slate-900">Where is the money now?</h2>
      {failed && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">Some figures could not load. Refresh the page before you pay anyone.</p>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {steps.map((s, i) => (
          <div key={s.title} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-xs font-semibold flex items-center gap-1.5"><s.icon className="w-4 h-4" /> {s.title}</span>
              {i < steps.length - 1 && <ArrowRight className="w-4 h-4 hidden lg:block" />}
            </div>
            <p className="text-2xl font-bold text-slate-900 mt-2">{s.value}</p>
            <p className="text-xs text-slate-500 mt-1">{s.note}</p>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
            <tr>
              <th className="py-3 px-4">Seller</th>
              <th className="py-3 px-4 text-right">Not delivered yet</th>
              <th className="py-3 px-4 text-right">Delivered, next Tuesday</th>
              <th className="py-3 px-4 text-right">To pay now</th>
              <th className="py-3 px-4 text-right">Already paid</th>
              <th className="py-3 px-4">Bank account</th>
              <th className="py-3 px-4">Onboarding fee</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No sellers yet.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="py-3 px-4 font-semibold text-slate-900">{r.name}</td>
                <td className="py-3 px-4 text-right">
                  {money(r.waiting)}
                  {r.courierOver > 0 && <div className="text-amber-700">Courier {money(r.courierOver)} more than the orders</div>}
                </td>
                <td className="py-3 px-4 text-right">
                  {money(r.ready)}
                  {r.deduct > 0 && <div className="text-amber-700">− {money(r.deduct)} refunds</div>}
                </td>
                <td className="py-3 px-4 text-right font-bold text-slate-900">
                  {money(r.toPay)}
                  {r.held > 0 && <div className="font-normal text-amber-700">{money(r.held)} on hold</div>}
                </td>
                <td className="py-3 px-4 text-right">{money(r.paid)}</td>
                <td className="py-3 px-4">
                  <span className={r.bankReady ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>{r.bankReady ? 'Verified' : 'Missing or not verified'}</span>
                </td>
                <td className="py-3 px-4 whitespace-nowrap">
                  <span className="mr-2">
                    {r.fee ? FEE_LABEL[r.fee.status] || '—' : 'Not asked'}
                    {r.fee?.status === 'paid' && ` ${money(num(r.fee.paidPaise))}${r.fee.couponCode ? ` (${r.fee.couponCode})` : ''}`}
                  </span>
                  {r.fee?.status !== 'paid' && (
                    <button
                      type="button"
                      data-need="owner"
                      disabled={busyVendor === r.id}
                      onClick={() => changeFee(r.id, r.fee?.status === 'due' ? 'waive' : 'require', r.name)}
                      className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {r.fee?.status === 'due' ? 'Waive' : 'Ask for fee'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
