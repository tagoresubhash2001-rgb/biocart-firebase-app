import React, { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../config/firebase';
import { formatPaise } from '../../utils/sellerMoney';
import type { SettlementBatchItem } from './AdminPayouts';

export interface PayoutStatus {
  configured: boolean;
  environment: 'PRODUCTION' | 'SANDBOX' | null;
  upcomingPaise: number;
  payoutChargesPaise: number;
}

export const callVendorPayouts = async (data: Record<string, unknown>) =>
  (await httpsCallable<any, any>(functions, 'vendorPayouts')(data)).data;

/** null = still loading, false = the payout function is not set up on the server yet. */
export function usePayoutStatus() {
  const [status, setStatus] = useState<PayoutStatus | false | null>(null);
  const reload = useCallback(() => callVendorPayouts({ action: 'status' }).then(setStatus).catch(() => setStatus(false)), []);
  useEffect(() => { reload(); }, [reload]);
  return { status, reload };
}

/** Where every rupee of a settlement goes. Older settlements have no stored breakdown. */
export function settlementLines(s: SettlementBatchItem): Array<[string, number]> | null {
  const b = s.breakdown;
  if (!b) return null;
  const lines: Array<[string, number]> = [['Items sold', b.itemsPaise]];
  if (b.sellerCouponPaise) lines.push(['Seller coupons', -b.sellerCouponPaise]);
  lines.push(['BioCart commission', -b.commissionPaise], ['EKART courier (GST included)', -b.courierPaise]);
  if (b.courierOwedPaise) lines.push(['Courier moved to a later payout', b.courierOwedPaise]);
  if (s.adjustmentsPaise) lines.push(['Earlier refunds and courier charges', -s.adjustmentsPaise]);
  return lines;
}

interface PayoutDayCardProps {
  status: PayoutStatus | false | null;
  toPay: SettlementBatchItem[];
  held: SettlementBatchItem[];
  busy: boolean;
  onSettleAll: () => void;
}

/** What to pay now, what BioCart keeps from it, and one button to settle everyone. */
export const PayoutDayCard: React.FC<PayoutDayCardProps> = ({ status, toPay, held, busy, onSettleAll }) => {
  const sum = (list: SettlementBatchItem[], pick: (s: SettlementBatchItem) => number | undefined) => list.reduce((t, s) => t + (pick(s) || 0), 0);
  const connected = Boolean(status) && (status as PayoutStatus).environment === 'PRODUCTION';
  const total = sum(toPay, (s) => s.amountPaise);
  const figures: Array<[string, number]> = [
    ['BioCart commission in these payouts', sum(toPay, (s) => s.breakdown?.commissionPaise)],
    ['EKART courier taken from sellers', sum(toPay, (s) => s.breakdown?.courierPaise)],
    [`On hold (${held.length})`, sum(held, (s) => s.amountPaise)],
    ...(connected ? [['Cashfree transfer charges so far, paid by BioCart', (status as PayoutStatus).payoutChargesPaise] as [string, number]] : []),
  ];

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4" data-testid="payout-day">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-600">To pay sellers now</h2>
          <p className="text-3xl font-bold text-slate-900">{formatPaise(total)}</p>
          <p className="text-sm text-slate-600">{toPay.length} seller(s). Calculated every Tuesday at 5 PM.</p>
        </div>
        {connected && toPay.length > 0 && (
          <button type="button" data-need="owner" onClick={onSettleAll} disabled={busy} className="min-h-11 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
            {busy ? 'Sending…' : `Settle all ${toPay.length}`}
          </button>
        )}
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
        {figures.map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="font-bold text-slate-900">{formatPaise(value)}</dd></div>)}
      </dl>
      {status !== null && (
        <p className="text-sm text-slate-600 border-t border-slate-100 pt-3">
          {connected
            ? 'Move this amount from your bank to Cashfree Payouts first. Nothing is sent until you press Settle.'
            : status !== false && status.environment === 'SANDBOX'
              ? 'Cashfree Payouts is using test keys. Until the live keys are added, press Settle, pay from your bank and save the UTR.'
              : 'Cashfree Payouts is not connected yet. Press Settle, pay from your bank and save the UTR. After it is connected, one click sends the money.'}
        </p>
      )}
    </section>
  );
};
