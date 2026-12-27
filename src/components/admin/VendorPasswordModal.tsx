import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { VendorItem } from '../../types';

interface VendorPasswordModalProps {
  vendor: VendorItem;
  busy: boolean;
  onClose: () => void;
  /** Empty = let the server make a temporary password. */
  onSave: (password: string) => void;
}

const isUsable = (p: string) => p.length >= 8 && p.length <= 64 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && !/\s/.test(p);

/** The owner sets a new password for a seller: one they type, or a generated one. */
export const VendorPasswordModal: React.FC<VendorPasswordModalProps> = ({ vendor, busy, onClose, onSave }) => {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(true);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Set vendor password">
      <form
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4"
        data-testid="vendor-password-modal"
        onSubmit={(e) => { e.preventDefault(); if (isUsable(password)) onSave(password); }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2"><KeyRound className="w-4 h-4" /> Set password</h2>
            <p className="text-xs">{vendor.storeName || vendor.ownerName} · {vendor.email}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <label className="block text-xs font-semibold text-slate-700">
          New password
          <input
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
        </label>
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password
        </label>
        <p className="text-xs">At least 8 characters with a capital letter, a small letter and a number. The old password stops working and the seller is signed out. Google sign-in keeps working.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => onSave('')} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 disabled:opacity-50 cursor-pointer">
            Make one for me
          </button>
          <button type="submit" disabled={busy || !isUsable(password)} className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer">
            {busy ? 'Saving…' : 'Save password'}
          </button>
        </div>
      </form>
    </div>
  );
};
