import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Package, Search, X } from 'lucide-react';
import { db } from '../../config/firebase';
import { AdminService } from '../../services/AdminService';
import { Product, VendorItem } from '../../types';
import { SecureStorageImage } from '../ui/SecureStorageImage';
import { BioCartLoading } from '../ui/BioCartLoading';

interface VendorProductsModalProps {
  isOpen: boolean;
  onClose: () => void;
  vendor: VendorItem;
  /** Opens a draft or submission to fill in, approve or publish. Left out for staff without that access. */
  onOpenSubmission?: (id: string) => void;
}

const SUBMISSION_LABEL: Record<string, string> = {
  DRAFT: 'Draft with the seller',
  PENDING_REVIEW: 'Waiting for approval',
  UNDER_REVIEW: 'Under review',
  REVISION_REQUIRED: 'Changes asked',
  APPROVED: 'Approved, not published',
  REJECTED: 'Rejected',
};

/** Everything this seller has: products in the shop, and submissions that are not in the shop yet. */
export const VendorProductsModal: React.FC<VendorProductsModalProps> = ({ isOpen, onClose, vendor, onOpenSubmission }) => {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const unsubProducts = AdminService.subscribeToProducts(
      (list) => setProducts(list.filter((p) => (p.vendorId || 'biocart') === vendor.id)), undefined, true
    );
    const unsubSubmissions = onSnapshot(
      query(collection(db, 'vendor_catalog_submissions'), where('vendorId', '==', vendor.id)),
      (snap) => setSubmissions(snap.docs.map((d) => ({ id: d.id, ...d.data() } as any)).filter((s) => s.status in SUBMISSION_LABEL)),
      () => setError('Could not load the drafts of this seller.')
    );
    return () => { unsubProducts(); unsubSubmissions(); };
  }, [isOpen, vendor.id]);

  if (!isOpen) return null;

  const matches = (name: unknown, sku?: unknown) => `${name || ''} ${sku || ''}`.toLowerCase().includes(searchTerm.trim().toLowerCase());
  const live = (products || []).filter((p) => matches(p.name, p.sku));
  const waiting = submissions.filter((s) => matches(s.name));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Seller products">
      <div className="bg-white border border-slate-200 rounded-3xl max-w-3xl w-full shadow-2xl flex flex-col max-h-[90vh] overflow-hidden" data-testid="vendor-products-modal">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Products of {vendor.storeName || vendor.ownerName}</h2>
            <p className="text-xs">{products?.length ?? 0} in the shop list, {submissions.length} not in the shop yet</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 text-slate-500 hover:bg-slate-200 rounded-xl cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-6 flex-grow overflow-y-auto space-y-4 text-xs">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by name or SKU..."
              className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
            />
          </div>
          {error && <p role="alert" className="text-rose-700">{error}</p>}
          {products === null ? (
            <BioCartLoading message="Loading products..." />
          ) : (
            <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-200">
              {waiting.map((s) => (
                <Row key={s.id} picture={<SecureStorageImage storagePath={s.editedProduct?.editedImage || s.image} alt="" className="w-10 h-10 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0" />}
                  name={s.editedProduct?.name || s.name || 'No name yet'} details={Number(s.price) > 0 ? `₹${s.price}` : 'Price not filled yet'}
                  status={SUBMISSION_LABEL[s.status]} tone="bg-amber-100 text-amber-900 border-amber-300"
                  onOpen={onOpenSubmission && (() => onOpenSubmission(s.id))} />
              ))}
              {live.map((p) => (
                <Row key={p.id} picture={p.image
                  ? <img src={p.image} alt="" className="w-10 h-10 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0" />
                  : <Package className="w-10 h-10 p-2 rounded-xl bg-slate-100 text-slate-400 shrink-0" />}
                  name={p.name} details={`${p.sku || '—'} · ${p.category} · ₹${p.price} · ${p.stockQuantity ?? 0} in stock`}
                  status={p.active === false ? 'Hidden' : p.soldOut ? 'Sold out' : p.stockStatus || 'In Stock'}
                  tone={p.active === false || p.soldOut || !p.inStock ? 'bg-rose-100 text-rose-800 border-rose-300' : 'bg-emerald-100 text-emerald-800 border-emerald-300'} />
              ))}
              {!waiting.length && !live.length && (
                <p className="p-8 text-center">{searchTerm ? 'No product matches this search.' : 'This seller has no products yet.'}</p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button type="button" onClick={onClose} className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold cursor-pointer">Done</button>
        </div>
      </div>
    </div>
  );
};

const Row: React.FC<{ picture: React.ReactNode; name: string; details: string; status: string; tone: string; onOpen?: () => void }> = ({ picture, name, details, status, tone, onOpen }) => (
  <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-center gap-3 min-w-0 flex-1 basis-56">
      {picture}
      <div className="min-w-0">
        <h3 className="font-bold text-xs">{name}</h3>
        <p className="text-[11px]">{details}</p>
      </div>
    </div>
    <span className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold border ${tone}`}>{status}</span>
    {onOpen && <button type="button" onClick={onOpen} className="shrink-0 px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold cursor-pointer">Open</button>}
  </div>
);
