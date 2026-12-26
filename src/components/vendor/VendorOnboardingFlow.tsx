import React, { useEffect, useState } from 'react';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  FileCheck2,
  FileText,
  Landmark,
  Loader2,
  LogOut,
  Phone,
  RefreshCw,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { functions, storage } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../context/AppContext';
import { AuthService, ConfirmationResult } from '../../services/AuthService';
import { isIdentityVerified, resolveVendorLifecycle } from '../../utils/authz';
import { MASTER_CATEGORIES } from '../../data/categoryCatalog';

export const VENDOR_AGREEMENT_VERSION = 'BIOCART-VENDOR-TERMS-2026-v1';

export interface UploadedVendorDoc {
  docType: string;
  label: string;
  storagePath: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt?: string;
  verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED';
  rejectionReason?: string | null;
}

const ALLOWED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB

const BUSINESS_CATEGORIES = [
  ...MASTER_CATEGORIES.filter((c) => !c.parentId).map((c) => c.name),
  'Bio-Fertilizers & Soil Health',
  'Natural Seeds & Nurseries',
  'Horticulture & Grow Equipment',
  'All Organic Agricultural Inputs',
];

interface VendorOnboardingFlowProps {
  existingVendorData?: any | null;
  onCompleted?: () => void;
  embeddedInConsole?: boolean;
}

