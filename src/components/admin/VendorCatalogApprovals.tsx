import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useStaffAccess } from '../../contexts/StaffAccessContext';
import { httpsCallable } from 'firebase/functions';
import { Check, Download, Eye, LoaderCircle, UserPlus, X } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { SecureStorageImage } from '../ui/SecureStorageImage';
import { ProductPhotoTheme, ProductPhotoThemeHandle } from '../ui/ProductPhotoTheme';
import { loadPrivateFile } from '../../utils/privateFile';
import { missingDetails } from '../../utils/submissionDetails';
import { QUANTITY_UNITS, normalizeUnit } from '../../utils/productText';
import { isThemedImage } from '../../utils/imageTheme';
import { AdminService } from '../../services/AdminService';
import { MASTER_CATEGORIES } from '../../data/categoryCatalog';
import { CategoryItem } from '../../types';

const statuses = ['PENDING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUIRED', 'APPROVED', 'REJECTED', 'PUBLISHED'];
const readImage = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });

const badge: Record<string, string> = {
  PENDING_REVIEW: 'bg-amber-100 text-amber-800 border border-amber-200',
  UNDER_REVIEW: 'bg-blue-100 text-blue-800 border border-blue-200',
  REVISION_REQUIRED: 'bg-orange-100 text-orange-800 border border-orange-200',
  APPROVED: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
  REJECTED: 'bg-rose-100 text-rose-800 border border-rose-200',
  PUBLISHED: 'bg-violet-100 text-violet-800 border border-violet-200',
  APPROVED_FOR_ONBOARDING: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
  ONBOARDED: 'bg-violet-100 text-violet-800 border border-violet-200',
  RECEIVED: 'bg-amber-100 text-amber-800 border border-amber-200',
};

const missingInDraft = (d: any) => {
  const missing = missingDetails(d);
  return missing.length ? `Still needed: ${missing.join(', ')}` : 'Everything is filled in';
};

