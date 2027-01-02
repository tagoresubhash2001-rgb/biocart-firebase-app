import React, { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { AlertTriangle, ArrowRight, CheckCircle2, Circle, ExternalLink, IndianRupee, Loader2, Lock, Smartphone, Tag } from 'lucide-react';
import { functions } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { clearPaymentReturn, ensureCashfreeReady, isPhoneOrTablet, openCashfreeCheckout, paymentReturnId } from '../../services/cashfreeCheckout';
import { VendorSection } from './VendorLayout';

interface FeeStatus {
  status: 'due' | 'paid' | 'waived' | 'not_required';
  enabled?: boolean;
  currency?: string;
  label?: string;
  description?: string;
  steps: { details: boolean; logo: boolean; products: boolean; open: boolean };
  amount: number;
  paid: number | null;
  paidAt: string | null;
  zeroFee?: boolean;
  lastAttemptStatus?: string | null;
  lastAttemptMessage?: string | null;
  lastPaymentStatus?: string | null;
}

const money = (n: number) => `₹${Math.max(0, n).toLocaleString('en-IN')}`;

export const VendorOnboardingFee: React.FC<{ vendorId: string; onNavigateSection: (sec: VendorSection) => void }> = ({ vendorId, onNavigateSection }) => {
  const { addToast } = useApp();
  const [fee, setFee] = useState<FeeStatus | null>(null);
  const [error, setError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [quote, setQuote] = useState<{ amount: number; discount: number; couponCode: string; paymentRequired?: boolean; zeroReason?: string | null } | null>(null);
  const [busy, setBusy] = useState<'' | 'coupon' | 'pay' | 'verify'>('');
  const [paymentNotice, setPaymentNotice] = useState<{ kind: 'info' | 'warning' | 'error'; text: string } | null>(null);

  const call = useCallback(
    async (data: Record<string, unknown>) => (await httpsCallable<any, any>(functions, 'vendorOnboardingFee')({ vendorId, ...data })).data,
    [vendorId]
  );

  const load = useCallback(async () => {
    try {
      setError('');
      const next: FeeStatus = await call({ action: 'status' });
      setFee(next);
      if (next.status === 'due' && next.lastAttemptStatus && !paymentNotice) {
        if (next.lastAttemptStatus === 'failed') {
          setPaymentNotice({
            kind: 'error',
            text: next.lastAttemptMessage || 'Your previous payment attempt failed. Please try again.',
          });
        } else if (next.lastAttemptStatus === 'dropped') {
          setPaymentNotice({
            kind: 'warning',
            text: 'Your previous payment was cancelled before completion. You can retry anytime below.',
          });
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load the onboarding fee.');
    }
  }, [call, paymentNotice]);

  const verify = useCallback(async (paymentId?: string) => {
    setBusy('verify');
    setPaymentNotice({ kind: 'info', text: 'Checking your payment status with Cashfree…' });
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 2500));
        const r = await call({ action: 'verify', ...(paymentId ? { paymentId } : {}) });
        if (r.success) {
          setPaymentNotice(null);
          addToast('Onboarding fee received. Thank you!', 'success');
          break;
        }
        // Stop polling early when Cashfree explicitly says the order is not paid / cancelled.
        if (r.status === 'EXPIRED' || r.status === 'TERMINATED') {
          setPaymentNotice({ kind: 'warning', text: 'Payment session expired or was cancelled. Please tap Pay to start a fresh payment.' });
          break;
        }
        if (attempt === 2) {
          const msg = 'Payment is not confirmed yet. If money was debited, this page updates automatically within a few minutes. You can retry if cancelled.';
          setPaymentNotice({ kind: 'warning', text: msg });
          addToast(msg, 'info');
        }
      }
    } catch (err: any) {
      const msg = err?.message || 'Could not check the payment right now.';
      setPaymentNotice({ kind: 'error', text: msg });
      addToast(msg, 'error');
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
    setPaymentNotice(null);
    try {
      const q = await call({ action: 'quote', couponCode: couponInput });
      setQuote(q.couponCode ? q : null);
      if (q.couponCode) {
        addToast(
          q.amount === 0
            ? `Coupon ${q.couponCode} applied — payable amount is now ₹0!`
            : `Coupon ${q.couponCode} applied. You save ${money(q.discount)}.`,
          'success'
        );
      }
    } catch (err: any) {
      setQuote(null);
      addToast(err?.message || 'This coupon is not valid.', 'error');
    } finally {
      setBusy('');
    }
  };

  const pay = async (preferFullPage = false) => {
    setPaymentNotice(null);
    setBusy('pay');
    try {
      const currentAmount = quote ? quote.amount : (fee?.amount ?? 0);
      if (currentAmount > 0 && !(await ensureCashfreeReady())) {
        const msg = 'The payment page could not load. Check your internet or ad-blocker and try again.';
        setPaymentNotice({ kind: 'error', text: msg });
        addToast(msg, 'error');
        return;
      }

      const r = await call({ action: 'pay', couponCode: quote?.couponCode || '' });
      if (r.zeroFee) {
        setPaymentNotice(null);
        addToast(
          r.zeroReason === 'coupon_full_discount'
            ? 'Coupon covered the onboarding fee! No payment required.'
            : 'Onboarding complete — no payment required.',
          'success'
        );
        await load();
        return;
      }
      if (!r.alreadyPaid) {
        const result = await openCashfreeCheckout(r.paymentSessionId, r.environment, { preferFullPage });
        if (result.redirect) return;
        if (result.error) {
          const msg = result.error.message || 'Payment was not completed. Please try again.';
          setPaymentNotice({ kind: 'warning', text: msg });
          addToast(msg, 'warning');
          return;
        }
      }
      await verify(r.paymentId);
    } catch (err: any) {
      const msg = err?.message || 'Could not start the payment.';
      setPaymentNotice({ kind: 'error', text: msg });
      addToast(msg, 'error');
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
        <h1 className="text-xl font-bold text-slate-900">
          {fee.status === 'paid' && fee.zeroFee
            ? 'Onboarding fee waived by coupon'
            : fee.status === 'paid'
            ? 'Onboarding fee paid'
            : 'No onboarding fee to pay'}
        </h1>
        {fee.status === 'paid' && fee.paid !== null && (
          <p className="text-sm text-slate-600">
            {money(fee.paid)} recorded{fee.paidAt ? ` on ${new Date(fee.paidAt).toLocaleDateString('en-IN')}` : ''}. Your approved products can go live.
          </p>
        )}
        {fee.status !== 'paid' && (
          <p className="text-sm text-slate-600">Payment is not required for your store. Your approved products can go live.</p>
        )}
      </div>
    );
  }

  const amount = quote ? quote.amount : fee.amount;
  const isZero = amount === 0 || fee.enabled === false;
  const mobile = isPhoneOrTablet();
  const steps: { done: boolean; label: string; go: VendorSection }[] = [
    { done: fee.steps.details, label: 'Business details and pickup address', go: 'settings' },
    { done: fee.steps.logo, label: 'Store logo', go: 'settings' },
    { done: fee.steps.products, label: 'Products uploaded and submitted', go: 'catalog' },
  ];

  return (
    <div className="max-w-xl mx-auto space-y-5" data-testid="onboarding-fee">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{fee.label || 'Onboarding Fee'}</h1>
        <p className="text-sm text-slate-600 mt-1">{fee.description || 'One-time payment. After this, your approved products go live on BioCart.'}</p>
      </div>

      {paymentNotice && (
        <div
          className={`rounded-2xl p-4 border text-xs flex items-start gap-2.5 ${
            paymentNotice.kind === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : paymentNotice.kind === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
          data-testid="payment-notice"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <p>{paymentNotice.text}</p>
        </div>
      )}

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
            {quote && quote.discount > 0 && <s className="text-base font-medium text-slate-400 mr-2">{money(fee.amount)}</s>}
            {money(amount)}
          </span>
        </div>

        {fee.amount > 0 && (
          <div className="flex gap-2">
            <input
              value={couponInput}
              onChange={(e) => { setCouponInput(e.target.value.toUpperCase()); setQuote(null); }}
              placeholder="Onboarding coupon code"
              aria-label="Coupon code"
              className="flex-1 min-w-0 px-3 py-2.5 border border-slate-300 rounded-xl text-sm uppercase"
            />
            <button type="button" onClick={applyCoupon} disabled={!couponInput.trim() || busy !== ''} className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer">
              <Tag className="w-4 h-4" /> {busy === 'coupon' ? 'Checking…' : 'Apply'}
            </button>
          </div>
        )}
        {quote && (
          <p className="text-xs font-semibold text-emerald-700">
            {quote.couponCode} applied. {quote.amount === 0 ? 'Payable amount is ₹0 — no payment needed.' : `You save ${money(quote.discount)}.`}
          </p>
        )}

        <button
          type="button"
          onClick={() => void pay(false)}
          disabled={!fee.steps.open || busy !== ''}
          className="w-full py-3.5 rounded-xl bg-[#004643] hover:bg-[#003532] text-white font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
          data-testid="fee-pay"
        >
          {!fee.steps.open ? <Lock className="w-4 h-4" /> : isZero ? <CheckCircle2 className="w-4 h-4" /> : <IndianRupee className="w-4 h-4" />}
          {busy === 'pay'
            ? (isZero ? 'Completing onboarding…' : 'Opening Cashfree checkout…')
            : busy === 'verify'
            ? 'Checking your payment…'
            : !fee.steps.open
            ? 'Finish the steps above first'
            : isZero
            ? 'Complete Onboarding (₹0)'
            : `Pay ${money(amount)}`}
        </button>

        {!isZero && fee.steps.open && (
          <div className="pt-1 text-center space-y-2">
            <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              {mobile
                ? 'Opens full-page Cashfree checkout so Google Pay, PhonePe, Paytm & BHIM launch directly (QR also available).'
                : 'Opens Cashfree checkout with QR code, UPI ID, cards & netbanking.'}
            </p>
            {!mobile && (
              <button
                type="button"
                onClick={() => void pay(true)}
                disabled={busy !== ''}
                className="text-[11px] font-semibold text-emerald-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" /> Open full-page Cashfree checkout instead
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
