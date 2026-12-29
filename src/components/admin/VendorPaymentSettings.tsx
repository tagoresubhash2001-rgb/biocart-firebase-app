import React, { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  CreditCard,
  Plus,
  Trash2,
  Edit3,
  CheckCircle2,
  XCircle,
  Loader2,
  Save,
  ShieldCheck,
  Tag,
  Eye,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { functions } from '../../config/firebase';
import { useApp } from '../../context/AppContext';

export interface OnboardingFeeCoupon {
  code: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  active: boolean;
  validFrom: string | null;
  validUntil: string | null;
  usageLimit: number | null;
  usedCount: number;
  minFeeAmountPaise: number | null;
  eligibility: string;
  description: string;
  expired: boolean;
}

export interface OnboardingFeeSettings {
  enabled: boolean;
  amountPaise: number;
  currency: 'INR';
  label: string;
  description: string;
  coupons: OnboardingFeeCoupon[];
  updatedAt?: string;
}

interface RecentFeePayment {
  id: string;
  vendorId: string;
  vendorName: string;
  status: string;
  amount: number;
  listPrice: number;
  discount: number;
  couponCode: string | null;
  zeroFee: boolean;
  lastAttemptStatus: string | null;
  lastAttemptMessage: string | null;
  paidAt: string | null;
  createdAt: string | null;
}

const EMPTY_COUPON: OnboardingFeeCoupon = {
  code: '',
  discountType: 'percent',
  discountValue: 50,
  active: true,
  validFrom: null,
  validUntil: null,
  usageLimit: null,
  usedCount: 0,
  minFeeAmountPaise: null,
  eligibility: 'Vendor onboarding only',
  description: '',
  expired: false,
};

const money = (rupeesVal: number) => `₹${Math.max(0, rupeesVal).toLocaleString('en-IN')}`;

function computeLocalPreview(settings: OnboardingFeeSettings, rawCode: string) {
  const baseRupees = settings.amountPaise / 100;
  if (!settings.enabled || settings.amountPaise === 0) {
    return {
      payable: 0,
      discount: 0,
      appliedCode: null as string | null,
      note: !settings.enabled ? 'Payment disabled — onboarding completes with ₹0.' : 'Fee is ₹0 — onboarding completes without gateway.',
      error: null as string | null,
    };
  }
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    return { payable: baseRupees, discount: 0, appliedCode: null, note: 'Standard onboarding fee.', error: null };
  }
  const c = settings.coupons.find((x) => x.code.toUpperCase() === code);
  if (!c || c.expired || !c.active) {
    return { payable: baseRupees, discount: 0, appliedCode: null, note: '', error: 'Coupon is unknown, inactive, or expired.' };
  }
  const now = Date.now();
  if (c.validFrom && now < Date.parse(`${c.validFrom}T00:00:00.000+05:30`)) {
    return { payable: baseRupees, discount: 0, appliedCode: null, note: '', error: 'Coupon is not active yet.' };
  }
  if (c.validUntil && now > Date.parse(`${c.validUntil}T23:59:59.999+05:30`)) {
    return { payable: baseRupees, discount: 0, appliedCode: null, note: '', error: 'Coupon has expired.' };
  }
  if (c.usageLimit && c.usageLimit > 0 && c.usedCount >= c.usageLimit) {
    return { payable: baseRupees, discount: 0, appliedCode: null, note: '', error: 'Coupon usage limit reached.' };
  }
  if (c.minFeeAmountPaise && settings.amountPaise < c.minFeeAmountPaise) {
    return { payable: baseRupees, discount: 0, appliedCode: null, note: '', error: `Requires fee of ${money(c.minFeeAmountPaise / 100)} or more.` };
  }
  const discount =
    c.discountType === 'fixed'
      ? Math.min(baseRupees, c.discountValue)
      : Math.min(baseRupees, Math.round((baseRupees * c.discountValue) / 100));
  const payable = Math.max(0, baseRupees - discount);
  return {
    payable,
    discount,
    appliedCode: c.code,
    note: payable === 0 ? '100% covered by coupon — onboarding completes with ₹0 (no gateway redirect).' : `Coupon ${c.code} saves ${money(discount)}.`,
    error: null,
  };
}

