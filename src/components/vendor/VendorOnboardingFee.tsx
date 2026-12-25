import React, { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { ArrowRight, CheckCircle2, Circle, IndianRupee, Loader2, Lock, Tag } from 'lucide-react';
import { functions } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { clearPaymentReturn, isCashfreeReady, openCashfreeCheckout, paymentReturnId } from '../../services/cashfreeCheckout';
import { VendorSection } from './VendorLayout';

interface FeeStatus {
  status: 'due' | 'paid' | 'waived' | 'not_required';
  steps: { details: boolean; logo: boolean; products: boolean; open: boolean };
  amount: number;
  paid: number | null;
  paidAt: string | null;
}

const money = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export const VendorOnboardingFee: React.FC<{ vendorId: string; onNavigateSection: (sec: VendorSection) => void }> = ({ vendorId, onNavigateSection }) => {
  const { addToast } = useApp();
  const [fee, setFee] = useState<FeeStatus | null>(null);
  const [error, setError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [quote, setQuote] = useState<{ amount: number; discount: number; couponCode: string } | null>(null);
  const [busy, setBusy] = useState<'' | 'coupon' | 'pay' | 'verify'>('');

  const call = useCallback(
    async (data: Record<string, unknown>) => (await httpsCallable<any, any>(functions, 'vendorOnboardingFee')({ vendorId, ...data })).data,
    [vendorId]
  );

  const load = useCallback(async () => {
    try {
      setError('');
      setFee(await call({ action: 'status' }));
    } catch (err: any) {
      setError(err?.message || 'Could not load the onboarding fee.');
    }
  }, [call]);

  const verify = useCallback(async (paymentId?: string) => {
    setBusy('verify');
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
        const r = await call({ action: 'verify', ...(paymentId ? { paymentId } : {}) });
        if (r.success) {
          addToast('Onboarding fee received. Thank you!', 'success');
          break;
        }
        if (attempt === 2) addToast('Payment is not confirmed yet. If money was debited, this page updates automatically in a few minutes.', 'info');
      }
    } catch (err: any) {
      addToast(err?.message || 'Could not check the payment right now.', 'error');
    } finally {
      await load();
      setBusy('');
    }
  }, [call, load, addToast]);

  useEffect(() => {
    const returned = paymentReturnId();
    if (returned.startsWith('VOF_')) {
      clearPaymentReturn();
      void verify(returned);
    } else {
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId]);

  const applyCoupon = async () => {
    setBusy('coupon');
    try {
      const q = await call({ action: 'quote', couponCode: couponInput });
      setQuote(q.couponCode ? q : null);
    } catch (err: any) {
      setQuote(null);
      addToast(err?.message || 'This coupon is not valid.', 'error');
    } finally {
      setBusy('');
    }
  };

  const pay = async () => {
    if (!isCashfreeReady()) {
      addToast('The payment page could not load. Check your internet or ad-blocker and try again.', 'error');
      return;
    }
    setBusy('pay');
    try {
      const r = await call({ action: 'pay', couponCode: quote?.couponCode || '' });
      if (!r.alreadyPaid) {
        const result = await openCashfreeCheckout(r.paymentSessionId, r.environment);
        if (result.redirect) return;
        if (result.error) {
          addToast(result.error.message || 'Payment was not completed.', 'error');
          return;
        }
      }
      await verify(r.paymentId);
    } catch (err: any) {
      addToast(err?.message || 'Could not start the payment.', 'error');
    } finally {
      setBusy('');
    }
  };

  if (error) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-rose-200 rounded-2xl p-6 text-center space-y-3">
        <p className="text-sm text-rose-800">{error}</p>
        <button type="button" onClick={() => void load()} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">Try again</button>
      </div>
    );
  }
  if (!fee) {
    return (
      <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin" /> {busy === 'verify' ? 'Checking your payment…' : 'Loading…'}
      </div>
    );
  }

  if (fee.status !== 'due') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-emerald-200 rounded-2xl p-8 text-center space-y-3" data-testid="onboarding-fee-done">
        <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">{fee.status === 'paid' ? 'Onboarding fee paid' : 'No onboarding fee to pay'}</h1>
        {fee.status === 'paid' && fee.paid !== null && (
          <p className="text-sm text-slate-600">
            {money(fee.paid)} received{fee.paidAt ? ` on ${new Date(fee.paidAt).toLocaleDateString('en-IN')}` : ''}. Your approved products can go live.
          </p>
        )}
      </div>
    );
  }

  const amount = quote ? quote.amount : fee.amount;
  const steps: { done: boolean; label: string; go: VendorSection }[] = [
    { done: fee.steps.details, label: 'Business details and pickup address', go: 'settings' },
    { done: fee.steps.logo, label: 'Store logo', go: 'settings' },
    { done: fee.steps.products, label: 'Products uploaded and submitted', go: 'catalog' },
  ];

  return (
    <div className="max-w-xl mx-auto space-y-5" data-testid="onboarding-fee">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Onboarding Fee</h1>
        <p className="text-sm text-slate-600 mt-1">One-time payment. After this, your approved products go live on BioCart.</p>
      </div>

      <ul className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-3 p-4 text-sm">
            <span className="flex items-center gap-2.5 text-slate-800">
              {s.done ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" /> : <Circle className="w-5 h-5 text-slate-300 shrink-0" />}
              {s.label}
            </span>
            {!s.done && (
              <button type="button" onClick={() => onNavigateSection(s.go)} className="text-xs font-bold text-emerald-800 inline-flex items-center gap-1 cursor-pointer">
                Finish <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-baseline justify-between">
          <span className="text-sm font-semibold text-slate-700">Amount to pay</span>
          <span className="text-2xl font-bold text-slate-900" data-testid="fee-amount">
            {quote && <s className="text-base font-medium text-slate-400 mr-2">{money(fee.amount)}</s>}
            {money(amount)}
          </span>
        </div>
        <div className="flex gap-2">
          <input
            value={couponInput}
            onChange={(e) => { setCouponInput(e.target.value.toUpperCase()); setQuote(null); }}
            placeholder="Coupon code"
            aria-label="Coupon code"
            className="flex-1 min-w-0 px-3 py-2.5 border border-slate-300 rounded-xl text-sm uppercase"
          />
          <button type="button" onClick={applyCoupon} disabled={!couponInput.trim() || busy !== ''} className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer">
            <Tag className="w-4 h-4" /> {busy === 'coupon' ? 'Checking…' : 'Apply'}
          </button>
        </div>
        {quote && <p className="text-xs font-semibold text-emerald-700">{quote.couponCode} applied. You save {money(quote.discount)}.</p>}
        <button
          type="button"
          onClick={pay}
          disabled={!fee.steps.open || busy !== ''}
          className="w-full py-3.5 rounded-xl bg-[#004643] hover:bg-[#003532] text-white font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
          data-testid="fee-pay"
        >
          {!fee.steps.open ? <Lock className="w-4 h-4" /> : <IndianRupee className="w-4 h-4" />}
          {busy === 'pay' ? 'Opening payment…' : busy === 'verify' ? 'Checking your payment…' : fee.steps.open ? `Pay ${money(amount)}` : 'Finish the steps above first'}
        </button>
      </div>
    </div>
  );
};
