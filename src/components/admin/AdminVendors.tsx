import React, { useState, useEffect } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../../config/firebase';
import { AdminService } from '../../services/AdminService';
import { VendorItem } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../context/AppContext';
import { useStaffAccess } from '../../contexts/StaffAccessContext';
import {
  Store,
  Plus,
  CheckCircle2,
  XCircle,
  AlertOctagon,
  Edit3,
  X,
  Percent,
  Sparkles,
  KeyRound,
  Copy,
  PackagePlus,
  Eye,
  LayoutDashboard,
  Trash2
} from 'lucide-react';

import { VendorOnboardingModal } from './VendorOnboardingModal';
import { VendorProductsModal } from './VendorProductsModal';
import { VendorDetailsDrawer } from './VendorDetailsDrawer';
import { VendorIndividualDashboardModal } from './VendorIndividualDashboardModal';
import { VendorReviewModal } from './VendorReviewModal';
import { VendorPaymentSettings } from './VendorPaymentSettings';
import { resolveVendorLifecycle, VendorLifecycleStatus } from '../../utils/authz';
import { VendorPasswordModal } from './VendorPasswordModal';
import { DEFAULT_COMMISSION_BPS } from '../../config/businessConfig';
import { BioCartLoading } from '../ui/BioCartLoading';

const functions = getFunctions(app, 'asia-southeast1');
const createVendorAccountCF = httpsCallable(functions, 'createVendorAccount');
const updateVendorEmailCF = httpsCallable(functions, 'updateVendorEmail');
const reconcileVendorAccountCF = httpsCallable(functions, 'reconcileVendorAccount');
const updateVendorCommercialsCF = httpsCallable(functions, 'updateVendorCommercials');
const registerEkartPickupCF = httpsCallable(functions, 'registerEkartPickupAddress');

/** An approved store (selling or paused). Applicants and removed sellers have no store tools yet. */
const isStore = (v: VendorItem) => ['active', 'approved', 'suspended'].includes(String(v.status));

