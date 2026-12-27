import React, { useEffect, useState } from 'react';
import { getDownloadURL, ref } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import {
  CheckCircle2,
  XCircle,
  FileText,
  ExternalLink,
  X,
  Building2,
  ShieldCheck,
  AlertTriangle,
  Percent,
  MessageSquare,
} from 'lucide-react';
import { functions, storage } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { resolveVendorLifecycle, VENDOR_LIFECYCLE_LABELS } from '../../utils/authz';

interface VendorReviewModalProps {
  vendor: any | null;
  onClose: () => void;
}

export const VendorReviewModal: React.FC<VendorReviewModalProps> = ({ vendor, onClose }) => {
  const { addToast } = useApp();
  const [commissionRate, setCommissionRate] = useState<string>(
    vendor?.commission?.baseRateBps !== undefined
      ? String(vendor.commission.baseRateBps / 100)
      : vendor?.commissionRate !== undefined
      ? String(vendor.commissionRate)
      : '20'
  );
  const [feedback, setFeedback] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string>('');
  const [docBusy, setDocBusy] = useState<string>('');
  const [localDocs, setLocalDocs] = useState<any[]>(Array.isArray(vendor?.documents) ? vendor.documents : []);

  useEffect(() => {
    setLocalDocs(Array.isArray(vendor?.documents) ? vendor.documents : []);
  }, [vendor?.id, vendor?.documents]);

  if (!vendor) return null;

  const lifecycle = resolveVendorLifecycle(vendor);
  // Once approved, the application is closed: only pausing or re-activating the store is offered.
  const isStore = lifecycle === 'APPROVED' || lifecycle === 'SUSPENDED';
  const statusMeta = VENDOR_LIFECYCLE_LABELS[lifecycle];
  const addr = vendor.addresses?.pickupAddress || vendor.addresses?.registeredAddress || {};

  const openDocument = async (storagePath: string) => {
    try {
      const url = await getDownloadURL(ref(storage, storagePath));
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      addToast(err?.message || 'Unable to open document preview.', 'error');
    }
  };

  const verifyDoc = async (storagePath: string, status: 'VERIFIED' | 'REJECTED') => {
    let reason = '';
    if (status === 'REJECTED') {
      reason = feedback.trim();
      if (!reason) {
        addToast('Enter rejection feedback below before rejecting this document.', 'warning');
        return;
      }
    }
    setDocBusy(storagePath);
    try {
      const res: any = await httpsCallable(functions, 'verifyVendorDocument')({
        vendorId: vendor.id,
        storagePath,
        status,
        reason,
      });
      if (Array.isArray(res?.data?.documents)) {
        setLocalDocs(res.data.documents);
      }
      addToast(`Document marked ${status}.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Failed to update document status.', 'error');
    } finally {
      setDocBusy('');
    }
  };

  const runDecision = async (action: 'approve' | 'reject' | 'request_revision' | 'suspend' | 'reactivate') => {
    if (['reject', 'request_revision'].includes(action) && !feedback.trim()) {
      addToast('Please enter clear review comments / reason for the vendor.', 'warning');
      return;
    }
    let pct: number | undefined;
    if (action === 'approve' || action === 'reactivate') {
      pct = Number(commissionRate);
      if (!Number.isFinite(pct) || pct < 0 || pct > 60) {
        addToast('Commission % must be between 0 and 60.', 'warning');
        return;
      }
    }
    setBusyAction(action);
    try {
      await httpsCallable(functions, 'approveVendorStore')({
        vendorId: vendor.id,
        action,
        ...(pct !== undefined ? { commissionRate: pct } : {}),
        ...(feedback.trim() ? { reason: feedback.trim() } : {}),
      });
      addToast(`Vendor "${vendor.brandName || vendor.storeName || vendor.id}" updated (${action.replace('_', ' ')}).`, 'success');
      onClose();
    } catch (err: any) {
      addToast(err?.message || 'Could not update vendor approval status.', 'error');
    } finally {
      setBusyAction('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-3xl max-w-3xl w-full shadow-2xl flex flex-col max-h-[92vh] overflow-hidden" data-testid="vendor-review-modal">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                {isStore ? 'Business Details' : 'Review Vendor Application'} · {vendor.brandName || vendor.storeName || 'Store name not filled yet'}
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 text-amber-900">
                {lifecycle.replaceAll('_', ' ')}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">UID / Store ID: <span className="font-mono">{vendor.id}</span> · {statusMeta.label}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-500 hover:bg-slate-200 rounded-xl cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700">
          {/* Business Summary */}
          <div className="grid sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <div><span className="text-slate-500 block">Brand Name:</span><strong className="text-slate-900">{vendor.brandName || vendor.storeName || '—'}</strong></div>
            <div><span className="text-slate-500 block">Legal Business Name:</span><strong className="text-slate-900">{vendor.businessName || '—'}</strong></div>
            <div><span className="text-slate-500 block">Owner / Contact:</span><strong>{vendor.ownerName || '—'}</strong></div>
            <div><span className="text-slate-500 block">Category:</span><strong>{vendor.businessCategory || '—'}</strong></div>
            <div><span className="text-slate-500 block">Email:</span><span className="font-mono">{vendor.email || '—'}</span></div>
            <div><span className="text-slate-500 block">Mobile:</span><span className="font-mono">{vendor.phone || '—'}</span></div>
            <div><span className="text-slate-500 block">GSTIN:</span><span className="font-mono">{vendor.legal?.gstin || 'Not provided'}</span></div>
            <div><span className="text-slate-500 block">MSME / Udyam:</span><span className="font-mono">{vendor.legal?.udyam || 'Not provided'}</span></div>
            <div className="sm:col-span-2">
              <span className="text-slate-500 block">Business &amp; Pickup Address:</span>
              <span>{[addr.addressLine1 || addr.line1, addr.district || addr.city, addr.state, addr.pinCode].filter(Boolean).join(', ') || '—'}</span>
            </div>
            {vendor.description && (
              <div className="sm:col-span-2">
                <span className="text-slate-500 block">Business Description:</span>
                <p className="text-slate-800 mt-0.5">{vendor.description}</p>
              </div>
            )}
          </div>

          {/* Consent & Audit Record */}
          <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200 flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-slate-900">Terms &amp; Accuracy Consent Record</p>
              {vendor.consents?.termsAccepted ? (
                <p className="text-slate-700 mt-0.5">
                  Accepted <strong>{vendor.consents.agreementVersion || 'BIOCART-VENDOR-TERMS'}</strong> by UID{' '}
                  <span className="font-mono">{vendor.consents.acceptedByUid || vendor.id}</span> on{' '}
                  {vendor.consents.acceptedAt ? new Date(vendor.consents.acceptedAt).toLocaleString('en-IN') : '—'}
                </p>
              ) : (
                <p className="text-amber-800 mt-0.5">{isStore ? 'This store was added by BioCart, so there is no online consent record.' : 'The seller has not submitted the application yet.'}</p>
              )}
            </div>
          </div>

          {/* Verification Documents */}
          <div className="space-y-2.5">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-emerald-700" /> Verification Documents ({localDocs.length})
            </h3>
            {localDocs.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-300 text-slate-500">
                No documents attached yet.
              </div>
            ) : (
              <div className="space-y-2">
                {localDocs.map((d, idx) => (
                  <div key={d.storagePath || idx} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900">{d.label || d.docType}</p>
                      <p className="text-[11px] text-slate-500">{d.fileName} · {(Number(d.sizeBytes || 0) / 1024).toFixed(1)} KB</p>
                      {d.rejectionReason && <p className="text-[11px] text-rose-700 font-medium">Rejection note: {d.rejectionReason}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        d.verificationStatus === 'VERIFIED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : d.verificationStatus === 'REJECTED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}>
                        {d.verificationStatus || 'PENDING'}
                      </span>
                      <button
                        type="button"
                        data-need="edit" onClick={() => void openDocument(d.storagePath)}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold text-slate-800 inline-flex items-center gap-1 hover:bg-slate-100 cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> View
                      </button>
                      <button
                        type="button"
                        disabled={docBusy === d.storagePath}
                        data-need="edit" onClick={() => void verifyDoc(d.storagePath, 'VERIFIED')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50 cursor-pointer"
                      >
                        Verify
                      </button>
                      <button
                        type="button"
                        disabled={docBusy === d.storagePath}
                        data-need="edit" onClick={() => void verifyDoc(d.storagePath, 'REJECTED')}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold disabled:opacity-50 cursor-pointer"
                      >
                        Reject Doc
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Previous Comments */}
          {(vendor.adminFeedback || vendor.rejectionReason) && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
              <p className="font-bold text-amber-950">Previous Review Comment:</p>
              <p className="text-amber-900 mt-0.5">{vendor.adminFeedback || vendor.rejectionReason}</p>
            </div>
          )}

          {/* Review Controls */}
          {(lifecycle !== 'APPROVED' || vendor.id !== 'biocart') && <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200">
            {lifecycle !== 'APPROVED' && <label data-need="owner" className="block">
              <span className="font-bold text-slate-700 flex items-center gap-1"><Percent className="w-3.5 h-3.5 text-emerald-700" /> Platform Commission % (on Approval)</span>
              <input
                type="number"
                min={0}
                max={60}
                step={0.5}
                value={commissionRate}
                onChange={(e) => setCommissionRate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>}
            <label data-need="edit" className="block">
              <span className="font-bold text-slate-700 flex items-center gap-1"><MessageSquare className="w-3.5 h-3.5 text-emerald-700" /> {isStore ? 'Reason for the seller' : 'Review Feedback / Rejection Reason'}</span>
              <input
                type="text"
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder={isStore ? 'Shown to the seller when the store is suspended' : 'Needed to reject or ask for changes'}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>}
        </div>

        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
            Close
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {!isStore && (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  data-need="edit" onClick={() => void runDecision('request_revision')}
                  className="px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  Request Documents / Revision
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  data-need="edit" onClick={() => void runDecision('reject')}
                  className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" /> Reject
                </button>
              </>
            )}
            {lifecycle === 'SUSPENDED' ? (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                data-need="edit" onClick={() => void runDecision('reactivate')}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Reactivate Vendor
              </button>
            ) : lifecycle === 'APPROVED' ? vendor.id !== 'biocart' && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                data-need="edit" onClick={() => void runDecision('suspend')}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" /> Suspend Vendor
              </button>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                data-need="edit" onClick={() => void runDecision('approve')}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                data-testid={`review-approve-vendor-${vendor.id}`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> {busyAction === 'approve' ? 'Approving…' : 'Approve Vendor'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