export const VendorPaymentSettings: React.FC = () => {
  const { addToast } = useApp();
  const [settings, setSettings] = useState<OnboardingFeeSettings | null>(null);
  const [payments, setPayments] = useState<RecentFeePayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [amountInput, setAmountInput] = useState('5000');
  const [previewCoupon, setPreviewCoupon] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [couponDraft, setCouponDraft] = useState<OnboardingFeeCoupon | null>(null);

  const call = useCallback(async (payload: Record<string, unknown>) => {
    const fn = httpsCallable<any, any>(functions, 'vendorOnboardingFee');
    return (await fn(payload)).data;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await call({ action: 'getSettings' });
      const s: OnboardingFeeSettings = {
        enabled: res.settings.enabled !== false,
        amountPaise: Number(res.settings.amountPaise ?? 500000),
        currency: 'INR',
        label: res.settings.label || 'Vendor Onboarding Fee',
        description: res.settings.description || '',
        coupons: (res.settings.coupons || []).map((c: any) => ({
          code: String(c.code || '').toUpperCase(),
          discountType: c.discountType === 'fixed' ? 'fixed' : 'percent',
          discountValue: Number(c.discountValue ?? c.percentOff ?? 0),
          active: c.active !== false && c.expired !== true,
          validFrom: c.validFrom || null,
          validUntil: c.validUntil || null,
          usageLimit: c.usageLimit ?? null,
          usedCount: Number(c.usedCount || 0),
          minFeeAmountPaise: c.minFeeAmountPaise ?? null,
          eligibility: c.eligibility || '',
          description: c.description || '',
          expired: c.expired === true,
        })),
        updatedAt: res.settings.updatedAt,
      };
      setSettings(s);
      setAmountInput(String(s.amountPaise / 100));
      setPayments(Array.isArray(res.payments) ? res.payments : []);
    } catch (err: any) {
      setError(err?.message || 'Could not load vendor onboarding payment settings.');
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!settings) return;
    const num = Number(amountInput);
    if (!Number.isFinite(num) || num < 0 || num > 500000) {
      addToast('Onboarding fee must be between ₹0 and ₹5,00,000.', 'warning');
      return;
    }
    if (!settings.label.trim()) {
      addToast('Payment label is required.', 'warning');
      return;
    }
    const payload: OnboardingFeeSettings = {
      ...settings,
      amountPaise: Math.round(num * 100),
      currency: 'INR',
      label: settings.label.trim(),
      description: settings.description.trim(),
    };
    setSaving(true);
    try {
      const res = await call({ action: 'saveSettings', settings: payload });
      setSettings({
        ...payload,
        coupons: res.settings.coupons || payload.coupons,
        updatedAt: res.settings.updatedAt,
      });
      setAmountInput(String(Number(res.settings.amountPaise ?? payload.amountPaise) / 100));
      addToast('Vendor onboarding payment settings saved.', 'success');
    } catch (err: any) {
      addToast(err?.message || 'Failed to save payment settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openAddCoupon = () => {
    setEditingIndex(-1);
    setCouponDraft({ ...EMPTY_COUPON });
  };

  const openEditCoupon = (idx: number) => {
    if (!settings) return;
    setEditingIndex(idx);
    setCouponDraft({ ...settings.coupons[idx] });
  };

  const commitCouponDraft = () => {
    if (!settings || !couponDraft) return;
    const code = couponDraft.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (code.length < 2 || code.length > 40) {
      addToast('Coupon code must be 2–40 characters (letters, numbers, - or _).', 'warning');
      return;
    }
    const duplicate = settings.coupons.findIndex((c, i) => c.code.toUpperCase() === code && i !== editingIndex);
    if (duplicate >= 0) {
      addToast(`Coupon "${code}" already exists.`, 'warning');
      return;
    }
    const val = Number(couponDraft.discountValue);
    if (couponDraft.discountType === 'percent' && (!Number.isFinite(val) || val <= 0 || val > 100)) {
      addToast('Percentage discount must be between 1 and 100.', 'warning');
      return;
    }
    if (couponDraft.discountType === 'fixed' && (!Number.isFinite(val) || val <= 0 || val > 500000)) {
      addToast('Fixed discount must be between ₹1 and ₹5,00,000.', 'warning');
      return;
    }
    if (couponDraft.validFrom && couponDraft.validUntil && couponDraft.validUntil < couponDraft.validFrom) {
      addToast('End date cannot be before start date.', 'warning');
      return;
    }
    const cleaned: OnboardingFeeCoupon = {
      ...couponDraft,
      code,
      discountValue: val,
      active: !couponDraft.expired && couponDraft.active,
    };
    const next = [...settings.coupons];
    if (editingIndex === -1 || editingIndex === null) {
      next.push(cleaned);
    } else {
      next[editingIndex] = cleaned;
    }
    setSettings({ ...settings, coupons: next });
    setCouponDraft(null);
    setEditingIndex(null);
    addToast(`Coupon "${code}" staged. Click "Save Settings" to publish.`, 'info');
  };

  const toggleCouponActive = (idx: number) => {
    if (!settings) return;
    const next = settings.coupons.map((c, i) => (i === idx ? { ...c, active: !c.active, expired: false } : c));
    setSettings({ ...settings, coupons: next });
  };

  const expireCoupon = (idx: number) => {
    if (!settings) return;
    const next = settings.coupons.map((c, i) => (i === idx ? { ...c, active: false, expired: true } : c));
    setSettings({ ...settings, coupons: next });
  };

  const removeCoupon = (idx: number) => {
    if (!settings) return;
    const c = settings.coupons[idx];
    if (!window.confirm(`Remove onboarding coupon "${c.code}"? Save settings to apply.`)) return;
    setSettings({ ...settings, coupons: settings.coupons.filter((_, i) => i !== idx) });
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center gap-2 text-sm text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-700" /> Loading onboarding payment settings…
      </div>
    );
  }

  if (error || !settings) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-6 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-rose-600 mx-auto" />
        <p className="text-sm text-rose-800">{error || 'Unable to load settings.'}</p>
        <button type="button" onClick={() => void load()} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">
          Retry
        </button>
      </div>
    );
  }

  const parsedFeeRupees = Number.isFinite(Number(amountInput)) && Number(amountInput) >= 0 ? Number(amountInput) : settings.amountPaise / 100;
  const preview = computeLocalPreview({ ...settings, amountPaise: Math.round(parsedFeeRupees * 100) }, previewCoupon);

  return (
    <div className="space-y-6" data-testid="vendor-payment-settings">
      {/* Scope Notice */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <div className="text-xs text-emerald-900">
          <p className="font-bold">Vendor Onboarding Only (Admin-Controlled)</p>
          <p className="mt-0.5 text-emerald-800">
            These settings and coupons apply <strong>strictly to vendor onboarding fees</strong>. Customer checkout, ordinary orders, vendor product purchases, and store coupons are unaffected.
          </p>
        </div>
      </div>

      {/* Main Fee Configuration */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <CreditCard className="w-5 h-5 text-emerald-700" />
            <div>
              <h2 className="font-bold text-slate-900 text-base">Onboarding Fee Configuration</h2>
              <p className="text-[11px] text-slate-500">
                {settings.updatedAt ? `Last updated ${new Date(settings.updatedAt).toLocaleString('en-IN')}` : 'Using default settings'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              data-testid="save-payment-settings"
              className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Enable Toggle */}
          <label className="flex items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer md:col-span-2">
            <div>
              <p className="text-sm font-bold text-slate-900">Require vendor onboarding payment</p>
              <p className="text-xs text-slate-600 mt-0.5">
                When switched off, new vendors complete onboarding without going to Cashfree and are recorded as payment not required.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
              data-testid="fee-enabled-toggle"
              className="w-5 h-5 accent-emerald-700 rounded cursor-pointer"
            />
          </label>

          {/* Amount */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Onboarding Fee Amount (INR)</label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500">₹</span>
                <input
                  type="number"
                  min={0}
                  max={500000}
                  step="1"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  data-testid="fee-amount-input"
                  className="w-full pl-7 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900"
                />
              </div>
              {[0, 2500, 5000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountInput(String(preset))}
                  className="px-2.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  ₹{preset.toLocaleString('en-IN')}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Enter ₹0 for free onboarding without gateway checkout.</p>
          </div>

          {/* Currency */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Currency</label>
            <input
              type="text"
              value="INR (Indian Rupee)"
              disabled
              className="w-full px-3 py-2.5 border border-slate-200 bg-slate-100 rounded-xl text-sm text-slate-600"
            />
          </div>

          {/* Label */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Payment Label</label>
            <input
              type="text"
              maxLength={80}
              value={settings.label}
              onChange={(e) => setSettings({ ...settings, label: e.target.value })}
              placeholder="Vendor Onboarding Fee"
              className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Onboarding Payment Description</label>
            <input
              type="text"
              maxLength={400}
              value={settings.description}
              onChange={(e) => setSettings({ ...settings, description: e.target.value })}
              placeholder="One-time payment. After this, your approved products go live on BioCart."
              className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
            />
          </div>
        </div>

        {/* Live Preview */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <Eye className="w-4 h-4 text-emerald-700" /> Payable Amount Preview
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <input
              type="text"
              value={previewCoupon}
              onChange={(e) => setPreviewCoupon(e.target.value.toUpperCase())}
              placeholder="Test onboarding coupon code (optional)"
              className="flex-1 px-3 py-2 border border-slate-300 bg-white rounded-xl text-xs uppercase font-mono"
            />
            <div className="flex items-baseline gap-2 shrink-0">
              {preview.discount > 0 && (
                <s className="text-xs text-slate-400">{money(parsedFeeRupees)}</s>
              )}
              <span className="text-xl font-extrabold text-emerald-800" data-testid="preview-payable-amount">
                {money(preview.payable)}
              </span>
            </div>
          </div>
          {preview.error ? (
            <p className="text-xs text-rose-700 font-semibold">{preview.error}</p>
          ) : (
            <p className="text-xs text-slate-600">{preview.note}</p>
          )}
        </div>
      </div>

      {/* Onboarding-Only Coupons */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Tag className="w-5 h-5 text-emerald-700" />
            <div>
              <h2 className="font-bold text-slate-900 text-base">Vendor Onboarding Coupons</h2>
              <p className="text-[11px] text-slate-500">These codes work only on the Vendor Onboarding Fee screen.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={openAddCoupon}
            data-testid="add-onboarding-coupon"
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Coupon
          </button>
        </div>

        {couponDraft && (
          <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-3">
            <p className="text-xs font-bold text-emerald-900">{editingIndex === -1 ? 'New Onboarding Coupon' : `Edit Coupon: ${couponDraft.code}`}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Coupon Code</label>
                <input
                  value={couponDraft.code}
                  onChange={(e) => setCouponDraft({ ...couponDraft, code: e.target.value.toUpperCase() })}
                  placeholder="RTIH"
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Discount Type</label>
                <select
                  value={couponDraft.discountType}
                  onChange={(e) => setCouponDraft({ ...couponDraft, discountType: e.target.value as 'percent' | 'fixed' })}
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                >
                  <option value="percent">Percentage (%)</option>
                  <option value="fixed">Fixed Amount (₹)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {couponDraft.discountType === 'percent' ? 'Discount (%)' : 'Discount (₹)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={couponDraft.discountType === 'percent' ? 100 : 500000}
                  value={couponDraft.discountValue}
                  onChange={(e) => setCouponDraft({ ...couponDraft, discountValue: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Valid From (optional)</label>
                <input
                  type="date"
                  value={couponDraft.validFrom || ''}
                  onChange={(e) => setCouponDraft({ ...couponDraft, validFrom: e.target.value || null })}
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Valid Until (optional)</label>
                <input
                  type="date"
                  value={couponDraft.validUntil || ''}
                  onChange={(e) => setCouponDraft({ ...couponDraft, validUntil: e.target.value || null })}
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Usage Limit (empty = unlimited)</label>
                <input
                  type="number"
                  min={1}
                  value={couponDraft.usageLimit ?? ''}
                  onChange={(e) => setCouponDraft({ ...couponDraft, usageLimit: e.target.value ? Number(e.target.value) : null })}
                  placeholder="Unlimited"
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Min Fee (₹, optional)</label>
                <input
                  type="number"
                  min={0}
                  value={couponDraft.minFeeAmountPaise ? couponDraft.minFeeAmountPaise / 100 : ''}
                  onChange={(e) => setCouponDraft({ ...couponDraft, minFeeAmountPaise: e.target.value ? Math.round(Number(e.target.value) * 100) : null })}
                  placeholder="0"
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Eligibility / Notes</label>
                <input
                  value={couponDraft.eligibility}
                  onChange={(e) => setCouponDraft({ ...couponDraft, eligibility: e.target.value })}
                  placeholder="e.g. Incubated partner startups"
                  className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setCouponDraft(null); setEditingIndex(null); }} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={commitCouponDraft} className="px-3.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer">
                Apply Coupon to List
              </button>
            </div>
          </div>
        )}

        {settings.coupons.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-6 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            No vendor onboarding coupons configured.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Code</th>
                  <th className="py-2 px-3 font-semibold">Discount</th>
                  <th className="py-2 px-3 font-semibold">Validity</th>
                  <th className="py-2 px-3 font-semibold">Usage</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 pl-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {settings.coupons.map((c, idx) => (
                  <tr key={c.code}>
                    <td className="py-2.5 pr-3">
                      <span className="font-mono font-bold text-slate-900">{c.code}</span>
                      {c.eligibility && <p className="text-[10px] text-slate-500">{c.eligibility}</p>}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-emerald-800">
                      {c.discountType === 'fixed' ? `${money(c.discountValue)} off` : `${c.discountValue}% off`}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {c.validFrom || c.validUntil ? `${c.validFrom || 'Now'} → ${c.validUntil || 'No end'}` : 'Always valid'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {c.usedCount}{c.usageLimit ? ` / ${c.usageLimit}` : ' / ∞'}
                    </td>
                    <td className="py-2.5 px-3">
                      {c.expired ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold text-[10px]">Expired</span>
                      ) : c.active ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">Active</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">Inactive</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button type="button" onClick={() => openEditCoupon(idx)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer" title="Edit">
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => toggleCouponActive(idx)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer" title={c.active ? 'Deactivate' : 'Activate'}>
                          {c.active ? <XCircle className="w-3.5 h-3.5 text-amber-600" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                        </button>
                        {!c.expired && (
                          <button type="button" onClick={() => expireCoupon(idx)} className="px-2 py-1 rounded-lg hover:bg-slate-100 text-[10px] font-bold text-slate-600 cursor-pointer">
                            Expire
                          </button>
                        )}
                        <button type="button" onClick={() => removeCoupon(idx)} className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer" title="Remove">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Onboarding Payments Audit Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="font-bold text-slate-900 text-base">Recent Onboarding Fee Records</h2>
        {payments.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">No onboarding fee payment records yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Payment ID</th>
                  <th className="py-2 px-3 font-semibold">Vendor</th>
                  <th className="py-2 px-3 font-semibold">Amount</th>
                  <th className="py-2 px-3 font-semibold">Coupon</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 pl-3 font-semibold">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">{p.id}</td>
                    <td className="py-2 px-3 text-slate-800">{p.vendorName || p.vendorId}</td>
                    <td className="py-2 px-3 font-semibold text-slate-900">
                      {money(p.amount)}
                      {p.discount > 0 && <span className="text-[10px] text-emerald-700 ml-1">(-{money(p.discount)})</span>}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-600">{p.couponCode || '—'}</td>
                    <td className="py-2 px-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        p.status === 'paid' || p.status === 'waived_by_coupon' || p.status === 'not_required'
                          ? 'bg-emerald-100 text-emerald-800'
                          : p.status === 'needs_review'
                          ? 'bg-amber-100 text-amber-800'
                          : p.lastAttemptStatus === 'failed'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}>
                        {p.lastAttemptStatus === 'failed' && p.status === 'created' ? 'failed' : p.status}
                      </span>
                      {p.lastAttemptMessage && p.status !== 'paid' && (
                        <p className="text-[10px] text-rose-600 mt-0.5">{p.lastAttemptMessage}</p>
                      )}
                    </td>
                    <td className="py-2 pl-3 text-slate-500">
                      {p.paidAt || p.createdAt ? new Date(p.paidAt || p.createdAt!).toLocaleDateString('en-IN') : '—'}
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