export const AdminVendors: React.FC<{ onOpenSubmission: (id: string) => void }> = ({ onOpenSubmission }) => {
  const { userProfile } = useAuth();
  const { addToast } = useApp();
  const { isStaff, can } = useStaffAccess();

  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [editingVendor, setEditingVendor] = useState<Partial<VendorItem> | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [newVendorCreds, setNewVendorCreds] = useState<{ email: string; tempPassword: string } | null>(null);

  // Modal & Drawer State
  const [assignmentVendor, setAssignmentVendor] = useState<VendorItem | null>(null);
  const [detailVendor, setDetailVendor] = useState<VendorItem | null>(null);
  const [dashboardVendor, setDashboardVendor] = useState<VendorItem | null>(null);
  const [reviewVendor, setReviewVendor] = useState<any | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'DELETED' | 'PAYMENT_SETTINGS' | VendorLifecycleStatus>('all');

  useEffect(() => {
    return AdminService.subscribeToVendors((list) => setVendors(list));
  }, []);

  const actor = {
    id: userProfile?.uid || 'admin',
    email: userProfile?.email || 'admin@biocart.com'
  };

  const handleOpenCreateModal = () => {
    setEditingVendor({
      storeName: '',
      ownerName: '',
      email: '',
      phone: '',
      logo: '',
      status: 'active',
      commission: { baseRateBps: DEFAULT_COMMISSION_BPS }
    });
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (vendor: VendorItem) => {
    setEditingVendor({ ...vendor });
    setIsModalOpen(true);
  };

  const handleSaveVendorModal = async (vendorData: Partial<VendorItem>) => {
    if (!vendorData || !vendorData.storeName) return;
    setIsSaving(true);
    try {
      if (!editingVendor?.id) {
        // NEW vendor: create a real, login-linked account via Cloud Function
        if (!vendorData.email) {
          addToast('Email is required to create a vendor login', 'warning');
          setIsSaving(false);
          return;
        }
        const result: any = await createVendorAccountCF({
          businessName: vendorData.storeName,
          ownerName: vendorData.ownerName || '',
          email: vendorData.email,
          phone: vendorData.phone || '',
          commissionRate: (vendorData.commission?.baseRateBps ?? DEFAULT_COMMISSION_BPS) / 100,
          description: vendorData.description || '',
          website: vendorData.website || '',
          legal: vendorData.legal || {},
          addresses: vendorData.addresses || {},
          settlement: vendorData.settlement || {}
        });
        setNewVendorCreds({ email: result.data.email, tempPassword: result.data.tempPassword });
        addToast(`Vendor "${vendorData.storeName}" created with login credentials`, 'success');
      } else {
        // EDIT existing vendor: contact/commission/address/legal fields
        const oldEmail = (editingVendor.email || '').trim().toLowerCase();
        const newEmail = (vendorData.email || '').trim().toLowerCase();

        // If email was modified, call the secure updateVendorEmail backend callable
        if (newEmail && newEmail !== oldEmail) {
          await updateVendorEmailCF({
            vendorId: editingVendor.id,
            newEmail
          });
        }

        // If commercials (commission or settlement) were updated, call backend callable for ledger authority
        const newBps = vendorData.commission?.baseRateBps;
        const oldBps = editingVendor.commission?.baseRateBps;
        // Bank details always go through the server (stored privately, masked on the vendor record).
        // Send only the fields the admin actually changed; a blank account-number box keeps the saved one.
        const oldS: any = editingVendor.settlement || {};
        const newS: any = vendorData.settlement || {};
        const bankChanges: Record<string, string> = {};
        for (const k of ['beneficiaryName', 'bankName', 'ifscCode', 'accountType']) {
          const v = String(newS[k] ?? '').trim();
          if (v && v !== String(oldS[k] ?? '').trim()) bankChanges[k] = v;
        }
        if (String(newS.accountNumber || '').trim()) bankChanges.accountNumber = String(newS.accountNumber).trim();
        const verifyBank = Boolean((vendorData as any).verifyBank);
        const bpsChanged = newBps !== undefined && newBps !== oldBps;
        // Only the owner may change commission and bank details; the server refuses staff.
        if (!isStaff && (bpsChanged || Object.keys(bankChanges).length > 0 || verifyBank)) {
          await updateVendorCommercialsCF({
            vendorId: editingVendor.id,
            ...(bpsChanged ? { baseRateBps: newBps } : {}),
            ...(Object.keys(bankChanges).length > 0 ? { settlement: bankChanges } : {}),
            ...(verifyBank ? { verifyBank: true } : {})
          });
        }

        const { settlement: _ignoredSettlement, verifyBank: _ignoredVerify, ...vendorFields } = { ...editingVendor, ...vendorData } as any;
        await AdminService.saveVendor({ ...vendorFields, email: newEmail }, actor, isStaff);
        addToast(`Vendor "${vendorData.storeName}" updated successfully`, 'success');
      }
      setIsModalOpen(false);
      setEditingVendor(null);
    } catch (err: any) {
      addToast(err?.message || 'Failed to save vendor', 'warning');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRegisterEkart = async (v: any) => {
    try {
      const res: any = await registerEkartPickupCF({ vendorId: v.id });
      addToast(`EKART pickup registered as "${res.data?.alias}"`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'EKART registration failed — check the vendor pickup address (line 1, PIN code, phone).', 'error');
    }
  };

  const handleSetCommission = async (v: any) => {
    const cur = v.commission?.baseRateBps !== undefined ? v.commission.baseRateBps / 100 : v.commissionRate;
    const input = window.prompt(`Commission % for ${v.storeName || v.businessName} (agreed with the vendor):`, cur !== undefined ? String(cur) : '');
    if (input === null) return;
    const pct = Number(input);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) { addToast('Enter a number between 0 and 100.', 'warning'); return; }
    try {
      await updateVendorCommercialsCF({ vendorId: v.id, commissionRate: pct });
      addToast(`Commission set to ${pct}%. Applies to new orders only.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not update commission', 'error');
    }
  };

  // Owner rule (20 Dec 2026): approving a self-registered seller sets the commission (prefilled 20%)
  // and activates the store at once. Their products still need product approval one by one.
  const handleApproveStore = async (v: any) => {
    // Staff can approve, but the server keeps the owner's commission for the store.
    const input = isStaff
      ? (window.confirm(`Approve "${v.storeName}"?`) ? '20' : null)
      : window.prompt(`Approve "${v.storeName}". Commission % for this seller:`, '20');
    if (input === null) return;
    const pct = Number(input);
    if (!Number.isFinite(pct) || pct < 0 || pct > 60) { addToast('Enter a commission between 0 and 60.', 'warning'); return; }
    try {
      const { httpsCallable } = await import('firebase/functions');
      const { functions } = await import('../../config/firebase');
      await httpsCallable(functions, 'approveVendorStore')({ vendorId: v.id, action: 'approve', commissionRate: pct });
      addToast(`"${v.storeName}" is approved${isStaff ? '' : ` at ${pct}% commission`}. Review their products under Products / Catalog.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not approve the store.', 'error');
    }
  };

  const handleRejectStore = async (v: any) => {
    const reason = window.prompt(`What should "${v.storeName}" fix before approval? (the seller sees this)`);
    if (reason === null) return;
    if (!reason.trim()) { addToast('Please give the seller a reason.', 'warning'); return; }
    try {
      const { httpsCallable } = await import('firebase/functions');
      const { functions } = await import('../../config/firebase');
      await httpsCallable(functions, 'approveVendorStore')({ vendorId: v.id, action: 'reject', reason: reason.trim() });
      addToast('Seller informed. They can fix the details and submit again.', 'info');
    } catch (err: any) {
      addToast(err?.message || 'Could not save the decision.', 'error');
    }
  };

  const handleDeleteVendor = async (v: any) => {
    const reason = window.prompt(
      `Delete seller "${v.storeName || v.email}"?\n\nTheir products are hidden from customers and their login becomes a normal shopper account (they can apply again later). Order and payment records are kept.\n\nType a short reason to confirm:`
    );
    if (reason === null) return;
    if (!reason.trim()) { addToast('Please type a reason to delete.', 'warning'); return; }
    try {
      const { httpsCallable } = await import('firebase/functions');
      const { functions } = await import('../../config/firebase');
      const res: any = await httpsCallable(functions, 'adminDeleteVendor')({ vendorId: v.id, reason: reason.trim() });
      addToast(`Seller deleted. ${res?.data?.productsHidden ?? 0} product(s) hidden.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not delete this seller.', 'error');
    }
  };

  const handleStatusChange = async (id: string, status: VendorItem['status']) => {
    try {
      await AdminService.updateVendorStatus(id, status, actor);
      addToast(`Vendor status updated to ${status}`, 'success');
    } catch (err) {
      addToast('Failed to update vendor status', 'warning');
    }
  };

  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  const [passwordVendor, setPasswordVendor] = useState<VendorItem | null>(null);

  const handleReconcileVendor = async (v: VendorItem, resetPassword = false, chosenPassword = '') => {
    if (!v.email) {
      addToast('Cannot reconcile vendor: Missing email address. Edit vendor to add an email first.', 'warning');
      return;
    }
    setReconcilingId(v.id);
    try {
      const res: any = await reconcileVendorAccountCF({
        vendorId: v.id,
        targetEmail: v.email,
        createAuthIfMissing: true,
        ...(resetPassword ? { resetPassword: true } : {}),
        ...(chosenPassword ? { newPassword: chosenPassword } : {})
      });
      setPasswordVendor(null);
      if (res?.data?.tempPassword) {
        setNewVendorCreds({
          email: res.data.email,
          tempPassword: res.data.tempPassword
        });
        addToast(resetPassword
          ? `New temporary password ready. Vendor can also sign in with mobile OTP${res.data.phoneLinked ? ' (mobile linked)' : ''}.`
          : `Vendor login created & linked! Auth account provisioned with temporary password.`, 'success');
      } else if (resetPassword) {
        addToast(`New password saved for ${v.email}. Share it with the vendor; they can change it in Settings.`, 'success');
      } else {
        addToast(`Vendor "${v.storeName}" successfully linked to existing account ${v.email}`, 'success');
      }
    } catch (err: any) {
      addToast(err?.message || 'Failed to reconcile vendor account', 'warning');
    } finally {
      setReconcilingId(null);
    }
  };

  const copyCreds = () => {
    if (!newVendorCreds) return;
    navigator.clipboard.writeText(`Email: ${newVendorCreds.email}\nTemp Password: ${newVendorCreds.tempPassword}`);
    addToast('Credentials copied to clipboard', 'success');
  };

  const filteredVendors = React.useMemo(() => {
    const sorted = [...vendors].sort((a, b) => {
      const priority = (v: any) => {
        const lc = resolveVendorLifecycle(v);
        if (lc === 'PENDING_REVIEW') return 0;
        if (lc === 'REVISION_REQUIRED') return 1;
        if (lc === 'ONBOARDING_INCOMPLETE' || lc === 'REGISTERED') return 2;
        if (lc === 'APPROVED') return 3;
        return 4;
      };
      return priority(a) - priority(b);
    });
    const isDeleted = (v: any) => String(v.status) === 'deleted';
    if (statusFilter === 'DELETED') return sorted.filter(isDeleted);
    if (statusFilter === 'all') return sorted.filter((v) => !isDeleted(v));
    return sorted.filter((v) => !isDeleted(v) && resolveVendorLifecycle(v) === statusFilter);
  }, [vendors, statusFilter]);

  const pendingCount = React.useMemo(
    () => vendors.filter((v) => String(v.status) !== 'deleted' && resolveVendorLifecycle(v) === 'PENDING_REVIEW').length,
    [vendors]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Store className="w-5 h-5 text-amber-600" />
            Vendor Marketplace &amp; Approval Management
            {pendingCount > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                {pendingCount} awaiting review
              </span>
            )}
          </h1>
          <p className="text-xs text-[#777777]">Review pending onboarding applications &amp; MSME documents, approve vendor accounts, manage commissions, and see each seller's products.</p>
        </div>

        <button
          data-need="edit" onClick={handleOpenCreateModal}
          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-xl shadow-lg flex items-center gap-2 transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Vendor Partner
        </button>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All Vendors'],
          ['PENDING_REVIEW', 'Pending Approval'],
          ['REVISION_REQUIRED', 'Revision Requested'],
          ['ONBOARDING_INCOMPLETE', 'Incomplete'],
          ['APPROVED', 'Approved'],
          ['REJECTED', 'Rejected'],
          ['SUSPENDED', 'Suspended'],
          ['DELETED', 'Deleted'],
          ...(!isStaff ? [['PAYMENT_SETTINGS', 'Payment Settings'] as const] : []),
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            data-testid={`vendor-tab-${key}`}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              statusFilter === key
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {statusFilter === 'PAYMENT_SETTINGS' && !isStaff ? (
        <VendorPaymentSettings />
      ) : (
      <>

      {/* New vendor credentials banner — shown once, right after creation */}
      {newVendorCreds && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <KeyRound className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
          <div className="flex-grow text-xs">
            <p className="font-bold text-amber-800 mb-1">Save these vendor login credentials now — the temp password won't be shown again.</p>
            <p className="text-amber-700">Email: <span className="font-mono">{newVendorCreds.email}</span></p>
            <p className="text-amber-700">Temp Password: <span className="font-mono">{newVendorCreds.tempPassword}</span></p>
          </div>
          <button onClick={copyCreds} className="p-2 text-amber-600 hover:bg-amber-100 rounded-lg" title="Copy">
            <Copy className="w-4 h-4" />
          </button>
          <button onClick={() => setNewVendorCreds(null)} className="p-2 text-amber-600 hover:bg-amber-100 rounded-lg" title="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredVendors.map((v) => (
          <div key={v.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 hover:border-slate-300 transition-all">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                {v.logo ? (
                  <img src={v.logo} alt={v.storeName} className="w-12 h-12 rounded-xl object-cover bg-slate-800 border border-slate-200" />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-center justify-center font-bold text-sm">
                    {(v.storeName || v.ownerName || v.email || '?').slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">{v.storeName || <span className="italic text-slate-500">Store name not filled yet</span>}</h3>
                  <p className="text-[11px] text-[#777777]">Owner: {v.ownerName || '—'}</p>
                </div>
              </div>

              <div className="flex flex-col items-end gap-1.5">
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                  v.status === 'active' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
                  v.status === 'pending' ? 'bg-amber-100 text-amber-900 border border-amber-300' :
                  'bg-rose-100 text-rose-800 border border-rose-300'
                }`}>
                  {v.status}
                </span>
                {(!v.ownerUid || v.ownerUid === 'system' || v.ownerUid === 'biocart') ? (
                  <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1" title="Vendor document has no linked Firebase Auth UID">
                    ⚠️ Unlinked Auth
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1" title={`Linked to UID: ${v.ownerUid}`}>
                    <CheckCircle2 className="w-2.5 h-2.5" /> Auth Linked
                  </span>
                )}
              </div>
            </div>

            <div className="text-xs text-slate-600 space-y-1 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <p><strong className="text-[#777777]">Email:</strong> {v.email || <span className="text-rose-500 italic">No email set</span>}</p>
              <p><strong className="text-[#777777]">Phone:</strong> {v.phone || '—'}</p>
              <p><strong className="text-[#777777]">Platform Commission:</strong> <span className="text-emerald-800 font-bold">{!isStore(v) ? 'set at approval' : v.commission?.baseRateBps !== undefined ? `${v.commission.baseRateBps / 100}%` : 'not set'}</span></p>
              {(v as any).legal?.gstin || (v as any).legal?.udyam ? (
                <p><strong className="text-[#777777]">{(v as any).legal?.gstin ? 'GSTIN' : 'Udyam'}:</strong> <span className="font-mono">{(v as any).legal?.gstin || (v as any).legal?.udyam}</span></p>
              ) : null}
              {(v as any).addresses?.pickupAddress?.pinCode && (
                <p><strong className="text-[#777777]">Pickup:</strong> {(v as any).addresses.pickupAddress.addressLine1}, {(v as any).addresses.pickupAddress.city} {(v as any).addresses.pickupAddress.pinCode}</p>
              )}
              {(v as any).settlement?.accountNumberMasked && (
                <p><strong className="text-[#777777]">Bank:</strong> {(v as any).settlement.bankName} {(v as any).settlement.accountNumberMasked} · {(v as any).settlement.verificationStatus === 'verified' ? 'verified' : 'to verify'}</p>
              )}
              {(v as any).rejectionReason && <p className="text-rose-600"><strong>Asked to fix:</strong> {(v as any).rejectionReason}</p>}
              {v.ownerUid && v.ownerUid !== 'system' && (
                <p className="text-[10px] text-slate-400 font-mono truncate"><strong className="text-slate-500 font-sans">Auth UID:</strong> {v.ownerUid}</p>
              )}
            </div>

            <div className="flex items-end justify-between gap-2 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(!v.ownerUid || v.ownerUid === 'system' || v.ownerUid === 'biocart') && (
                  <button
                    data-need="owner" onClick={() => handleReconcileVendor(v)}
                    disabled={reconcilingId === v.id}
                    className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm transition-colors cursor-pointer"
                    title="Provision/link Firebase Auth login account for this vendor"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> {reconcilingId === v.id ? 'Linking...' : 'Reconcile Login'}
                  </button>
                )}
                {v.ownerUid && v.ownerUid !== 'system' && v.ownerUid !== 'biocart' && v.email && (
                  <button
                    onClick={() => setPasswordVendor(v)}
                    disabled={reconcilingId === v.id}
                    className="px-2.5 py-1.5 border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                    data-need="owner"
                    title="Vendor can't log in? Set a new password for them"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> {reconcilingId === v.id ? 'Working...' : 'Set password'}
                  </button>
                )}

                {['pending', 'rejected'].includes(String(v.status)) && (
                  <>
                    <button
                      data-need="edit" onClick={() => handleApproveStore(v)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm transition-colors cursor-pointer"
                      data-testid={`approve-store-${v.id}`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve store
                    </button>
                    {v.status === 'pending' && (
                      <button
                        data-need="edit" onClick={() => handleRejectStore(v)}
                        className="px-3 py-1.5 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-xl text-xs font-semibold cursor-pointer"
                      >
                        Not yet
                      </button>
                    )}
                  </>
                )}
                {v.id !== 'biocart' && String(v.status) !== 'deleted' && (
                  <button
                    data-need="owner" onClick={() => handleDeleteVendor(v)}
                    className="px-3 py-1.5 bg-white text-rose-700 hover:bg-rose-50 border border-rose-300 rounded-xl text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                    title="Remove this seller (records are kept; they can apply again)"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                )}
                {!isStore(v) || v.id === 'biocart' ? null : v.status !== 'suspended' ? (
                  <button
                    data-need="edit" onClick={() => handleStatusChange(v.id, 'suspended')}
                    className="px-3 py-1.5 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-xl text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <AlertOctagon className="w-3.5 h-3.5 text-rose-600" /> Suspend
                  </button>
                ) : (
                  <button
                    data-need="edit" onClick={() => handleStatusChange(v.id, 'active')}
                    className="px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Reactivate
                  </button>
                )}

                {isStore(v) && <button
                  data-need="edit" onClick={() => setAssignmentVendor(v)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="See this seller's products and drafts"
                >
                  <PackagePlus className="w-3.5 h-3.5 text-emerald-600" /> Products
                </button>}

                {isStore(v) && can('finance', 'view') && <button
                  onClick={() => setDashboardVendor(v)}
                  className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm"
                  title="View individual revenue, order analytics & wallet drill-down"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-emerald-700" /> Dashboard
                </button>}

                {isStore(v) && <button
                  data-need="owner" onClick={() => handleSetCommission(v)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                  title="Set the commission % agreed with this vendor"
                >
                  Commission {(v as any).commission?.baseRateBps !== undefined ? `${(v as any).commission.baseRateBps / 100}%` : ((v as any).commissionRate !== undefined ? `${(v as any).commissionRate}%` : '— not set')}
                </button>}

                {isStore(v) && <button
                  data-need="edit" onClick={() => handleRegisterEkart(v)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                  title="Register this vendor's pickup address with EKART (needed before they can ship)"
                >
                  {(v as any).ekartPickupAlias ? 'EKART pickup ✓' : 'Register EKART pickup'}
                </button>}

                <button
                  onClick={() => setReviewVendor(v)}
                  className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                  data-testid={`review-application-${v.id}`}
                >
                  {isStore(v) ? 'Business details' : 'Review Application'}
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={() => setDetailVendor(v)}
                  className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                  title="View complete vendor credentials"
                >
                  <Eye className="w-4 h-4" />
                </button>
                <button
                  data-need="edit" onClick={() => handleOpenEditModal(v)}
                  className="p-2 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-xl transition-colors cursor-pointer"
                  title="Edit vendor profile"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Comprehensive Multi-Step Vendor Onboarding Modal */}
      {isModalOpen && <VendorOnboardingModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingVendor(null);
        }}
        vendor={editingVendor}
        onSave={handleSaveVendorModal}
        isSaving={isSaving}
      />}

      {passwordVendor && (
        <VendorPasswordModal
          vendor={passwordVendor}
          busy={reconcilingId === passwordVendor.id}
          onClose={() => setPasswordVendor(null)}
          onSave={(password) => void handleReconcileVendor(passwordVendor, true, password)}
        />
      )}

      {/* This seller's products */}
      {assignmentVendor && (
        <VendorProductsModal
          isOpen={!!assignmentVendor}
          onClose={() => setAssignmentVendor(null)}
          vendor={assignmentVendor}
          onOpenSubmission={can('approvals', 'view') ? onOpenSubmission : undefined}
        />
      )}

      {/* Detailed Credentials Drawer */}
      {detailVendor && (
        <VendorDetailsDrawer
          isOpen={!!detailVendor}
          onClose={() => setDetailVendor(null)}
          vendor={detailVendor}
          onEdit={() => {
            const v = detailVendor;
            setDetailVendor(null);
            handleOpenEditModal(v);
          }}
          onViewDashboard={!can('finance', 'view') ? undefined : () => {
            const v = detailVendor;
            setDetailVendor(null);
            setDashboardVendor(v);
          }}
        />
      )}

      {/* Individual Vendor Drill-down Dashboard */}
      {dashboardVendor && (
        <VendorIndividualDashboardModal
          isOpen={!!dashboardVendor}
          onClose={() => setDashboardVendor(null)}
          vendor={dashboardVendor}
        />
      )}

      {/* Vendor Onboarding & Document Review Modal */}
      {reviewVendor && (
        <VendorReviewModal
          vendor={reviewVendor}
          onClose={() => setReviewVendor(null)}
        />
      )}
      </>
      )}
    </div>
  );
};