export const VendorOnboardingFlow: React.FC<VendorOnboardingFlowProps> = ({
  existingVendorData,
  onCompleted,
  embeddedInConsole = false,
}) => {
  const {
    firebaseUser,
    userProfile,
    userRole,
    vendorProfile,
    isAuthenticating,
    authConflict,
    clearAuthConflict,
    setPortalIntent,
    loginWithEmail,
    registerWithEmail,
    loginWithGoogle,
    sendPhoneOtp,
    verifyPhoneOtp,
    sendEmailVerification,
    refreshProfile,
    logout,
  } = useAuth();
  const { setSubView, addToast } = useApp();

  const vendorDoc = existingVendorData || vendorProfile;
  const lifecycle = resolveVendorLifecycle(vendorDoc, userProfile);
  // A signed-in account is enough to apply; admin approval gates selling.
  const identityOk = Boolean(firebaseUser) || isIdentityVerified({
    emailVerified: firebaseUser?.emailVerified,
    phoneNumber: firebaseUser?.phoneNumber,
  });

  // Shopper → seller applicant, automatically, once per visit.
  const upgradeTriedRef = React.useRef(false);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [upgradeTick, setUpgradeTick] = useState(0);
  useEffect(() => {
    if (userRole !== 'customer' || !firebaseUser || upgradeTriedRef.current) return;
    upgradeTriedRef.current = true;
    (async () => {
      try {
        const res = await AuthService.resolveAuthenticatedIdentity('vendor');
        if (res?.status === 'conflict') throw new Error(res.message || 'This account could not be turned into a seller account.');
        await firebaseUser.getIdToken(true).catch(() => undefined);
        await refreshProfile();
      } catch (err: any) {
        setUpgradeError(err?.message || 'Could not start seller registration. Please try again.');
      }
    })();
  }, [userRole, firebaseUser, upgradeTick, refreshProfile]);

  // Embedded Vendor Auth form state when not signed in
  const [authMode, setAuthMode] = useState<'register' | 'login' | 'phone'>('register');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authErr, setAuthErr] = useState('');
  const [phoneStep, setPhoneStep] = useState<'input' | 'verify'>('input');
  const [authPhone, setAuthPhone] = useState('');
  const [authOtp, setAuthOtp] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);

  // Onboarding Business, Bank, Documents & Consents Form State
  const [form, setForm] = useState({
    brandName: '',
    legalBusinessName: '',
    ownerName: '',
    email: '',
    phone: '',
    addressLine1: '',
    district: '',
    city: '',
    state: '',
    pinCode: '',
    businessCategory: BUSINESS_CATEGORIES[0] || 'Organic Fertilizers',
    description: '',
    gstin: '',
    udyam: '',
    beneficiaryName: '',
    bankName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    accountType: 'current',
  });
  const [documents, setDocuments] = useState<UploadedVendorDoc[]>([]);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [accuracyConfirmed, setAccuracyConfirmed] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hydratedUid, setHydratedUid] = useState<string>('');

  // Hydrate form from Firestore draft / prior rejection / authenticated account
  useEffect(() => {
    const uid = firebaseUser?.uid || '';
    if (!uid) return;
    if (hydratedUid === uid && !vendorDoc) return;
    const addr = vendorDoc?.addresses?.pickupAddress || vendorDoc?.addresses?.registeredAddress || {};
    const legal = vendorDoc?.legal || {};
    const bank = vendorDoc?.settlement || {};
    setForm((prev) => ({
      brandName: vendorDoc?.brandName || vendorDoc?.storeName || prev.brandName || '',
      legalBusinessName: vendorDoc?.businessName || prev.legalBusinessName || '',
      ownerName: vendorDoc?.ownerName || userProfile?.name || prev.ownerName || '',
      email: vendorDoc?.email || firebaseUser?.email || prev.email || '',
      phone: vendorDoc?.phone || userProfile?.phone || firebaseUser?.phoneNumber?.replace(/^\+91/, '') || prev.phone || '',
      addressLine1: addr.addressLine1 || addr.line1 || prev.addressLine1 || '',
      district: addr.district || addr.city || prev.district || '',
      city: addr.city || addr.district || prev.city || '',
      state: addr.state || prev.state || '',
      pinCode: addr.pinCode || addr.pincode || prev.pinCode || '',
      businessCategory: vendorDoc?.businessCategory || prev.businessCategory || BUSINESS_CATEGORIES[0],
      description: vendorDoc?.description || prev.description || '',
      gstin: legal.gstin || prev.gstin || '',
      udyam: legal.udyam || prev.udyam || '',
      beneficiaryName: bank.beneficiaryName || vendorDoc?.ownerName || userProfile?.name || prev.beneficiaryName || '',
      bankName: bank.bankName || prev.bankName || '',
      accountNumber: prev.accountNumber || '',
      confirmAccountNumber: prev.confirmAccountNumber || '',
      ifscCode: bank.ifscCode || prev.ifscCode || '',
      accountType: bank.accountType || prev.accountType || 'current',
    }));
    if (Array.isArray(vendorDoc?.documents) && vendorDoc.documents.length > 0) {
      setDocuments(vendorDoc.documents);
    }
    if (vendorDoc?.consents?.termsAccepted) setTermsAccepted(true);
    if (vendorDoc?.consents?.accuracyConfirmed) setAccuracyConfirmed(true);
    setHydratedUid(uid);
  }, [firebaseUser?.uid, firebaseUser?.email, firebaseUser?.phoneNumber, userProfile?.name, userProfile?.phone, vendorDoc, hydratedUid]);

  const handleVendorAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    setAuthBusy(true);
    try {
      setPortalIntent('vendor');
      if (authMode === 'register') {
        await registerWithEmail(authEmail, authPassword, authName, undefined, undefined, 'vendor');
      } else {
        await loginWithEmail(authEmail, authPassword, 'vendor');
      }
    } catch (err: any) {
      setAuthErr(err?.message || 'Could not authenticate.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    setAuthBusy(true);
    try {
      setPortalIntent('vendor');
      const res = await sendPhoneOtp(authPhone, 'vendor-onboarding-recaptcha');
      setConfirmation(res);
      setPhoneStep('verify');
    } catch (err: any) {
      setAuthErr(err?.message || 'Could not dispatch SMS code.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation) {
      setAuthErr('OTP session expired. Request a new code.');
      setPhoneStep('input');
      return;
    }
    setAuthErr('');
    setAuthBusy(true);
    try {
      setPortalIntent('vendor');
      await verifyPhoneOtp(confirmation, authOtp, 'vendor');
    } catch (err: any) {
      setAuthErr(err?.message || 'Invalid verification code.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUploadDocument = async (docType: string, label: string, file?: File | null) => {
    if (!file || !firebaseUser?.uid) return;
    if (!ALLOWED_DOC_TYPES.includes(file.type)) {
      addToast('Please upload a PDF, JPG, PNG, or WebP document.', 'warning');
      return;
    }
    if (file.size <= 0 || file.size > MAX_DOC_BYTES) {
      addToast('Document size must be between 1 KB and 10 MB.', 'warning');
      return;
    }
    setUploadingSlot(docType);
    setUploadPct(0);
    try {
      await firebaseUser.reload().catch(() => undefined);
      await firebaseUser.getIdToken(true).catch(() => undefined);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `kyc/${firebaseUser.uid}/${docType}_${Date.now()}_${safeName}`;
      const storageRef = ref(storage, storagePath);
      const task = uploadBytesResumable(storageRef, file, { contentType: file.type });

      await new Promise<void>((resolve, reject) => {
        task.on(
          'state_changed',
          (snap) => {
            if (snap.totalBytes > 0) {
              setUploadPct(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            }
          },
          (err) => reject(err),
          () => resolve()
        );
      });

      const uploadedRecord: UploadedVendorDoc = {
        docType,
        label,
        storagePath,
        fileName: file.name,
        contentType: file.type,
        sizeBytes: file.size,
        uploadedAt: new Date().toISOString(),
        verificationStatus: 'PENDING',
        rejectionReason: null,
      };
      setDocuments((prev) => [...prev.filter((d) => d.docType !== docType), uploadedRecord]);
      addToast(`${label} uploaded securely.`, 'success');
    } catch (err: any) {
      addToast(err?.message || `Failed to upload ${label}.`, 'error');
    } finally {
      setUploadingSlot(null);
      setUploadPct(0);
    }
  };

  const handleOpenUploadedDoc = async (storagePath: string) => {
    try {
      const url = await getDownloadURL(ref(storage, storagePath));
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      addToast('Unable to open document preview.', 'warning');
    }
  };

  const handleSaveDraft = async () => {
    if (!firebaseUser || !identityOk) {
      addToast('Verify your email or mobile OTP before saving progress.', 'warning');
      return;
    }
    setSavingDraft(true);
    try {
      await httpsCallable(functions, 'saveVendorOnboardingDraft')({
        brandName: form.brandName,
        legalBusinessName: form.legalBusinessName,
        ownerName: form.ownerName,
        email: form.email,
        phone: form.phone,
        addressLine1: form.addressLine1,
        district: form.district || form.city,
        city: form.city || form.district,
        state: form.state,
        pinCode: form.pinCode,
        businessCategory: form.businessCategory,
        description: form.description,
        gstin: form.gstin,
        udyam: form.udyam,
        documents,
      });
      await refreshProfile();
      addToast('Onboarding progress saved safely. You can continue anytime.', 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not save draft progress.', 'error');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmitOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !identityOk) {
      addToast('Verify your email or mobile number before submitting.', 'error');
      return;
    }
    if (!termsAccepted || !accuracyConfirmed) {
      addToast('You must accept both mandatory consent declarations to submit.', 'warning');
      return;
    }
    if (form.accountNumber !== form.confirmAccountNumber) {
      addToast('The two bank account numbers do not match.', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      await firebaseUser.reload().catch(() => undefined);
      await firebaseUser.getIdToken(true).catch(() => undefined);
      await httpsCallable(functions, 'registerVendorStore')({
        brandName: form.brandName,
        legalBusinessName: form.legalBusinessName,
        firmName: form.legalBusinessName,
        ownerName: form.ownerName,
        email: form.email,
        phone: form.phone,
        addressLine1: form.addressLine1,
        district: form.district || form.city,
        city: form.city || form.district,
        state: form.state,
        pinCode: form.pinCode,
        businessCategory: form.businessCategory,
        description: form.description,
        gstin: form.gstin,
        udyam: form.udyam,
        source: 'web',
        documents,
        consents: {
          termsAccepted: true,
          accuracyConfirmed: true,
          agreementVersion: VENDOR_AGREEMENT_VERSION,
        },
        bank: {
          beneficiaryName: form.beneficiaryName,
          bankName: form.bankName,
          accountNumber: form.accountNumber,
          ifscCode: form.ifscCode,
          accountType: form.accountType,
        },
      });
      await firebaseUser.getIdToken(true).catch(() => undefined);
      await refreshProfile();
      addToast('Vendor onboarding submitted! Redirecting to your Pending Approval Dashboard.', 'success');
      if (onCompleted) {
        onCompleted();
      } else {
        setSubView('vendor');
      }
    } catch (err: any) {
      addToast(err?.message || 'Could not submit your vendor onboarding application.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (authConflict) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 space-y-3">
        <div className="flex items-start gap-2.5 text-amber-950">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Account Conflict Detected</p>
            <p className="text-xs mt-1 leading-relaxed">{authConflict.message}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={async () => { clearAuthConflict(); await logout(); }}
          className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" /> Sign Out &amp; Use Correct Account
        </button>
      </div>
    );
  }

  // Step 1: Authenticate as VENDOR
  if (!firebaseUser) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-5" id="vendor-auth-step">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" /> Step 1 of 4 · Vendor Account Authentication
          </span>
          <h3 className="text-xl font-bold text-slate-900 mt-3">Register or Sign In as a Vendor</h3>
          <p className="text-xs text-slate-600 mt-1">
            Authenticating here resolves your account as <strong>VENDOR</strong> so you enter Vendor Onboarding and the Vendor Portal directly without touching Customer accounts.
          </p>
        </div>

        <div className="flex gap-2 bg-slate-100 p-1 rounded-xl text-xs font-bold">
          <button
            type="button"
            onClick={() => { setAuthMode('register'); setAuthErr(''); }}
            className={`flex-1 py-2 rounded-lg cursor-pointer transition-colors ${authMode === 'register' ? 'bg-white text-emerald-900 shadow-xs' : 'text-slate-600'}`}
          >
            New Vendor (Email)
          </button>
          <button
            type="button"
            onClick={() => { setAuthMode('phone'); setPhoneStep('input'); setAuthErr(''); }}
            className={`flex-1 py-2 rounded-lg cursor-pointer transition-colors ${authMode === 'phone' ? 'bg-white text-emerald-900 shadow-xs' : 'text-slate-600'}`}
          >
            Mobile OTP
          </button>
          <button
            type="button"
            onClick={() => { setAuthMode('login'); setAuthErr(''); }}
            className={`flex-1 py-2 rounded-lg cursor-pointer transition-colors ${authMode === 'login' ? 'bg-white text-emerald-900 shadow-xs' : 'text-slate-600'}`}
          >
            Existing Vendor
          </button>
        </div>

        {authErr && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">{authErr}</div>
        )}

        <div id="vendor-onboarding-recaptcha" />

        {authMode === 'phone' ? (
          phoneStep === 'input' ? (
            <form onSubmit={handleSendOtp} className="space-y-3">
              <Field label="Indian Mobile Number *">
                <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden mt-1">
                  <span className="px-3 py-2.5 bg-slate-50 border-r border-slate-300 text-sm font-semibold">+91</span>
                  <input
                    type="tel"
                    required
                    placeholder="9876543210"
                    value={authPhone}
                    onChange={(e) => setAuthPhone(e.target.value.replace(/[^0-9\s-]/g, ''))}
                    className="w-full px-3 py-2.5 text-sm focus:outline-none"
                  />
                </div>
              </Field>
              <button type="submit" disabled={authBusy} className="w-full py-3 rounded-xl bg-[#004643] hover:bg-[#003532] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer">
                <Phone className="w-4 h-4" />
                {authBusy ? 'Sending OTP…' : 'Verify Mobile with OTP'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-3">
              <Field label="Enter 6-Digit SMS OTP *">
                <input
                  type="text"
                  maxLength={6}
                  required
                  value={authOtp}
                  onChange={(e) => setAuthOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••••"
                  className={`${inputClass} text-center font-mono tracking-[0.4em] text-base font-bold`}
                />
              </Field>
              <div className="flex gap-2">
                <button type="submit" disabled={authBusy || authOtp.length !== 6} className="flex-1 py-3 rounded-xl bg-[#004643] text-white text-sm font-bold cursor-pointer">
                  {authBusy ? 'Verifying…' : 'Confirm OTP & Continue'}
                </button>
                <button type="button" onClick={() => { setPhoneStep('input'); setAuthOtp(''); }} className="px-4 py-3 border border-slate-300 rounded-xl text-xs font-semibold cursor-pointer">
                  Change
                </button>
              </div>
            </form>
          )
        ) : (
          <form onSubmit={handleVendorAuthSubmit} className="space-y-3">
            {authMode === 'register' && (
              <Field label="Owner / Contact Person Name *">
                <input required value={authName} onChange={(e) => setAuthName(e.target.value)} placeholder="Full Name" className={inputClass} />
              </Field>
            )}
            <Field label="Business Email Address *">
              <input type="email" required value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="owner@brand.in" className={inputClass} />
            </Field>
            <Field label="Password *">
              <input type="password" required minLength={6} value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} placeholder="Minimum 6 characters" className={inputClass} />
            </Field>
            <button type="submit" disabled={authBusy} className="w-full py-3 rounded-xl bg-[#004643] hover:bg-[#003532] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer">
              {authBusy ? 'Authenticating…' : authMode === 'register' ? 'Create Vendor Account & Continue' : 'Sign In & Continue'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}

        <div className="pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => {
              setPortalIntent('vendor');
              void loginWithGoogle('vendor').catch((err) => setAuthErr(err?.message || 'Google Sign-In failed.'));
            }}
            className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer"
          >
            Continue with Google as Vendor
          </button>
        </div>
      </div>
    );
  }

  // Block Customers or Admins from using Customer/Admin identity as a Vendor
  if (isAuthenticating || (firebaseUser && !userProfile)) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm flex flex-col items-center justify-center min-h-[260px]" id="vendor-identity-resolving">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-700 mb-3" />
        <p className="text-sm font-semibold text-slate-700">Resolving your BioCart Vendor identity…</p>
      </div>
    );
  }

  if (userRole === 'customer') {
    // A shopper can also sell: the same login becomes a seller applicant (store stays hidden until approval).
    return (
      <div className="bg-white rounded-2xl border border-emerald-200 p-7 shadow-sm space-y-4" id="vendor-customer-upgrade">
        <h3 className="text-lg font-bold text-slate-900">Sell on BioCart with this account</h3>
        <p className="text-sm text-slate-600">
          You are signed in as <strong>{firebaseUser.email || firebaseUser.phoneNumber}</strong>. Your shopping account stays as it is; we are adding a seller store to it.
        </p>
        {upgradeError ? (
          <>
            <p className="text-sm text-rose-700">{upgradeError}</p>
            <button
              type="button"
              onClick={() => { upgradeTriedRef.current = false; setUpgradeError(null); setUpgradeTick((t) => t + 1); }}
              className="px-5 py-2.5 rounded-xl bg-[#004643] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              Try again
            </button>
          </>
        ) : (
          <p className="text-sm font-semibold text-emerald-800 inline-flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Setting up your seller form…
          </p>
        )}
      </div>
    );
  }

  if (userRole === 'admin' || userRole === 'super_admin') {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-7 shadow-sm space-y-3">
        <h3 className="text-lg font-bold text-slate-900">Signed in as BioCart Administrator</h3>
        <p className="text-sm text-slate-600">Administrator accounts review vendor applications inside the Admin Console rather than registering third-party stores.</p>
        <button type="button" onClick={() => setSubView('admin')} className="px-5 py-2.5 rounded-xl bg-[#004643] text-white text-xs font-bold cursor-pointer">
          Go to Admin Console
        </button>
      </div>
    );
  }

  // Already approved vendor
  if (lifecycle === 'APPROVED') {
    return (
      <div className="bg-white rounded-2xl border border-emerald-200 p-8 shadow-sm space-y-4">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
          <CheckCircle2 className="w-4 h-4" /> Approved Vendor Partner
        </div>
        <h3 className="text-xl font-bold text-slate-900">{vendorDoc?.brandName || vendorDoc?.storeName || 'Your Vendor Store'} is Live</h3>
        <p className="text-sm text-slate-600">Your onboarding is approved and your full Vendor Console (catalogs, inventory, EKART orders, wallet) is unlocked.</p>
        {!embeddedInConsole && (
          <button
            type="button"
            onClick={() => setSubView('vendor')}
            className="inline-flex items-center gap-2 rounded-xl px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
          >
            Open Vendor Dashboard <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  }

  const msmeDoc = documents.find((d) => d.docType === 'msme_udyam');
  const regDoc = documents.find((d) => d.docType === 'business_registration');

  return (
    <form onSubmit={handleSubmitOnboarding} className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-7" id="vendor-onboarding-form">
      {/* Identity verification banner (when email login not verified yet & no phone auth) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 bg-slate-50 rounded-xl px-4 py-3 border border-slate-200">
        <span>
          Vendor Identity: <strong>{firebaseUser.email || firebaseUser.phoneNumber}</strong>
        </span>
        {identityOk ? (
          <span className="font-bold text-emerald-700 inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> {firebaseUser.phoneNumber && !firebaseUser.emailVerified ? 'Mobile OTP Verified' : 'Identity Verified'}
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void sendEmailVerification()
                  .then(() => addToast('Verification link sent to your inbox.', 'success'))
                  .catch((err) => addToast(err?.message || 'Could not send link.', 'error'))
              }
              className="font-bold text-amber-800 underline cursor-pointer"
            >
              Email unverified — Resend Link
            </button>
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Check Verification
            </button>
          </div>
        )}
      </div>

      {(vendorDoc?.adminFeedback || vendorDoc?.rejectionReason) && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
          <p className="font-bold">Admin Review Feedback:</p>
          <p>{vendorDoc.adminFeedback || vendorDoc.rejectionReason}</p>
        </div>
      )}

      {/* Section 2: Business Basic Information */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-emerald-700">
          <Building2 className="w-4 h-4" /> Step 2 · Business &amp; Contact Information
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Brand / Store Name *">
            <input required maxLength={120} value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })} placeholder="e.g. Green Roots Organics" className={inputClass} />
          </Field>
          <Field label="Legal Business Name *">
            <input required maxLength={120} value={form.legalBusinessName} onChange={(e) => setForm({ ...form, legalBusinessName: e.target.value })} placeholder="Registered Firm / Company Name" className={inputClass} />
          </Field>
          <Field label="Owner / Contact Person Name *">
            <input required maxLength={120} value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Registered Mobile Number *">
            <input required type="tel" inputMode="numeric" maxLength={14} placeholder="10-digit mobile" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Registered Business Email *">
            <input
              type="email"
              required={!firebaseUser.phoneNumber}
              disabled={Boolean(firebaseUser.email)}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="business@brand.in"
              className={`${inputClass} ${firebaseUser.email ? 'bg-slate-50 text-slate-500' : ''}`}
            />
          </Field>
          <Field label="Primary Business Category *">
            <select required value={form.businessCategory} onChange={(e) => setForm({ ...form, businessCategory: e.target.value })} className={inputClass}>
              {BUSINESS_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </Field>
          <Field label="Business Description *" className="sm:col-span-2">
            <textarea
              required
              minLength={15}
              maxLength={1500}
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Describe your organic farming inputs, production facility, or agricultural product range..."
              className={inputClass}
            />
          </Field>
          <Field label="Business &amp; Pickup Street Address *" className="sm:col-span-2">
            <input required maxLength={300} value={form.addressLine1} onChange={(e) => setForm({ ...form, addressLine1: e.target.value })} placeholder="Plot/Building, Street, Area" className={inputClass} />
          </Field>
          <Field label="District *">
            <input required maxLength={80} value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value, city: e.target.value })} className={inputClass} />
          </Field>
          <Field label="State *">
            <input required maxLength={80} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className={inputClass} />
          </Field>
          <Field label="PIN Code *">
            <input required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" value={form.pinCode} onChange={(e) => setForm({ ...form, pinCode: e.target.value.replace(/\D/g, '') })} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="GSTIN (where applicable)">
              <input maxLength={15} placeholder="36ABCDE1234F1Z5" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase().replace(/\s/g, '') })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label={form.gstin ? 'MSME / Udyam (optional)' : 'MSME / Udyam *'}>
              <input required={!form.gstin} maxLength={19} placeholder="UDYAM-TS-02-0012345" value={form.udyam} onChange={(e) => setForm({ ...form, udyam: e.target.value.toUpperCase().replace(/\s/g, '') })} className={`${inputClass} font-mono`} />
            </Field>
          </div>
        </div>
      </section>

      {/* Payout Bank Section */}
      <section className="space-y-4 pt-4 border-t border-slate-100">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-emerald-700">
          <Landmark className="w-4 h-4" /> Payout Bank Account (Stored Privately)
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Account Holder Name *">
            <input required maxLength={120} value={form.beneficiaryName} onChange={(e) => setForm({ ...form, beneficiaryName: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Bank Name *">
            <input required maxLength={120} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Account Number *">
            <input name="accountNumber" required inputMode="numeric" autoComplete="off" maxLength={18} value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value.replace(/\D/g, '') })} className={`${inputClass} font-mono`} />
          </Field>
          <Field label="Confirm Account Number *">
            <input name="confirmAccountNumber" required inputMode="numeric" autoComplete="off" maxLength={18} value={form.confirmAccountNumber} onChange={(e) => setForm({ ...form, confirmAccountNumber: e.target.value.replace(/\D/g, '') })} className={`${inputClass} font-mono`} />
          </Field>
          <Field label="IFSC Code *">
            <input required maxLength={11} placeholder="SBIN0001234" value={form.ifscCode} onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase().replace(/\s/g, '') })} className={`${inputClass} font-mono`} />
          </Field>
          <Field label="Account Type">
            <select value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value })} className={inputClass}>
              <option value="current">Current</option>
              <option value="savings">Savings</option>
            </select>
          </Field>
        </div>
      </section>

      {/* Step 3: Verification Documents Upload */}
      <section className="space-y-4 pt-4 border-t border-slate-100">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-emerald-700">
          <FileText className="w-4 h-4" /> Step 3 · Verification Documents (Private &amp; Encrypted)
        </div>
        <p className="text-xs text-slate-600">
          Upload PDF, JPG, PNG, or WebP files (max 10 MB each). Documents are stored privately under your vendor ID and accessible only to you and authorized BioCart Admins.
        </p>

        <div className="grid sm:grid-cols-2 gap-4">
          <DocumentUploadCard
            title="MSME / Udyam Certificate *"
            description="Required when GSTIN is not applicable, or upload Udyam registration certificate."
            doc={msmeDoc}
            uploading={uploadingSlot === 'msme_udyam'}
            progress={uploadPct}
            disabled={!identityOk}
            onUpload={(file) => void handleUploadDocument('msme_udyam', 'MSME / Udyam Certificate', file)}
            onPreview={() => msmeDoc && void handleOpenUploadedDoc(msmeDoc.storagePath)}
          />
          <DocumentUploadCard
            title="Business Registration / GST / FCO"
            description="GST Certificate, Proprietorship/Partnership Deed, Shop Act, or relevant license."
            doc={regDoc}
            uploading={uploadingSlot === 'business_registration'}
            progress={uploadPct}
            disabled={!identityOk}
            onUpload={(file) => void handleUploadDocument('business_registration', 'Business Registration Document', file)}
            onPreview={() => regDoc && void handleOpenUploadedDoc(regDoc.storagePath)}
          />
        </div>
      </section>

      {/* Step 4: Terms and Dual Mandatory Consent Checkboxes */}
      <section className="space-y-3 pt-4 border-t border-slate-100">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-emerald-700">
          <ShieldCheck className="w-4 h-4" /> Step 4 · Vendor Terms &amp; Accuracy Consent
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5 leading-relaxed">
          <p className="font-bold text-slate-800">Agreement Summary ({VENDOR_AGREEMENT_VERSION})</p>
          <p>• Products uploaded by vendors enter Admin review and cannot go live until approved by BioCart Admin.</p>
          <p>• Pending stores cannot process customer orders, list products, or withdraw settlements until store approval completes.</p>
          <p>• Vendors agree to dispatch packed authentic organic inputs with accurate weight/dimensions and abide by Tuesday payout settlements.</p>
        </div>

        <label className="flex items-start gap-3 text-xs text-slate-800 cursor-pointer pt-1">
          <input
            type="checkbox"
            required
            checked={termsAccepted}
            onChange={(e) => setTermsAccepted(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-emerald-700"
          />
          <span>I have read and agree to the BioCart Vendor Terms and Conditions. *</span>
        </label>

        <label className="flex items-start gap-3 text-xs text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            required
            checked={accuracyConfirmed}
            onChange={(e) => setAccuracyConfirmed(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-emerald-700"
          />
          <span>I confirm that the business and documents submitted are accurate. *</span>
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => void handleSaveDraft()}
          disabled={savingDraft || !identityOk}
          className="px-5 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          {savingDraft ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Save Progress Draft
        </button>
        <button
          type="submit"
          disabled={submitting || !identityOk || !termsAccepted || !accuracyConfirmed}
          className="px-6 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer shadow-sm"
        >
          {submitting ? 'Submitting Application…' : lifecycle === 'REJECTED' || lifecycle === 'REVISION_REQUIRED' ? 'Resubmit Vendor Application' : 'Submit Vendor Application'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
};

const DocumentUploadCard: React.FC<{
  title: string;
  description: string;
  doc?: UploadedVendorDoc;
  uploading: boolean;
  progress: number;
  disabled: boolean;
  onUpload: (file?: File | null) => void;
  onPreview: () => void;
}> = ({ title, description, doc, uploading, progress, disabled, onUpload, onPreview }) => (
  <div className="rounded-xl border border-slate-200 p-4 bg-slate-50/70 space-y-2.5">
    <div className="flex items-start justify-between gap-2">
      <div>
        <p className="text-xs font-bold text-slate-900">{title}</p>
        <p className="text-[11px] text-slate-500 mt-0.5">{description}</p>
      </div>
      {doc && (
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
            doc.verificationStatus === 'VERIFIED'
              ? 'bg-emerald-100 text-emerald-800'
              : doc.verificationStatus === 'REJECTED'
              ? 'bg-rose-100 text-rose-800'
              : 'bg-amber-100 text-amber-800'
          }`}
        >
          {doc.verificationStatus || 'PENDING'}
        </span>
      )}
    </div>

    {doc && (
      <div
        className="text-[11px] bg-white border border-slate-200 rounded-lg px-3 py-2 space-y-1"
        data-testid={`uploaded-doc-${doc.docType}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium text-slate-700 flex items-center gap-1">
            <FileCheck2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            {doc.fileName}
          </span>
          <button type="button" onClick={onPreview} className="text-emerald-700 font-bold hover:underline shrink-0 cursor-pointer">
            View
          </button>
        </div>
        {doc.rejectionReason && (
          <p className="text-rose-700 font-medium">Reason: {doc.rejectionReason}</p>
        )}
      </div>
    )}

    <label className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors ${disabled ? 'opacity-50 cursor-not-allowed bg-slate-100 border-slate-200 text-slate-500' : 'bg-white hover:bg-emerald-50 border-emerald-200 text-emerald-800 cursor-pointer'}`}>
      {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
      <span>{uploading ? `Uploading ${progress}%…` : doc ? 'Replace Document' : 'Upload PDF / Image'}</span>
      <input
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        disabled={disabled || uploading}
        onChange={(e) => onUpload(e.target.files?.[0])}
        className="hidden"
      />
    </label>
  </div>
);

const inputClass =
  'block w-full mt-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30';

function Field({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block text-xs font-semibold text-slate-700 ${className}`}>
      {label}
      {children}
    </label>
  );
}
