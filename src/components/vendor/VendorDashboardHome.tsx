import React, { useEffect, useState } from 'react';
import {
  Package,
  ShoppingBag,
  Wallet,
  CheckCircle2,
  Clock3,
  FileText,
  Lock,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  LifeBuoy,
} from 'lucide-react';
import { collection, query, where, doc, collectionGroup, onSnapshot } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useVendor } from '../../hooks/useVendor';
import { useApp } from '../../context/AppContext';
import { VENDOR_LIFECYCLE_LABELS } from '../../utils/authz';
import { VendorSection } from './VendorLayout';
import { useVendorSubmissions } from '../../hooks/useVendorSubmissions';
import { SUBMISSION_LABEL } from '../../utils/submissionDetails';
import { UnfinishedProducts } from './UnfinishedProducts';
import { SetupTarget, StoreSetupSteps } from './StoreSetupSteps';

export const VendorDashboardHome: React.FC<{ onNavigateSection?: (sec: VendorSection) => void; onCompleteProducts?: (ids: string[]) => void; onOpenSetupStep?: (target: SetupTarget) => void }> = ({ onNavigateSection, onCompleteProducts, onOpenSetupStep }) => {
  const { vendorId, vendorData, lifecycleStatus, canSell } = useVendor();
  const { setTab, setSubView } = useApp();

  const [productCount, setProductCount] = useState<number | null>(null);
  const { submissions } = useVendorSubmissions(canSell ? vendorId : null);
  const notInShop = (submissions || []).filter((s) => s.status in SUBMISSION_LABEL).length;
  const [orderCount, setOrderCount] = useState(0);
  const [walletBalance, setWalletBalance] = useState(0);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const displayBusinessName = vendorData?.brandName || vendorData?.storeName || vendorData?.businessName || 'BioCart Vendor Store';
  const displayOwnerName = vendorData?.ownerName || '';

  useEffect(() => {
    if (!vendorId) return;
    setDashboardError(null);

    if (!canSell) {
      setProductCount(0);
      setOrderCount(0);
      setWalletBalance(0);
      return;
    }

    const qProd = query(collection(db, 'products'), where('vendorId', '==', vendorId));
    const unsubProd = onSnapshot(qProd, (snap) => setProductCount(snap.size), (err) => {
      console.warn('Vendor products snapshot error:', err);
      setDashboardError(err.message);
    });

    const qOrder = query(collectionGroup(db, 'vendor_orders'), where('vendorId', '==', vendorId));
    const unsubOrder = onSnapshot(qOrder, (snap) => setOrderCount(snap.size), (err) => {
      console.warn('Vendor orders snapshot error:', err);
      setDashboardError(err.message);
    });

    const walletRef = doc(db, 'vendor_wallets', vendorId);
    const unsubWallet = onSnapshot(walletRef, (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        const availablePaise = Number(d.availableBalance ?? d.available ?? 0);
        setWalletBalance(availablePaise / 100);
      }
    }, (err) => {
      console.warn('Vendor wallet snapshot error:', err);
      setDashboardError(err.message);
    });

    return () => {
      unsubProd();
      unsubOrder();
      unsubWallet();
    };
  }, [vendorId, canSell]);

  if (!canSell) {
    const statusInfo = VENDOR_LIFECYCLE_LABELS[lifecycleStatus];
    const docs: any[] = Array.isArray(vendorData?.documents) ? vendorData.documents : [];
    const hasBusinessInfo = Boolean(vendorData?.storeName && vendorData?.addresses?.pickupAddress?.pinCode);
    const hasDocs = docs.length > 0;
    const hasConsents = Boolean(vendorData?.consents?.termsAccepted && vendorData?.consents?.accuracyConfirmed);

    return (
      <div className="space-y-6" data-testid="pending-vendor-dashboard">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">{displayBusinessName}</h2>
            <p className="text-sm text-slate-500 mt-1">
              Vendor Onboarding &amp; Approval Dashboard {displayOwnerName ? `• ${displayOwnerName}` : ''}
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${
              lifecycleStatus === 'REJECTED' || lifecycleStatus === 'SUSPENDED'
                ? 'bg-rose-100 text-rose-800 border border-rose-200'
                : 'bg-amber-100 text-amber-900 border border-amber-200'
            }`}
          >
            {statusInfo.label}
          </span>
        </div>

        {(vendorData?.adminFeedback || vendorData?.rejectionReason || vendorData?.suspensionReason) && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <p className="font-bold">BioCart Administrator Feedback</p>
              <p>{vendorData.adminFeedback || vendorData.rejectionReason || vendorData.suspensionReason}</p>
            </div>
          </div>
        )}

        {/* Meaningful Zero States — never fire unauthorized queries */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-500">Wallet Balance</p>
                <h3 className="text-3xl font-bold text-slate-900 mt-1">₹0.00</h3>
                <p className="text-[11px] text-slate-400 mt-1">Payouts unlock after approval</p>
              </div>
              <Wallet className="w-7 h-7 text-slate-400" />
            </div>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-500">Orders</p>
                <h3 className="text-3xl font-bold text-slate-900 mt-1">0</h3>
                <p className="text-[11px] text-slate-400 mt-1">Orders begin once store is live</p>
              </div>
              <ShoppingBag className="w-7 h-7 text-slate-400" />
            </div>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs font-semibold text-slate-500">Published Products</p>
                <h3 className="text-3xl font-bold text-slate-900 mt-1">0</h3>
                <p className="text-[11px] text-slate-400 mt-1">Catalog creation unlocks at approval</p>
              </div>
              <Package className="w-7 h-7 text-slate-400" />
            </div>
          </div>
        </div>

        {/* Onboarding Progress & Verification Checklist */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900 flex items-center gap-2">
                <Clock3 className="w-5 h-5 text-emerald-700" /> Onboarding Progress
              </h3>
              {lifecycleStatus !== 'SUSPENDED' && onNavigateSection && (
                <button
                  type="button"
                  onClick={() => onNavigateSection('onboarding')}
                  className="text-xs font-bold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Open Form <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <ul className="space-y-3 text-xs">
              <ProgressRow done title="Vendor Identity Authenticated" subtitle={vendorData?.email || vendorData?.phone || 'Verified session'} />
              <ProgressRow done={hasBusinessInfo} title="Business &amp; Payout Bank Details" subtitle={hasBusinessInfo ? `${vendorData?.storeName || ''} (${vendorData?.addresses?.pickupAddress?.pinCode || ''})` : 'Incomplete — enter firm, pickup address & bank details'} />
              <ProgressRow done={hasDocs} title="MSME / Business Verification Documents" subtitle={hasDocs ? `${docs.length} document(s) uploaded` : 'Upload MSME/Udyam or business proof'} />
              <ProgressRow
                done={hasConsents}
                title="Vendor Terms &amp; Accuracy Consent"
                subtitle={hasConsents ? `Accepted (${vendorData.consents.agreementVersion || 'v1'}) on ${new Date(vendorData.consents.acceptedAt).toLocaleDateString('en-IN')}` : 'Pending consent submission'}
              />
              <ProgressRow done={false} title="BioCart Admin Final Approval" subtitle={statusInfo.description} />
            </ul>
          </div>

          {/* Document Verification & Restricted Capabilities */}
          <div className="space-y-5">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="font-bold text-base text-slate-900 flex items-center gap-2">
                <FileText className="w-5 h-5 text-emerald-700" /> Uploaded Document Verification Status
              </h3>
              {docs.length === 0 ? (
                <p className="text-xs text-slate-500">No verification documents uploaded yet. Upload them in Onboarding &amp; Docs.</p>
              ) : (
                <div className="space-y-2">
                  {docs.map((d, idx) => (
                    <div key={d.storagePath || idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{d.label || d.docType}</p>
                        <p className="text-[11px] text-slate-500 truncate">{d.fileName}</p>
                        {d.rejectionReason && <p className="text-[11px] text-rose-700 font-medium mt-0.5">Fix: {d.rejectionReason}</p>}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                          d.verificationStatus === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : d.verificationStatus === 'REJECTED'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {d.verificationStatus || 'PENDING'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-slate-900 text-white p-5 rounded-2xl space-y-3">
              <h4 className="font-bold text-sm flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-300" /> Locked Until Approval
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                Product creation, live listing edits, inventory controls, customer order processing, EKART shipments, coupons, and withdrawals automatically unlock once BioCart Admin approves your account.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {onNavigateSection && (
                  <button
                    type="button"
                    onClick={() => onNavigateSection('notifications')}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Check Notifications
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSubView(null);
                    setTab('contact-us');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LifeBuoy className="w-3.5 h-3.5" /> Contact BioCart Support
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">{displayBusinessName}</h2>
        <p className="text-sm text-slate-500 mt-1">
          Your store at a glance {displayOwnerName ? `• Managed by ${displayOwnerName}` : ''}
        </p>
      </div>

      {vendorData?.onboardingFee?.status === 'due' && onNavigateSection && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex flex-wrap items-center justify-between gap-3" data-testid="onboarding-fee-banner">
          <p className="text-sm text-amber-950">
            <strong>One step left to go live:</strong> add your logo and products, then pay the one-time onboarding fee.
          </p>
          <button type="button" onClick={() => onNavigateSection('onboarding-fee')} className="px-4 py-2 rounded-xl bg-[#004643] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            See what is left <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {dashboardError && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-800 rounded-2xl flex items-start gap-3">
          <div className="text-xs space-y-1">
            <p className="font-bold">Error loading live vendor metrics</p>
            <p className="text-red-700">{dashboardError}</p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <div className="flex justify-between items-start">
            <div><p className="text-slate-500">Wallet Balance</p><h3 className="text-3xl font-bold text-slate-900">₹{walletBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</h3></div>
            <Wallet className="w-8 h-8 text-emerald-500" />
          </div>
        </div>
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <div className="flex justify-between items-start">
            <div><p className="text-slate-500">Orders</p><h3 className="text-3xl font-bold text-slate-900">{orderCount}</h3></div>
            <ShoppingBag className="w-8 h-8 text-blue-500" />
          </div>
        </div>
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <div className="flex justify-between items-start">
            <div><p className="text-slate-500">My Products</p><h3 className="text-3xl font-bold text-slate-900">{productCount ?? 0}</h3><p className="text-sm">in the shop{notInShop > 0 ? `, ${notInShop} not in the shop yet` : ''}</p></div>
            <Package className="w-8 h-8 text-indigo-500" />
          </div>
        </div>
      </div>
      <UnfinishedProducts submissions={submissions || []} onComplete={(ids) => onCompleteProducts?.(ids)} />
      {productCount !== null && onOpenSetupStep && <StoreSetupSteps vendor={vendorData} liveProducts={productCount} onOpen={onOpenSetupStep} />}
      <div className="bg-emerald-50 text-emerald-800 p-4 rounded-xl flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
        <span>Your store is approved. New orders will show here and in My Orders.</span>
      </div>
    </div>
  );
};

const ProgressRow: React.FC<{ done: boolean; title: string; subtitle: string }> = ({ done, title, subtitle }) => (
  <li className="flex items-start gap-3">
    {done ? (
      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
    ) : (
      <Clock3 className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
    )}
    <div className="min-w-0">
      <p className={`font-semibold ${done ? 'text-slate-900' : 'text-slate-700'}`}>{title}</p>
      <p className="text-[11px] text-slate-500">{subtitle}</p>
    </div>
  </li>
);
