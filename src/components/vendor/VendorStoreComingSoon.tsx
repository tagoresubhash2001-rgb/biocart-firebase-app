import React from 'react';
import { Store } from 'lucide-react';

/** Placeholder for the vendor's own storefront page (planned feature). Nothing here can be changed yet. */
export const VendorStoreComingSoon: React.FC = () => (
  <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-3xl p-8 text-center space-y-3 shadow-sm">
    <Store className="w-12 h-12 text-emerald-700 mx-auto" />
    <h1 className="text-2xl font-bold text-slate-900">Your Store — Coming Soon</h1>
    <p className="text-sm text-slate-600">
      A dedicated BioCart page for your store is on the way. Until then, your approved products appear in the BioCart shop
      under your store name.
    </p>
  </div>
);
