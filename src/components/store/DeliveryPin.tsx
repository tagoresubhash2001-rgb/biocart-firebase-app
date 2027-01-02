import React, { useState } from 'react';
import { ChevronDown, Loader2, MapPin } from 'lucide-react';
import { checkDeliveryPin, useDeliveryPin } from '../../hooks/useDeliveryPin';

/** "Deliver to 522001" with a small form that asks the courier whether it goes there. */
export const DeliveryPin: React.FC<{ className?: string; inline?: boolean }> = ({ className = '', inline }) => {
  const saved = useDeliveryPin();
  const [open, setOpen] = useState(Boolean(inline));
  const [pin, setPin] = useState(saved?.pin || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await checkDeliveryPin(pin);
      if (r.serviceable && !inline) setOpen(false);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  const form = (
    <form onSubmit={check} className="space-y-2">
      <div className="flex gap-2">
        <input
          inputMode="numeric" autoComplete="postal-code" maxLength={6} value={pin} aria-label="PIN code" placeholder="6-digit PIN code"
          onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setError(''); }}
          className="min-w-0 flex-1 h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#004643]"
        />
        <button type="submit" disabled={busy || pin.length !== 6} className="h-10 px-4 rounded-lg bg-[#004643] !text-white text-sm font-semibold disabled:opacity-50 cursor-pointer">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Checking" /> : 'Check'}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      {!error && saved && saved.pin === pin && (
        <p role="status" className={`text-xs font-medium ${saved.serviceable ? 'text-emerald-800' : 'text-rose-700'}`}>
          {saved.serviceable
            ? `We deliver to ${saved.city || saved.pin}.`
            : saved.message || 'We do not deliver to this PIN code yet.'}
        </p>
      )}
    </form>
  );
  if (inline) return <div className={className}>{form}</div>;

  return (
    <div className={`relative ${className}`}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex items-center gap-1.5 h-10 text-left text-xs text-slate-700 cursor-pointer" id="delivery-pin-btn">
        <MapPin className="w-4 h-4 text-[#004643] shrink-0" />
        <span className="truncate">{saved ? <>Deliver to <b className="text-slate-900">{saved.pin}{saved.city ? ` ${saved.city}` : ''}</b>{!saved.serviceable && <span className="text-rose-700"> (not available)</span>}</> : <b className="text-slate-900">Enter your PIN code</b>}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="absolute left-0 top-11 z-50 w-72 p-3 rounded-xl bg-white border border-slate-200 shadow-xl">{form}</div>}
    </div>
  );
};
