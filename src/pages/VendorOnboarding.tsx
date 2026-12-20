import React, { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  ArrowRight,
  BadgeCheck,
  Ban,
  Box,
  Building2,
  CheckCircle2,
  CircleHelp,
  FileText,
  IndianRupee,
  PackageCheck,
  RotateCcw,
  Scale,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { db, functions } from '../config/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../context/AppContext';
import { useVendor } from '../hooks/useVendor';

const benefits = [
  {
    title: 'Pan-India Horticulture Reach',
    text: 'Connect directly with urban gardeners, nurseries, FPOs, and organic growers across India actively searching for verified inputs.',
  },
  {
    title: 'Unified Web & Android Tools',
    text: 'Submit product catalogs, manage inventory, accept orders, and print EKART labels from both the Vendor Web Console and Android APK.',
  },
  {
    title: 'Transparent Weekly Settlements',
    text: 'Automated Tuesday settlement cycles with clear order-level commission, courier, and adjustment visibility in your Vendor Wallet.',
  },
  {
    title: 'Admin-Curated Quality Trust',
    text: 'Every listing is reviewed by BioCart administrators before going live, keeping marketplace standards high and customer confidence strong.',
  },
];

const registrationSteps = [
  'Create or sign in to your BioCart account and verify your email address.',
  'Submit your business profile, contact details, and primary product category through the onboarding form below.',
  'BioCart reviews your application, validates business eligibility (GSTIN/Udyam/PAN/FCO/FSSAI as applicable), and confirms pickup readiness.',
  'Once approved, BioCart activates your vendor profile and commission agreement—use the exact same login on Web and the Android Vendor APK.',
];

const policyCards = [
  {
    id: 'terms',
    icon: FileText,
    title: '4. Vendor Terms and Conditions',
    points: [
      'Vendors must represent a lawful Indian business entity, proprietorship, FPO, or manufacturer.',
      'All onboarding disclosures, pickup addresses, and product claims must remain accurate and current.',
      'Vendor dashboard and Android APK credentials are strictly non-transferable and subject to audit logging.',
    ],
  },
  {
    id: 'rules',
    icon: Scale,
    title: '5. Rules and Regulations',
    points: [
      'Comply with Indian Consumer Protection (E-Commerce) Rules, Legal Metrology packaging norms, FCO, and FSSAI where applicable.',
      'Never attempt to bypass platform review, publish unapproved products, or misrepresent organic certifications.',
      'Maintain service SLAs; repeated unfulfilled orders or policy breaches may result in suspension.',
    ],
  },
  {
    id: 'listing',
    icon: PackageCheck,
    title: '6. Product Listing Guidelines',
    points: [
      'Submit clear, original product images (up to 6 additional views) with accurate net weight, unit, and variant details.',
      'Provide truthful descriptions covering composition, usage instructions, and shelf life.',
      'All submitted products enter PENDING REVIEW and are published solely by authorized BioCart Administrators.',
    ],
  },
  {
    id: 'pricing',
    icon: IndianRupee,
    title: '7. Pricing and Commission Policy',
    points: [
      'Specify Original Price, MRP, and proposed BioCart Selling Price (Selling Price cannot exceed MRP).',
      'Original Price is stored strictly as submitted for review and audit.',
      'Platform commission rates are agreed during onboarding and applied cleanly per vendor order in INR.',
    ],
  },
  {
    id: 'orders',
    icon: Box,
    title: '8. Order Processing Guidelines',
    points: [
      'Monitor real-time order alerts on Web and Android APK and accept or reject orders promptly.',
      'Move orders sequentially through Accepted → Processing → Packed before booking courier pickup.',
      'Ensure stock quantities stay synced to avoid order rejections and customer disappointment.',
    ],
  },
  {
    id: 'shipping',
    icon: Truck,
    title: '9. Packaging and Shipping Guidelines',
    points: [
      'Use leak-proof, moisture-resistant secondary packaging suited for agricultural/liquid/powder goods.',
      'Affix the BioCart 4×6 carrier shipping label and packing slip generated via the EKART integration.',
      'Enter accurate packed parcel weight and dimensions (L×W×H) before booking pickup.',
    ],
  },
  {
    id: 'returns',
    icon: RotateCcw,
    title: '10. Cancellation and Return Policy',
    points: [
      'Customers may cancel eligible orders before packing; vendor rejections trigger automatic refunds to customers.',
      'Returns or damaged-in-transit disputes follow BioCart’s published return policy and courier verification.',
      'Forward courier charges and post-settlement adjustments are transparently tracked in the ledger.',
    ],
  },
  {
    id: 'settlement',
    icon: ShieldCheck,
    title: '11. Vendor Payment and Settlement Policy',
    points: [
      'Delivered orders become eligible for BioCart’s Tuesday settlement cycle (net of commission and courier charges).',
      'Bank account details are verified securely by BioCart Admin—never share passwords or OTPs over email or chat.',
      'Track pending, available, settling, and disbursed UTR payouts live in Wallet & Earnings.',
    ],
  },
];

const faqs = [
  [
    'Who can apply to sell on BioCart?',
    'Indian manufacturers, FPOs, nurseries, agricultural input producers, and verified distributors offering genuine organic, horticultural, or eco-living products with pan-India or regional dispatch capability.',
  ],
  [
    'Can I publish products directly after uploading a catalog?',
    'No. Every submitted product enters PENDING REVIEW. BioCart Administrators verify details, may request revisions or upload edited images, approve the item, and perform the separate Publish action.',
  ],
  [
    'Do I need a separate account for the BioCart Vendor Android APK?',
    'No. Once BioCart activates your vendor account, you sign in to both the Vendor Web Dashboard and the BioCart Vendor Android APK using the exact same verified BioCart credentials.',
  ],
  [
    'How do pricing, commission, and Tuesday settlements work?',
    'You provide Original Price, MRP, and BioCart Selling Price during catalog submission. Your agreed commission percentage is set in your vendor profile, and eligible delivered earnings are batched every Tuesday with UTR tracking.',
  ],
  [
    'What if I have an existing customer account with BioCart?',
    'Sign in with that account and verify your email first. Submit the onboarding form below; once Admin approves and provisions your vendor profile, your verified account gains Vendor Console and APK access.',
  ],
];

export const VendorOnboarding: React.FC = () => {
  const { firebaseUser, userProfile, sendEmailVerification } = useAuth();
  const { setAuthModalOpen, setAuthModalMode, setSubView, addToast } = useApp();
  const { vendorId } = useVendor();
  // Owner rule (20 Dec 2026): firm name, owner name, phone, email (the signed-in account), pickup
  // address + PIN, GSTIN (optional — Udyam when there is no GSTIN) and bank details. No documents.
  const [form, setForm] = useState({
    firmName: '',
    ownerName: userProfile?.name || '',
    phone: '',
    addressLine1: '',
    city: '',
    state: '',
    pinCode: '',
    gstin: '',
    udyam: '',
    beneficiaryName: '',
    bankName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    accountType: 'current',
  });
  const [application, setApplication] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (userProfile?.name && !form.ownerName) {
      setForm((prev) => ({ ...prev, ownerName: userProfile.name }));
    }
  }, [userProfile?.name]);

  useEffect(() => {
    if (!firebaseUser) return;
    return onSnapshot(
      doc(db, 'vendor_applications', firebaseUser.uid),
      (s) => setApplication(s.exists() ? s.data() : null),
      () => setApplication(null)
    );
  }, [firebaseUser]);

  const start = () => {
    if (vendorId && userProfile?.role === 'vendor') {
      setSubView('vendor');
      window.location.hash = 'vendor/dashboard';
      return;
    }
    if (!firebaseUser) {
      setAuthModalMode('register');
      setAuthModalOpen(true);
      return;
    }
    document.getElementById('vendor-application')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser?.emailVerified) {
      addToast('Verify your email address before applying.', 'error');
      return;
    }
    if (form.accountNumber !== form.confirmAccountNumber) {
      addToast('The two account numbers do not match.', 'warning');
      return;
    }
    setBusy(true);
    try {
      // A token from before the email link was tapped still says "not verified": refresh it first.
      await firebaseUser.reload().catch(() => undefined);
      await firebaseUser.getIdToken(true).catch(() => undefined);
      await httpsCallable(functions, 'registerVendorStore')({
        firmName: form.firmName, ownerName: form.ownerName, phone: form.phone,
        addressLine1: form.addressLine1, city: form.city, state: form.state, pinCode: form.pinCode,
        gstin: form.gstin, udyam: form.udyam, source: 'web',
        bank: { beneficiaryName: form.beneficiaryName, bankName: form.bankName, accountNumber: form.accountNumber, ifscCode: form.ifscCode, accountType: form.accountType },
      });
      addToast('Your store is registered! You can add products now; customers see them after BioCart approves your store.', 'success');
      await firebaseUser.getIdToken(true).catch(() => undefined);
      setTimeout(() => window.location.reload(), 1200);
    } catch (err: any) {
      addToast(err?.message || 'Could not submit your application.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex-1 bg-[#f6faf7] text-slate-900">
      {/* 1. Welcome to BioCart Vendor Network */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#063f36] via-[#08735b] to-[#73a85a] text-white">
        <div className="absolute -right-20 -top-24 w-96 h-96 rounded-full bg-white/10 blur-3xl" />
        <div className="relative max-w-7xl mx-auto px-5 sm:px-8 py-20 md:py-24">
          <p className="uppercase tracking-[.22em] text-emerald-100 text-xs font-bold">
            1. Welcome to BioCart Vendor Network · India
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl md:text-5xl font-extrabold leading-tight">
            Grow your agri &amp; organic brand across India with BioCart
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-emerald-50">
            Join a curated marketplace built for responsible gardening, soil nutrition, and sustainable agricultural brands—with structured catalog governance, EKART logistics, and Tuesday settlements.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={start}
              className="inline-flex items-center gap-3 bg-white text-emerald-900 rounded-xl px-6 py-3.5 font-bold shadow-lg hover:bg-emerald-50 cursor-pointer"
            >
              {vendorId && userProfile?.role === 'vendor' ? 'Open Vendor Console' : 'Start Vendor Onboarding'}
              <ArrowRight className="w-5 h-5" />
            </button>
            <a
              href="#vendor-policies"
              className="inline-flex items-center gap-2 rounded-xl border border-white/40 bg-white/10 px-5 py-3.5 text-sm font-semibold text-white hover:bg-white/20"
            >
              Read Marketplace Guidelines
            </a>
          </div>
          <p className="mt-4 text-xs text-emerald-100">
            Authenticated and email-verified BioCart account required before submitting an application or uploading products.
          </p>
        </div>
      </section>

      {/* 2. Benefits of Becoming a Vendor */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">2. Benefits of Becoming a Vendor</p>
          <h2 className="text-3xl font-bold mt-2">Built for serious Indian agri &amp; garden sellers</h2>
          <p className="mt-3 text-slate-600 leading-relaxed">
            BioCart pairs high-intent organic buyers with reliable operational tooling so you can focus on quality production and timely dispatch.
          </p>
        </div>
        <div className="mt-8 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {benefits.map((b) => (
            <article key={b.title} className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
              <BadgeCheck className="w-6 h-6 text-emerald-700" />
              <h3 className="font-bold text-slate-900 mt-4">{b.title}</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">{b.text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* 3. Vendor Registration Process */}
      <section className="bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14 grid lg:grid-cols-2 gap-10 items-start">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">3. Vendor Registration Process</p>
            <h2 className="text-3xl font-bold mt-2">Four transparent steps to go live</h2>
            <ol className="mt-6 space-y-5">
              {registrationSteps.map((step, i) => (
                <li key={step} className="flex gap-4">
                  <span className="w-8 h-8 shrink-0 grid place-items-center rounded-full bg-emerald-100 text-emerald-800 font-bold">
                    {i + 1}
                  </span>
                  <p className="pt-1 text-slate-700 leading-relaxed">{step}</p>
                </li>
              ))}
            </ol>
          </div>
          <div className="rounded-3xl bg-emerald-50 border border-emerald-100 p-7 space-y-4">
            <div className="flex items-center gap-2 text-emerald-900 font-bold text-lg">
              <Building2 className="w-5 h-5 text-emerald-700" />
              <span>Verification &amp; Compliance Checklist</span>
            </div>
            <ul className="space-y-2.5 text-sm text-slate-700">
              <li>• Verified BioCart account email address &amp; active business phone number</li>
              <li>• Legal business details (Proprietorship / Partnership / LLP / Pvt Ltd / FPO)</li>
              <li>• PAN and GSTIN or Udyam registration details (where applicable)</li>
              <li>• Valid Indian pickup warehouse address with 6-digit serviceable PIN code</li>
              <li>• Payout bank account (account number + IFSC). No document uploads needed.</li>
            </ul>
            <p className="text-xs text-slate-500 pt-2 border-t border-emerald-200/70">
              Bank details are stored privately and checked by BioCart before the first payout. BioCart never asks for passwords or OTPs. Commission is confirmed when your store is approved.
            </p>
          </div>
        </div>
      </section>

      {/* 4 - 11. Policies, Rules, Guidelines & Settlements */}
      <section id="vendor-policies" className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="max-w-3xl mb-8">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">Marketplace Governance &amp; Policies</p>
          <h2 className="text-3xl font-bold mt-2">Vendor Standards, Operations &amp; Settlement Framework</h2>
          <p className="mt-3 text-slate-600">
            Review BioCart’s core terms, listing standards, pricing &amp; commission policy, fulfillment SLAs, returns handling, and settlement schedule before applying.
          </p>
        </div>
        <div className="grid md:grid-cols-2 gap-5">
          {policyCards.map(({ id, icon: Icon, title, points }) => (
            <article key={id} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-lg text-slate-900">{title}</h3>
              </div>
              <ul className="mt-4 space-y-2 text-sm text-slate-600 leading-relaxed">
                {points.map((pt) => (
                  <li key={pt} className="flex gap-2">
                    <span className="text-emerald-700 font-bold">•</span>
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* 12. Frequently Asked Questions */}
      <section className="bg-white border-y border-slate-200">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-14">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">12. Frequently Asked Questions</p>
          <h2 className="flex items-center gap-2 text-3xl font-bold mt-2">
            <CircleHelp className="text-emerald-700" />
            Common questions from new partners
          </h2>
          <div className="mt-6 divide-y divide-slate-200">
            {faqs.map(([q, a]) => (
              <details key={q} className="py-4 group">
                <summary className="font-bold cursor-pointer text-slate-900 group-open:text-emerald-800">{q}</summary>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 13. Start Vendor Onboarding CTA & Authenticated Application Workflow */}
      <section id="vendor-application" className="max-w-7xl mx-auto px-5 sm:px-8 py-14 scroll-mt-8">
        <div className="grid lg:grid-cols-[.85fr_1.15fr] gap-10 items-start">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">13. Start Vendor Onboarding</p>
            <h2 className="text-3xl font-bold mt-2">Submit your BioCart Vendor Application</h2>
            <p className="text-slate-600 mt-3 leading-relaxed">
              Only verified accounts may apply or access vendor catalog tools. Once approved by BioCart Admin, you can manage orders and submit products from both the Web Console and the BioCart Vendor Android APK.
            </p>
            {application && (
              <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
                <p className="flex items-center gap-2 font-bold text-emerald-900">
                  <CheckCircle2 className="w-5 h-5" />
                  Application status: {String(application.status).replaceAll('_', ' ')}
                </p>
                {application.adminFeedback && (
                  <p className="text-sm text-slate-700">BioCart feedback: {application.adminFeedback}</p>
                )}
              </div>
            )}
          </div>

          {vendorId && userProfile?.role === 'vendor' ? (
            <div className="bg-white rounded-2xl border border-emerald-200 p-8 shadow-sm space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4" />
                BioCart Seller
              </div>
              <h3 className="text-xl font-bold text-slate-900">Your seller store is registered</h3>
              <p className="text-sm text-slate-600">
                Open your Vendor Console (or the BioCart Vendor app) to add products and stock. If your store is still waiting for approval, customers will see it as soon as BioCart approves it.
              </p>
              <button
                type="button"
                onClick={start}
                className="inline-flex items-center gap-2 rounded-xl px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
              >
                Go to Vendor Dashboard
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : firebaseUser ? (
            <form onSubmit={submit} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm grid sm:grid-cols-2 gap-4">
              <p className="sm:col-span-2 text-xs font-bold uppercase tracking-widest text-emerald-700">Your business</p>
              <Field label="Firm / business name *">
                <input required maxLength={120} value={form.firmName} onChange={(e) => setForm({ ...form, firmName: e.target.value })} className={input} />
              </Field>
              <Field label="Owner name *">
                <input required maxLength={120} value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} className={input} />
              </Field>
              <Field label="Mobile number *">
                <input required type="tel" inputMode="numeric" maxLength={14} placeholder="10-digit mobile" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={input} />
              </Field>
              <Field label="Email">
                <input disabled value={firebaseUser.email || ''} className={`${input} bg-slate-50 text-slate-500`} />
              </Field>
              <Field label="GSTIN (optional)">
                <input maxLength={15} placeholder="36ABCDE1234F1Z5" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase().replace(/\s/g, '') })} className={`${input} font-mono`} />
              </Field>
              <Field label={form.gstin ? 'Udyam number (optional)' : 'Udyam number * (needed without GSTIN)'}>
                <input required={!form.gstin} maxLength={19} placeholder="UDYAM-TS-02-0012345" value={form.udyam} onChange={(e) => setForm({ ...form, udyam: e.target.value.toUpperCase().replace(/\s/g, '') })} className={`${input} font-mono`} />
              </Field>

              <p className="sm:col-span-2 text-xs font-bold uppercase tracking-widest text-emerald-700 pt-2">Pickup address (EKART collects parcels here)</p>
              <Field label="Address line *" className="sm:col-span-2">
                <input required maxLength={300} value={form.addressLine1} onChange={(e) => setForm({ ...form, addressLine1: e.target.value })} className={input} />
              </Field>
              <Field label="City *">
                <input required maxLength={80} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={input} />
              </Field>
              <Field label="State *">
                <input required maxLength={80} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className={input} />
              </Field>
              <Field label="PIN code *">
                <input required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" value={form.pinCode} onChange={(e) => setForm({ ...form, pinCode: e.target.value.replace(/\D/g, '') })} className={input} />
              </Field>
              <div />

              <p className="sm:col-span-2 text-xs font-bold uppercase tracking-widest text-emerald-700 pt-2">Payout bank account</p>
              <Field label="Account holder name *">
                <input required maxLength={120} value={form.beneficiaryName} onChange={(e) => setForm({ ...form, beneficiaryName: e.target.value })} className={input} />
              </Field>
              <Field label="Bank name *">
                <input required maxLength={120} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className={input} />
              </Field>
              <Field label="Account number *">
                <input required inputMode="numeric" autoComplete="off" maxLength={18} value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value.replace(/\D/g, '') })} className={`${input} font-mono`} />
              </Field>
              <Field label="Re-enter account number *">
                <input required inputMode="numeric" autoComplete="off" maxLength={18} value={form.confirmAccountNumber} onChange={(e) => setForm({ ...form, confirmAccountNumber: e.target.value.replace(/\D/g, '') })} className={`${input} font-mono`} />
              </Field>
              <Field label="IFSC code *">
                <input required maxLength={11} placeholder="SBIN0001234" value={form.ifscCode} onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase().replace(/\s/g, '') })} className={`${input} font-mono`} />
              </Field>
              <Field label="Account type">
                <select value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value })} className={input}>
                  <option value="current">Current</option>
                  <option value="savings">Savings</option>
                </select>
              </Field>
              <p className="sm:col-span-2 text-xs text-slate-500">No documents to upload. You can use the seller app and add products right away; customers see your store once BioCart approves it.</p>
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-200">
                <span>Signed in as {firebaseUser.email || firebaseUser.phoneNumber}.</span>
                {firebaseUser.emailVerified ? (
                  <span className="font-bold text-emerald-700">Email verified</span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void sendEmailVerification()
                        .then(() => addToast('Verification email sent. Check your inbox and reload.', 'success'))
                        .catch((err) => addToast(err?.message || 'Could not send verification email.', 'error'))
                    }
                    className="font-bold text-amber-800 underline cursor-pointer"
                  >
                    Email not verified — resend link
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={busy || !firebaseUser.emailVerified}
                className="sm:col-span-2 justify-self-start rounded-xl px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Registering…' : 'Register my store'}
              </button>
            </form>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 flex flex-col items-start justify-center shadow-sm">
              <div className="inline-flex items-center gap-2 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full mb-3">
                <Ban className="w-3.5 h-3.5" />
                Verified BioCart account required
              </div>
              <p className="font-bold text-lg text-slate-900">Sign in or register to start onboarding</p>
              <p className="text-sm text-slate-600 mt-2">
                We use your authenticated BioCart account to keep your vendor application, approvals, catalog submissions, and Android APK access unified.
              </p>
              <button
                type="button"
                onClick={start}
                className="mt-5 rounded-xl px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                Create Account or Sign In
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
};

const input =
  'block w-full mt-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30';

function Field({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block text-sm font-semibold text-slate-700 ${className}`}>
      {label}
      {children}
    </label>
  );
}
