import React, { useState } from 'react';
import { Info, X } from 'lucide-react';
import { VendorFinancialSummary } from '../../services/AnalyticsService';

interface InitiateSettlementModalProps {
  vendor: VendorFinancialSummary;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
}

/** Runs the weekly settlement calculation early. It covers every seller and sends no money. */
export const InitiateSettlementModal: React.FC<InitiateSettlementModalProps> = ({ vendor, isOpen, onClose, onSubmit }) => {
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const run = async () => {
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onSubmit();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not calculate the settlement.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
      <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Calculate settlement now</h2>
            <p className="text-xs text-slate-500 mt-0.5">{vendor.storeName}: ₹{((vendor.walletAvailablePaise || 0) / 100).toLocaleString('en-IN')} delivered and available</p>
          </div>
          <button type="button" onClick={onClose} disabled={submitting} aria-label="Close" className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2 text-amber-900 text-xs">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            This calculates what every seller is owed for orders delivered up to last Monday. It does not send money. Pay each seller from your bank, then enter the UTR in Payouts &amp; Settlements.
          </span>
        </div>
        {errorMsg && <p className="text-xs text-rose-700">{errorMsg}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={submitting} className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200">Cancel</button>
          <button type="button" onClick={run} disabled={submitting} className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50">
            {submitting ? 'Calculating…' : 'Calculate now'}
          </button>
        </div>
      </div>
    </div>
  );
};