export const VendorCatalogApprovals: React.FC<{ openId?: string }> = ({ openId }) => {
  const { can } = useStaffAccess();
  const [rows, setRows] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [showDrafts, setShowDrafts] = useState(true);
  const [applications, setApplications] = useState<any[]>([]);
  const [categoriesList, setCategoriesList] = useState<CategoryItem[]>(MASTER_CATEGORIES);
  const [selected, setSelected] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [useTheme, setUseTheme] = useState(true);
  const photoThemeRef = useRef<ProductPhotoThemeHandle>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [section, setSection] = useState<'products' | 'applications'>('products');
  const [status, setStatus] = useState('ALL');
  const [vendor, setVendor] = useState('');
  const [category, setCategory] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkFeedback, setBulkFeedback] = useState('');

  useEffect(() => {
    const a = onSnapshot(
      query(collection(db, 'vendor_catalog_submissions'), orderBy('updatedAt', 'desc')),
      (s) => {
        const all = s.docs.map((d) => ({ id: d.id, ...d.data() } as any)).filter((row) => row.status);
        setRows(all.filter((row) => row.status !== 'DRAFT'));
        setDrafts(all.filter((row) => row.status === 'DRAFT'));
      },
      () => setNotice('Could not load product submissions.')
    );
    const b = onSnapshot(
      query(collection(db, 'vendor_applications'), orderBy('createdAt', 'desc')),
      (s) => setApplications(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => setNotice('Could not load vendor applications.')
    );
    const c = AdminService.subscribeToCategories((list) => {
      if (list.length > 0) setCategoriesList(list);
    });
    return () => {
      a();
      b();
      c();
    };
  }, []);

  const activeCategories = useMemo(
    () => (categoriesList.length > 0 ? categoriesList : MASTER_CATEGORIES).filter((c) => c.active !== false),
    [categoriesList]
  );

  const categories = useMemo(
    () => [...new Set(rows.map((x) => x.category).filter(Boolean))].sort(),
    [rows]
  );
  const vendors = useMemo(
    () =>
      Array.from(
        new Map(
          rows
            .filter((x) => x.vendorId)
            .map((x) => [x.vendorId, { id: x.vendorId, name: x.vendorName || x.vendorId }])
        ).values()
      ).sort((a, b) => a.name.localeCompare(b.name)),
    [rows]
  );

  const statusCounts = useMemo(
    () =>
      rows.reduce((acc: Record<string, number>, row) => {
        acc[row.status] = (acc[row.status] || 0) + 1;
        return acc;
      }, {}),
    [rows]
  );

  const filtered = rows.filter(
    (x) =>
      (status === 'ALL' || x.status === status) &&
      (!vendor || x.vendorId === vendor) &&
      (!category || x.category === category) &&
      (!from || String(x.submittedAt || '').slice(0, 10) >= from) &&
      (!to || String(x.submittedAt || '').slice(0, 10) <= to) &&
      (!batchFilter || x.batchId === batchFilter)
  );

  // One row per vendor upload batch: vendor, date, how many products, how many still waiting.
  const batches = useMemo(() => {
    const map = new Map<string, { id: string; vendorName: string; submittedAt: string; total: number; waiting: number }>();
    for (const r of rows) {
      if (!r.batchId) continue;
      const b = map.get(r.batchId) || {
        id: r.batchId,
        vendorName: r.vendorName || r.vendorId || '',
        submittedAt: String(r.submittedAt || ''),
        total: 0,
        waiting: 0,
      };
      b.total += 1;
      if (['PENDING_REVIEW', 'UNDER_REVIEW'].includes(r.status)) b.waiting += 1;
      if (String(r.submittedAt || '') > b.submittedAt) b.submittedAt = String(r.submittedAt || '');
      map.set(r.batchId, b);
    }
    return [...map.values()].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  }, [rows]);

  const reviewable = (r: any) => ['PENDING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUIRED', 'APPROVED'].includes(r.status);
  const visibleSelectable = filtered.filter(reviewable).slice(0, 200);
  const toggleChecked = (id: string) =>
    setChecked((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else if (next.size < 200) next.add(id);
      return next;
    });

  const bulkAct = async (action: 'APPROVE_AND_PUBLISH' | 'APPROVED' | 'REVISION_REQUIRED' | 'REJECTED') => {
    const ids = [...checked];
    if (!ids.length || busy) return;
    if (['REVISION_REQUIRED', 'REJECTED'].includes(action) && !bulkFeedback.trim()) {
      setNotice('Write the reason the vendor will see before asking for changes or rejecting.');
      return;
    }
    const label =
      action === 'APPROVE_AND_PUBLISH' ? 'approve and publish' : action === 'APPROVED' ? 'approve (not publish yet)' : action === 'REJECTED' ? 'reject' : 'send back for changes';
    if (!window.confirm(`${label} ${ids.length} product(s)?`)) return;
    setBusy(true);
    setNotice(`Working on ${ids.length} product(s)…`);
    try {
      const res: any = await httpsCallable(functions, 'reviewVendorCatalogBatch', { timeout: 540000 })({
        submissionIds: ids,
        action,
        feedback: bulkFeedback.trim(),
      });
      const failed: any[] = res.data?.failed || [];
      setNotice(
        failed.length
          ? `${res.data?.done || 0} done, ${failed.length} could not be processed: ${failed
              .slice(0, 3)
              .map((f) => f.error)
              .join(' | ')}`
          : `${res.data?.done || ids.length} product(s) updated.`
      );
      setChecked(new Set(failed.map((f) => f.submissionId)));
      if (!failed.length) setBulkFeedback('');
    } catch (e: any) {
      setNotice(e?.message || 'Bulk action failed. Nothing was changed for products that show their old status.');
    } finally {
      setBusy(false);
    }
  };

  const act = async (action: string) => {
    if (!selected) return;
    if (['REVISION_REQUIRED', 'REJECTED'].includes(action) && !feedback.trim()) {
      setNotice('Add feedback before requesting changes or rejecting a product.');
      return;
    }
    const andPublish = action === 'APPROVE_AND_PUBLISH';
    if (andPublish) action = 'APPROVED';
    if (!['publish', 'SAVE_DRAFT'].includes(action) && edit) {
      if (!Number.isFinite(Number(edit.price)) || Number(edit.price) <= 0 || !Number.isFinite(Number(edit.mrp)) || Number(edit.mrp) <= 0 || !Number.isFinite(Number(edit.originalPrice)) || Number(edit.originalPrice) <= 0) {
        setNotice('Original Price, MRP, and BioCart Selling Price must be positive numbers.');
        return;
      }
      if (Number(edit.price) > Number(edit.mrp)) {
        setNotice('BioCart Selling Price cannot exceed MRP.');
        return;
      }
    }
    setBusy(true);
    setNotice('');
    try {
      // The theme goes on when the product is approved, so other decisions upload nothing.
      const themed = action === 'APPROVED' && useTheme ? await photoThemeRef.current!.finalize() : null;
      const payloadEdit = edit
        ? {
            ...edit,
            ...(themed ? { editedImage: themed[0], images: themed.slice(1) } : {}),
            variants:
              typeof edit.variantsText === 'string'
                ? edit.variantsText
                    .split(',')
                    .map((v: string) => v.trim())
                    .filter(Boolean)
                : edit.variants || [],
          }
        : undefined;
      await httpsCallable(functions, 'reviewVendorCatalogProduct')({
        submissionId: selected.id,
        action,
        feedback: feedback.trim(),
        editedProduct: payloadEdit,
      });
      if (andPublish) {
        await httpsCallable(functions, 'reviewVendorCatalogProduct')({ submissionId: selected.id, action: 'publish' }).catch((e: any) => {
          throw new Error(`Approved, but not in the shop yet: ${e?.message || 'publishing failed. Open it again and press Publish.'}`);
        });
      }
      setNotice(
        action === 'publish' || andPublish
          ? `“${edit?.name || selected.name}” is now in the shop.`
          : action === 'SAVE_DRAFT'
          ? 'Saved. The seller sees these details in the draft.'
          : `Product marked ${action.toLowerCase().replaceAll('_', ' ')}.`
      );
      setSelected(null);
      setEdit(null);
      setFeedback('');
    } catch (e: any) {
      setNotice(e?.message || 'The review action could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  /** Themed pictures are stored next to the seller's originals, which stay untouched for audit. */
  const uploadThemed = async (file: File): Promise<string> => {
    const result: any = await httpsCallable(functions, 'uploadVendorCatalogAsset')({
      vendorId: selected.vendorId,
      batchId: selected.batchId,
      submissionId: selected.id,
      filename: file.name,
      dataUrl: await readImage(file),
    });
    return result.data.path;
  };

  const open = (row: any) => {
    setUseTheme(!isThemedImage(row.image)); // pictures made in the BioCart theme are not framed a second time
    const edited = row.editedProduct || {};
    const variantsList = Array.isArray(edited.variants)
      ? edited.variants
      : Array.isArray(row.variants)
      ? row.variants
      : [];
    setSelected(row);
    setNotice('');
    setEdit({
      name: edited.name ?? row.name ?? '',
      description: edited.description ?? row.description ?? '',
      category: edited.category ?? row.category ?? '',
      categoryId: edited.categoryId ?? row.categoryId ?? '',
      originalPrice: edited.originalPrice ?? row.originalPrice ?? 0,
      mrp: edited.mrp ?? row.mrp ?? 0,
      price: edited.price ?? row.price ?? 0,
      image: row.image,
      images: Array.isArray(edited.images) ? edited.images : row.images || [],
      editedImage: edited.editedImage || '',
      stockQuantity: edited.stockQuantity ?? row.stockQuantity ?? 0,
      weight: edited.weight ?? row.weight ?? '',
      unit: edited.unit ?? row.unit ?? '',
      variants: variantsList,
      variantsText: variantsList.join(', '),
    });
    setFeedback(row.adminFeedback || '');
  };

  const openedId = useRef('');
  useEffect(() => {
    const row = openId && openedId.current !== openId ? [...rows, ...drafts].find((r) => r.id === openId) : null;
    if (!row) return;
    openedId.current = openId!;
    open(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, rows, drafts]);

  const downloadAsset = async (storagePath: string, filenamePrefix: string) => {
    if (!storagePath) return;
    try {
      const blob = await loadPrivateFile(storagePath);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filenamePrefix;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setNotice('Storage access denied or the original image is unavailable.');
    }
  };

  const provisionApprovedApplicant = async (app: any) => {
    const rateInput = window.prompt(
      `Commission % for "${app.storeName}" (${app.email}). Confirm agreed commission before activating vendor account:`,
      '20'
    );
    if (rateInput === null) return;
    const commissionRate = Number(rateInput);
    if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
      setNotice('Enter a valid commission percentage between 0 and 100.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await httpsCallable(functions, 'createVendorAccount')({
        applicantUid: app.applicantUid || app.id,
        businessName: app.storeName,
        ownerName: app.ownerName,
        email: app.email,
        phone: app.phone,
        commissionRate,
        description: app.message || '',
      });
      setNotice(`Vendor account provisioned for "${app.storeName}". They can now sign in with their verified account.`);
    } catch (e: any) {
      setNotice(e?.message || 'Could not provision vendor account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs uppercase tracking-[.18em] font-bold text-emerald-700">Marketplace governance</p>
        <h1 className="text-2xl md:text-3xl font-bold text-slate-900 mt-1">Vendor Catalog Approvals</h1>
        <p className="text-sm text-slate-500 mt-2">
          Review submitted vendor products independently. Original vendor images and details are preserved for audit; approval and publishing are separate actions.
        </p>
      </div>

      {notice && (
        <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-900 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSection('products')}
          className={`px-4 py-2 rounded-lg text-sm font-bold cursor-pointer ${
            section === 'products' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Product submissions ({rows.length})
        </button>
        {applications.length > 0 && <button
          type="button"
          onClick={() => setSection('applications')}
          className={`px-4 py-2 rounded-lg text-sm font-bold cursor-pointer ${
            section === 'applications' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Vendor applications ({applications.length})
        </button>}
      </div>

      {section === 'products' && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {statuses.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(status === s ? 'ALL' : s)}
                className={`text-left rounded-2xl border p-3.5 bg-white transition-all cursor-pointer ${
                  status === s ? 'border-emerald-600 ring-2 ring-emerald-600/15' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <p className="text-[11px] font-semibold text-slate-500">{s.replaceAll('_', ' ')}</p>
                <p className="text-xl font-bold text-slate-900 mt-1">{statusCounts[s] || 0}</p>
              </button>
            ))}
          </div>

          <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3 bg-white border border-slate-200 rounded-2xl p-4">
            <label className="text-xs font-semibold text-slate-600">
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={filterStyle}>
                <option value="ALL">All statuses</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>
                    {s.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Vendor
              <select value={vendor} onChange={(e) => setVendor(e.target.value)} className={filterStyle}>
                <option value="">All vendors</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={filterStyle}>
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Submitted from
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={filterStyle} />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Submitted through
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={filterStyle} />
            </label>
          </div>

          {drafts.length > 0 && (
            <div className="bg-white border border-amber-300 rounded-2xl p-4" data-testid="seller-drafts">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-900">{drafts.length} draft{drafts.length === 1 ? '' : 's'} with sellers</p>
                  <p className="text-xs text-slate-600">Not sent for approval yet. The seller can finish them, or you can open one and fill it in.</p>
                </div>
                <button type="button" onClick={() => setShowDrafts(!showDrafts)} className={secondary}>
                  {showDrafts ? 'Hide drafts' : 'Show drafts'}
                </button>
              </div>
              {showDrafts && (
                <ul className="mt-3 divide-y divide-slate-200">
                  {drafts.map((d) => (
                    <li key={d.id} className="py-3 flex items-center gap-3">
                      <SecureStorageImage storagePath={d.image} alt="" className="w-14 h-14 rounded-lg object-cover bg-slate-100 border border-slate-200 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">{d.name || 'No name yet'}</p>
                        <p className="text-sm text-slate-600">{d.vendorName || d.vendorId} · {missingInDraft(d)}</p>
                      </div>
                      <button type="button" data-need="edit" onClick={() => open(d)} className={primary}>Open and fill in</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {batches.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-sm font-bold text-slate-900 mb-2">Upload batches</p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setBatchFilter('')}
                  className={`shrink-0 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    !batchFilter ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'
                  }`}
                >
                  All batches
                </button>
                {batches.slice(0, 30).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBatchFilter(batchFilter === b.id ? '' : b.id)}
                    className={`shrink-0 text-left px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                      batchFilter === b.id ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200'
                    }`}
                  >
                    <span className="block font-bold text-slate-800">{b.vendorName}</span>
                    <span className="block text-slate-500">
                      {b.submittedAt ? new Date(b.submittedAt).toLocaleDateString('en-IN') : '—'} · {b.total} products
                      {b.waiting ? ` · ${b.waiting} waiting` : ''}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={visibleSelectable.length > 0 && visibleSelectable.every((r) => checked.has(r.id))}
                  onChange={(e) =>
                    setChecked(e.target.checked ? new Set(visibleSelectable.map((r) => r.id)) : new Set())
                  }
                />
                Select all shown ({visibleSelectable.length})
              </label>
              <span className="text-sm text-slate-500">{checked.size} selected</span>
            </div>
            {checked.size > 0 && (
              <div className="flex flex-col lg:flex-row gap-2">
                <input
                  value={bulkFeedback}
                  onChange={(e) => setBulkFeedback(e.target.value)}
                  placeholder="Reason for the vendor (needed to reject or ask for changes)"
                  className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void bulkAct('APPROVE_AND_PUBLISH')} className={primary}>
                    <Check className="w-4 h-4" />
                    Approve &amp; publish
                  </button>
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void bulkAct('APPROVED')} className={secondary}>
                    Approve only
                  </button>
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void bulkAct('REVISION_REQUIRED')} className={secondary}>
                    Ask for changes
                  </button>
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void bulkAct('REJECTED')} className={secondary}>
                    Reject
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3">
            {filtered.map((row) => (
              <article key={row.id} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row gap-4">
                {reviewable(row) ? (
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.name}`}
                    checked={checked.has(row.id)}
                    onChange={() => toggleChecked(row.id)}
                    className="self-start mt-1 w-4 h-4"
                  />
                ) : (
                  <span className="w-4 shrink-0" />
                )}
                <SecureStorageImage
                  storagePath={row.editedProduct?.editedImage || row.image}
                  alt={`Vendor submitted ${row.name}`}
                  className="w-24 h-24 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap gap-2 items-center">
                    <h2 className="font-bold text-slate-900">{row.editedProduct?.name || row.name}</h2>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${badge[row.status] || 'bg-slate-100 text-slate-700'}`}>
                      {String(row.status).replaceAll('_', ' ')}
                    </span>
                    {row.editedProduct?.editedImage && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Edited image attached
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-500 mt-1">
                    {row.editedProduct?.category || row.category} · {row.vendorName || row.vendorId} · Submitted{' '}
                    {row.submittedAt ? new Date(row.submittedAt).toLocaleString('en-IN') : '—'}
                  </p>
                  <p className="text-sm text-slate-700 mt-2 line-clamp-2">{row.editedProduct?.description || row.description}</p>
                  <p className="text-sm font-semibold text-slate-800 mt-2">
                    Original Price ₹{row.editedProduct?.originalPrice ?? row.originalPrice} · MRP ₹{row.editedProduct?.mrp ?? row.mrp} · Selling ₹
                    {row.editedProduct?.price ?? row.price}
                    {row.stockQuantity !== undefined ? ` · Stock: ${row.editedProduct?.stockQuantity ?? row.stockQuantity}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => open(row)}
                  className="self-start inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  Review
                </button>
              </article>
            ))}
            {filtered.length === 0 && (
              <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-slate-500">
                {rows.length ? 'No product matches these filters.' : 'Nothing is waiting for approval. Products appear here when a seller submits them.'}
              </div>
            )}
          </div>
        </>
      )}

      {section === 'applications' && (
        <div className="space-y-3">
          {applications.map((app) => (
            <article key={app.id} className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-bold text-slate-900">{app.storeName}</h2>
                  <p className="text-sm text-slate-600">
                    {app.ownerName} · {app.email} · {app.phone}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Category: {app.category} · Applied {new Date(app.createdAt).toLocaleDateString('en-IN')}
                  </p>
                  {app.message && <p className="mt-2 text-sm text-slate-700">{app.message}</p>}
                  {app.adminFeedback && <p className="mt-2 text-sm text-amber-800">Feedback: {app.adminFeedback}</p>}
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${badge[app.status] || 'bg-slate-100 text-slate-700'}`}>
                  {String(app.status).replaceAll('_', ' ')}
                </span>
              </div>
              <div data-need="edit" className="mt-4 flex flex-wrap gap-2">
                {app.status !== 'ONBOARDED' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void httpsCallable(functions, 'reviewVendorApplication')({
                          applicantUid: app.id,
                          action: 'UNDER_REVIEW',
                        })
                          .then(() => setNotice('Application marked under review.'))
                          .catch((e) => setNotice(e.message))
                      }
                      className={secondary}
                    >
                      Mark under review
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const fb = window.prompt('Feedback requested from the applicant:');
                        if (fb?.trim())
                          void httpsCallable(functions, 'reviewVendorApplication')({
                            applicantUid: app.id,
                            action: 'REVISION_REQUIRED',
                            feedback: fb.trim(),
                          })
                            .then(() => setNotice('Revision requested.'))
                            .catch((e) => setNotice(e.message));
                      }}
                      className={secondary}
                    >
                      Request details
                    </button>
                    {app.status !== 'APPROVED_FOR_ONBOARDING' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void httpsCallable(functions, 'reviewVendorApplication')({
                            applicantUid: app.id,
                            action: 'APPROVED_FOR_ONBOARDING',
                          })
                            .then(() =>
                              setNotice('Application approved for onboarding. Click Provision Vendor Account to activate.')
                            )
                            .catch((e) => setNotice(e.message))
                        }
                        className={primary}
                      >
                        <Check className="w-4 h-4" />
                        Approve for onboarding
                      </button>
                    )}
                    {app.status === 'APPROVED_FOR_ONBOARDING' && can('vendors', 'edit') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void provisionApprovedApplicant(app)}
                        className={primary}
                      >
                        <UserPlus className="w-4 h-4" />
                        Provision Vendor Account
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const fb = window.prompt('Reason for declining this application:');
                        if (fb?.trim())
                          void httpsCallable(functions, 'reviewVendorApplication')({
                            applicantUid: app.id,
                            action: 'REJECTED',
                            feedback: fb.trim(),
                          })
                            .then(() => setNotice('Application rejected.'))
                            .catch((e) => setNotice(e.message));
                      }}
                      className={secondary}
                    >
                      Reject
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
          {!applications.length && (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-slate-500">
              No vendor applications yet.
            </div>
          )}
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950/60 p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Review vendor product"
        >
          <div className="max-w-5xl mx-auto my-4 bg-white rounded-3xl shadow-2xl overflow-hidden">
            <header className="px-6 py-4 border-b flex items-center justify-between">
              <div>
                <h2 className="font-bold text-lg text-slate-900">{selected.status === 'DRAFT' ? 'Fill in this seller’s draft' : 'Review Submitted Product'}</h2>
                <p className="text-xs text-slate-500 font-mono">
                  Submission {selected.id} · Batch {selected.batchId} · Vendor {selected.vendorName || selected.vendorId}
                </p>
              </div>
              <button type="button" onClick={() => setSelected(null)} aria-label="Close review" className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="p-6 grid md:grid-cols-2 gap-6">
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="font-semibold text-sm text-slate-800">Original vendor image (preserved for audit)</p>
                    <button
                      type="button"
                      onClick={() => setPreviewPath(selected.image)}
                      className="text-xs text-emerald-700 font-semibold hover:underline cursor-pointer"
                    >
                      Preview full size
                    </button>
                  </div>
                  <SecureStorageImage
                    storagePath={selected.image}
                    alt="Original vendor upload"
                    className="w-full max-h-64 object-contain rounded-xl bg-slate-50 border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => void downloadAsset(selected.image, `${selected.id}-original-image`)}
                    className="mt-2 inline-flex items-center gap-1.5 text-sm text-emerald-700 font-semibold hover:underline cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Download original image
                  </button>
                </div>

                {Array.isArray(selected.images) && selected.images.length > 0 && (
                  <div>
                    <p className="font-semibold text-sm text-slate-800 mb-2">
                      Additional vendor images ({selected.images.length})
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {selected.images.map((path: string, idx: number) => (
                        <div key={path + idx} className="rounded-xl border border-slate-200 p-1.5 bg-slate-50 space-y-1">
                          <SecureStorageImage
                            storagePath={path}
                            alt={`Additional vendor upload ${idx + 1}`}
                            className="w-full aspect-square object-cover rounded-lg cursor-pointer"
                            onClick={() => setPreviewPath(path)}
                          />
                          <button
                            type="button"
                            onClick={() => void downloadAsset(path, `${selected.id}-additional-${idx + 1}`)}
                            className="w-full text-[11px] text-emerald-700 font-semibold hover:underline text-center cursor-pointer"
                          >
                            Download
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {['APPROVED', 'PUBLISHED'].includes(selected.status) ? (
                  <div>
                    <p className="font-semibold text-sm text-slate-800 mb-2">Pictures customers will see</p>
                    <div className="grid grid-cols-4 gap-2">
                      {[selected.editedProduct?.editedImage || selected.image, ...(selected.editedProduct?.images || selected.images || [])]
                        .filter(Boolean)
                        .map((path: string, idx: number) => (
                          <SecureStorageImage
                            key={path + idx}
                            storagePath={path}
                            alt={`Picture ${idx + 1}`}
                            className="w-full aspect-square object-contain rounded-lg border border-slate-200 cursor-pointer"
                            onClick={() => setPreviewPath(path)}
                          />
                        ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2" data-need="edit">
                    <label data-need="edit" className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <input type="checkbox" checked={useTheme} onChange={(e) => setUseTheme(e.target.checked)} />
                      Use the BioCart 4-picture theme
                    </label>
                    {useTheme ? (
                      <ProductPhotoTheme
                        ref={photoThemeRef}
                        autoApply
                        resetKey={selected.id}
                        images={
                          isThemedImage(edit?.editedImage)
                            ? [edit.editedImage, ...(edit.images || [])]
                            : [selected.image, ...(selected.images || [])]
                        }
                        facts={{ name: edit?.name || '', category: edit?.category, vendorName: selected.vendorName, description: edit?.description }}
                        upload={uploadThemed}
                        load={loadPrivateFile}
                        renderExisting={(path) => <SecureStorageImage storagePath={path} alt="" className="w-full h-full object-contain" />}
                        disabled={busy}
                      />
                    ) : (
                      <p className="text-xs text-slate-600">{isThemedImage(selected.image) ? 'These pictures are already in the BioCart theme.' : 'The seller’s own photos will be shown as they are.'}</p>
                    )}
                  </div>
                )}

                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1">
                  <p>
                    <strong className="text-slate-800">Submitted at:</strong>{' '}
                    {selected.submittedAt ? new Date(selected.submittedAt).toLocaleString('en-IN') : '—'}
                  </p>
                  <p>
                    <strong className="text-slate-800">Last updated:</strong>{' '}
                    {selected.updatedAt ? new Date(selected.updatedAt).toLocaleString('en-IN') : '—'}
                  </p>
                  <p>
                    <strong className="text-slate-800">Original vendor values:</strong> {selected.name} · Original ₹
                    {selected.originalPrice} · MRP ₹{selected.mrp} · Selling ₹{selected.price}
                  </p>
                  {Array.isArray(selected.revisionHistory) && selected.revisionHistory.length > 0 && (
                    <p>
                      <strong className="text-slate-800">Revisions:</strong> {selected.revisionHistory.length} prior submission(s)
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-semibold text-slate-600">
                  Product Name
                  <input
                    type="text"
                    value={edit?.name ?? ''}
                    onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                    className={filterStyle}
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-600">
                  Category
                  <select
                    value={edit?.categoryId || ''}
                    onChange={(e) => {
                      const c = activeCategories.find((x) => x.id === e.target.value);
                      setEdit({ ...edit, categoryId: c?.id || '', category: c?.name || '' });
                    }}
                    className={filterStyle}
                  >
                    <option value="">Choose category</option>
                    {activeCategories.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.parentId ? `↳ ${x.name}` : x.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-semibold text-slate-600">
                  Product Description
                  <textarea
                    rows={4}
                    value={edit?.description || ''}
                    onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                    className={filterStyle}
                  />
                </label>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block text-xs font-semibold text-slate-600">
                    Original Price (₹)
                    <input
                      type="number"
                      step="0.01"
                      value={edit?.originalPrice || ''}
                      onChange={(e) => setEdit({ ...edit, originalPrice: Number(e.target.value) })}
                      className={filterStyle}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-600">
                    MRP (₹)
                    <input
                      type="number"
                      step="0.01"
                      value={edit?.mrp || ''}
                      onChange={(e) => setEdit({ ...edit, mrp: Number(e.target.value) })}
                      className={filterStyle}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-600">
                    BioCart Selling Price (₹)
                    <input
                      type="number"
                      step="0.01"
                      value={edit?.price || ''}
                      onChange={(e) => setEdit({ ...edit, price: Number(e.target.value) })}
                      className={filterStyle}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block text-xs font-semibold text-slate-600">
                    Weight
                    <input
                      type="number"
                      step="any"
                      value={edit?.weight ?? ''}
                      onChange={(e) => setEdit({ ...edit, weight: e.target.value })}
                      className={filterStyle}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-600">
                    Unit
                    <select value={normalizeUnit(edit?.unit)} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} className={filterStyle}>
                      <option value="">Choose</option>
                      {QUANTITY_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-600">
                    Stock Quantity
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={edit?.stockQuantity ?? 0}
                      onChange={(e) => setEdit({ ...edit, stockQuantity: Number(e.target.value) })}
                      className={filterStyle}
                    />
                  </label>
                </div>

                <label className="block text-xs font-semibold text-slate-600">
                  Product Variants (comma-separated)
                  <input
                    type="text"
                    value={edit?.variantsText ?? ''}
                    onChange={(e) => setEdit({ ...edit, variantsText: e.target.value })}
                    className={filterStyle}
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-600">
                  Admin feedback
                  <textarea
                    rows={3}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    className={filterStyle}
                    placeholder="Required when requesting vendor changes or rejecting"
                  />
                </label>
              </div>
            </div>

            <footer className="px-6 py-4 border-t bg-slate-50 flex flex-wrap items-center justify-end gap-2">
              {notice && <p role="alert" className="basis-full text-sm font-semibold text-rose-700">{notice}</p>}
              {selected.status === 'DRAFT' && (
                <button type="button" disabled={busy} data-need="edit" onClick={() => void act('SAVE_DRAFT')} className={secondary}>
                  Save, seller will finish
                </button>
              )}
              {['DRAFT', 'PENDING_REVIEW', 'UNDER_REVIEW'].includes(selected.status) && (
                <button type="button" disabled={busy} data-need="edit" onClick={() => void act('APPROVE_AND_PUBLISH')} className={primary}>
                  {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Approve and put in the shop
                </button>
              )}
              {selected.status === 'PENDING_REVIEW' && (
                <button type="button" disabled={busy} data-need="edit" onClick={() => void act('UNDER_REVIEW')} className={secondary}>
                  Mark under review
                </button>
              )}
              {['PENDING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUIRED'].includes(selected.status) && (
                <>
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void act('REVISION_REQUIRED')} className={secondary}>
                    Request Vendor Changes
                  </button>
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void act('REJECTED')} className={danger}>
                    Reject
                  </button>
                  <button type="button" disabled={busy} data-need="edit" onClick={() => void act('APPROVED')} className={primary}>
                    <Check className="w-4 h-4" />
                    Approve Product
                  </button>
                </>
              )}
              {selected.status === 'APPROVED' && (
                <button type="button" disabled={busy} data-need="edit" onClick={() => void act('publish')} className={primary}>
                  {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Publish to Catalog
                </button>
              )}
              {busy && <span className="sr-only">Saving</span>}
            </footer>
          </div>
        </div>
      )}

      {previewPath && (
        <div
          className="fixed inset-0 z-[110] bg-slate-950/85 p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Image Preview"
          onClick={() => setPreviewPath(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-2" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewPath(null)}
              aria-label="Close image preview"
              className="absolute top-3 right-3 p-2 rounded-full bg-slate-900/80 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <SecureStorageImage storagePath={previewPath} alt="Full size preview" className="max-h-[82vh] max-w-full object-contain rounded-xl" />
          </div>
        </div>
      )}
    </div>
  );
};

const filterStyle =
  'block w-full mt-1 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/30';
const secondary = 'px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold disabled:opacity-50 cursor-pointer';
const danger = 'px-3.5 py-2 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-bold disabled:opacity-50 cursor-pointer';
const primary = 'inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold disabled:opacity-50 cursor-pointer';
