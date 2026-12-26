import React, { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { formatPaise } from '../../utils/sellerMoney';

export interface PayoutStatus {
  configured: boolean;
  environment: 'PRODUCTION' | 'SANDBOX' | null;
  enabled: boolean;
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

/** Switch and plain explanation for automatic Tuesday payouts. */
export const AutoPayoutsCard: React.FC<{ status: PayoutStatus | false | null; onChanged: () => void; toPayPaise: number }> = ({ status, onChanged, toPayPaise }) => {
  const { addToast } = useApp();
  const [busy, setBusy] = useState(false);
  if (status === null) return null;

  const live = status !== false && status.configured && status.environment === 'PRODUCTION';
  const on = live && status.enabled;

  const toggle = async () => {
    const question = on
      ? 'Turn automatic payouts off? You will pay each seller from your bank and enter the UTR.'
      : 'Turn automatic payouts on? Every Tuesday between 5 and 6 PM real money goes from your Cashfree Payouts balance to each seller.';
    if (!window.confirm(question)) return;
    setBusy(true);
    try {
      await callVendorPayouts({ action: on ? 'disable' : 'enable' });
      addToast(on ? 'Automatic payouts are off.' : 'Automatic payouts are on.', 'success');
      onChanged();
    } catch (err: any) {
      addToast(err?.message || 'Could not change automatic payouts.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3" data-testid="auto-payouts">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold text-slate-900">
          Automatic Tuesday payouts: <span className={on ? 'text-emerald-700' : 'text-slate-600'}>{on ? 'On' : 'Off'}</span>
        </h2>
        {live && (
          <button
            type="button" data-need="owner" onClick={toggle} disabled={busy}
            className={`px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer ${on ? 'bg-slate-100 text-slate-800 hover:bg-slate-200' : 'bg-emerald-700 text-white hover:bg-emerald-800'}`}
          >
            {busy ? 'Saving…' : on ? 'Turn off' : 'Turn on'}
          </button>
        )}
      </div>
      {!live ? (
        <p className="text-sm text-slate-600">
          {status !== false && status.environment === 'SANDBOX'
            ? 'Cashfree Payouts is using test keys. Add the live keys to use it.'
            : 'Cashfree Payouts is not connected yet.'}{' '}
          Until then, pay each seller from your bank on Tuesday before 6 PM, press &ldquo;Mark as paid&rdquo; and enter the UTR.
        </p>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            {on
              ? 'Keep enough money in Cashfree Payouts before Tuesday 5 PM. The system calculates at 5 PM and sends to every seller before 6 PM.'
              : 'While this is off, use “Pay with Cashfree” for one seller, or pay from your bank and enter the UTR.'}
          </p>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div><dt className="text-xs text-slate-500">Delivered, for the coming Tuesday</dt><dd className="font-bold text-slate-900">{formatPaise(status.upcomingPaise)}</dd></div>
            <div><dt className="text-xs text-slate-500">Already calculated, to pay</dt><dd className="font-bold text-slate-900">{formatPaise(toPayPaise)}</dd></div>
            <div><dt className="text-xs text-slate-500">Cashfree transfer charges so far, paid by BioCart</dt><dd className="font-bold text-slate-900">{formatPaise(status.payoutChargesPaise)}</dd></div>
          </dl>
        </>
      )}
    </section>
  );
};
