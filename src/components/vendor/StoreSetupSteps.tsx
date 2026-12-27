import React from 'react';
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react';
import type { SettingsTab } from './VendorSettings';

export type SetupTarget = { section: 'settings'; tab: SettingsTab } | { section: 'products' };

/** What a new seller still has to do before orders can be sent and paid out. Hidden once everything is done. */
export const StoreSetupSteps: React.FC<{ vendor: any; liveProducts: number; onOpen: (target: SetupTarget) => void }> = ({ vendor, liveProducts, onOpen }) => {
  const pickup = vendor?.addresses?.pickupAddress || {};
  const steps: { title: string; why: string; done: boolean; target: SetupTarget }[] = [
    { title: 'Mobile number', why: 'The courier calls this number for pickup.', done: Boolean(vendor?.phone), target: { section: 'settings', tab: 'profile' } },
    { title: 'Pickup address', why: 'The courier collects your parcels here.', done: Boolean((pickup.addressLine1 || pickup.line1 || pickup.street || pickup.address) && (pickup.pinCode || pickup.pincode)), target: { section: 'settings', tab: 'profile' } },
    { title: 'Bank account', why: 'BioCart pays your earnings to this account.', done: Boolean(vendor?.settlement?.hasBankDetails || vendor?.settlement?.accountNumberMasked), target: { section: 'settings', tab: 'financial' } },
    { title: 'Store logo', why: 'Customers see it with your products.', done: Boolean(vendor?.logo), target: { section: 'settings', tab: 'profile' } },
    { title: 'First product in the shop', why: 'Customers can order after this.', done: liveProducts > 0, target: { section: 'products' } },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left) return null;
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5" data-testid="store-setup-steps">
      <h2 className="text-base font-bold">Get your store ready: {left} step{left === 1 ? '' : 's'} left</h2>
      <ul className="mt-2 divide-y divide-slate-100">
        {steps.map((s) => (
          <li key={s.title} className="py-3 flex items-center gap-3">
            {s.done ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" /> : <Circle className="w-5 h-5 text-amber-500 shrink-0" />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{s.title}</p>
              <p className="text-sm">{s.done ? 'Done' : s.why}</p>
            </div>
            {!s.done && (
              <button type="button" onClick={() => onOpen(s.target)} className="shrink-0 px-4 py-2 rounded-xl border border-emerald-700 text-emerald-800 hover:bg-emerald-50 text-sm font-bold inline-flex items-center gap-1 cursor-pointer">
                {s.target.section === 'products' ? 'Open' : 'Add'} <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
