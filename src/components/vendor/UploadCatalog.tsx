import React, { useEffect, useMemo, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Eye,
  FileCheck2,
  ImagePlus,
  LoaderCircle,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { functions } from '../../config/firebase';
import { useVendor } from '../../hooks/useVendor';
import { useVendorSubmissions } from '../../hooks/useVendorSubmissions';
import { useAuth } from '../../contexts/AuthContext';
import { AdminService } from '../../services/AdminService';
import { MASTER_CATEGORIES } from '../../data/categoryCatalog';
import { CategoryItem } from '../../types';
import { SecureStorageImage } from '../ui/SecureStorageImage';
import { normalizeUnit, formatQuantity, buildSeoTitle, buildSeoDescription } from '../../utils/productText';

type CatalogDraft = {
  id: string;
  name: string;
  description: string;
  category: string;
  categoryId: string;
  originalPrice: string;
  mrp: string;
  price: string;
  image: string;
  images: string[];
  weight: string;
  unit: string;
  stockQuantity: string;
  variants: string;
};

/** Most products in one bulk submission — same limit as the server (functions/src/catalog.ts MAX_BATCH). */
export const MAX_BATCH = 200;
const PAGE_SIZE = 20;

const createBatchId = () => crypto.randomUUID().replaceAll('-', '');
const newProduct = (): CatalogDraft => ({
  id: crypto.randomUUID().replaceAll('-', ''),
  name: '',
  description: '',
  category: '',
  categoryId: '',
  originalPrice: '',
  mrp: '',
  price: '',
  image: '',
  images: [],
  weight: '',
  unit: '',
  stockQuantity: '',
  variants: '',
});

const money = (n: string) => (n === '' ? 0 : Number(n));
const readRaw = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });
/**
 * Shrinks a photo before upload (longest side 1600 px, WebP/JPEG ~85%). A 5 MB phone photo becomes
 * ~200–400 KB, so 200 products upload quickly even on mobile data. Falls back to the original file.
 */
const readImage = async (file: File): Promise<string> => {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 500_000) { bitmap.close(); return readRaw(file); }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.85));
    const out = blob && blob.type === 'image/webp' ? blob : await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    return out && out.size < file.size ? readRaw(out) : readRaw(file);
  } catch {
    return readRaw(file);
  }
};

/** CSV columns for the downloadable template / import (images are added per row after import). */
const CSV_COLUMNS = ['name', 'category', 'description', 'original_price', 'mrp', 'selling_price', 'quantity', 'unit', 'stock', 'variants'] as const;

const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
};

const downloadCsvTemplate = () => {
  const sample = ['Organic Vermicompost 5 kg', 'Organic Fertilizers', 'Rich, odour-free compost for home gardens.', '450', '499', '399', '5', 'kg', '50', '5 kg, 10 kg'];
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = [CSV_COLUMNS.join(','), sample.map(esc).join(',')].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'biocart-bulk-products-template.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

const STATUS_STYLE: Record<string, string> = {
  PENDING_REVIEW: 'bg-amber-100 text-amber-800 border border-amber-200',
  UNDER_REVIEW: 'bg-blue-100 text-blue-800 border border-blue-200',
  REVISION_REQUIRED: 'bg-orange-100 text-orange-800 border border-orange-200',
  APPROVED: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
  REJECTED: 'bg-rose-100 text-rose-800 border border-rose-200',
  PUBLISHED: 'bg-violet-100 text-violet-800 border border-violet-200',
  DRAFT: 'bg-slate-100 text-slate-700 border border-slate-200',
};

const SUBMITTED_STATUSES = [
  'PENDING_REVIEW',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUIRED',
  'PUBLISHED',
] as const;

export const UploadCatalog: React.FC<{ openDraftIds?: string[] }> = ({ openDraftIds = [] }) => {
  const { vendorId } = useVendor();
  const { firebaseUser } = useAuth();
  const [items, setItems] = useState<CatalogDraft[]>([newProduct()]);
  const [hydratedUid, setHydratedUid] = useState('');
  const { submissions, failed: historyFailed } = useVendorSubmissions(vendorId);
  const history = useMemo(() => submissions || [], [submissions]);
  const [categories, setCategories] = useState<CategoryItem[]>(MASTER_CATEGORIES);
  const [tab, setTab] = useState<'upload' | 'history'>('upload');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const [batchId, setBatchId] = useState<string>(createBatchId);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [viewingRow, setViewingRow] = useState<any | null>(null);
  const [historyStatus, setHistoryStatus] = useState<string>('ALL');
  const [historySearch, setHistorySearch] = useState<string>('');
  const storageKey = `biocart_catalog_draft_${firebaseUser?.uid || 'guest'}`;

  useEffect(() => {
    const unsub = AdminService.subscribeToCategories((list) => {
      if (list.length > 0) setCategories(list);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    try {
      const saved = localStorage.getItem(`biocart_catalog_draft_${firebaseUser.uid}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.items) && parsed.items.length) setItems(parsed.items.slice(0, MAX_BATCH));
        if (parsed.batchId) setBatchId(parsed.batchId);
      }
    } catch {
      /* Ignore a corrupted local draft; the user can continue with a fresh form. */
    }
    setHydratedUid(firebaseUser.uid);
  }, [firebaseUser]);

  useEffect(() => {
    if (!firebaseUser || hydratedUid !== firebaseUser.uid) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ items, batchId, savedAt: new Date().toISOString() }));
    } catch {
      /* Draft remains in the active form if browser storage is unavailable. */
    }
  }, [firebaseUser, hydratedUid, items, batchId, storageKey]);

  useEffect(() => {
    if (historyFailed) setMessage({ text: 'Could not load submission history. Check your connection and retry.', tone: 'error' });
  }, [historyFailed]);

  const activeCategories = useMemo(
    () => (categories.length > 0 ? categories : MASTER_CATEGORIES).filter((c) => c.active !== false),
    [categories]
  );

  const submittedRows = useMemo(
    () => history.filter((row) => SUBMITTED_STATUSES.includes(row.status)),
    [history]
  );

  const counts = useMemo(
    () =>
      history.reduce((acc: Record<string, number>, row) => {
        acc[row.status] = (acc[row.status] || 0) + 1;
        return acc;
      }, {}),
    [history]
  );

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return history.filter((row) => {
      const statusOk = historyStatus === 'ALL' || row.status === historyStatus;
      const searchOk =
        !q ||
        String(row.name || '').toLowerCase().includes(q) ||
        String(row.category || '').toLowerCase().includes(q) ||
        String(row.batchId || '').toLowerCase().includes(q);
      return statusOk && searchOk;
    });
  }, [history, historyStatus, historySearch]);

  const change = (id: string, key: keyof CatalogDraft, value: string | string[]) =>
    setItems((old) => old.map((p) => (p.id === id ? { ...p, [key]: value } : p)));

  const persist = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ items, batchId, savedAt: new Date().toISOString() }));
    } catch {
      setMessage({ text: 'Browser storage is full. Submit or save a draft to keep your work.', tone: 'error' });
    }
  };

  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageItems = items.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const firstErrorPage = useMemo(() => {
    const i = items.findIndex((p) => errors[p.id]?.length);
    return i < 0 ? -1 : Math.floor(i / PAGE_SIZE);
  }, [items, errors]);

  const importCsv = async (file?: File) => {
    if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      if (rows.length < 2) { setMessage({ text: 'The CSV file has no product rows.', tone: 'error' }); return; }
      const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
      const col = (name: string) => header.indexOf(name);
      if (col('name') < 0) { setMessage({ text: 'The CSV must have a "name" column. Download the template to see the format.', tone: 'error' }); return; }
      const byName = new Map(activeCategories.map((c) => [c.name.trim().toLowerCase(), c]));
      const unknownCats = new Set<string>();
      const imported: CatalogDraft[] = rows.slice(1).map((r) => {
        const v = (name: string) => (col(name) >= 0 ? String(r[col(name)] ?? '').trim() : '');
        const cat = byName.get(v('category').toLowerCase());
        if (v('category') && !cat) unknownCats.add(v('category'));
        return {
          ...newProduct(),
          name: v('name').slice(0, 200),
          category: cat?.name || '',
          categoryId: cat?.id || '',
          description: v('description').slice(0, 5000),
          originalPrice: v('original_price'),
          mrp: v('mrp'),
          price: v('selling_price') || v('price'),
          // "quantity" / "net_quantity" are accepted as names for the weight column too
          weight: v('weight') || v('quantity') || v('net_quantity'),
          unit: normalizeUnit(v('unit')) || v('unit'),
          stockQuantity: v('stock'),
          variants: v('variants'),
        };
      }).filter((p) => p.name);
      const blankStart = items.length === 1 && !items[0].name && !items[0].image;
      const base = blankStart ? [] : items;
      const room = MAX_BATCH - base.length;
      if (room <= 0) { setMessage({ text: `This batch already has ${MAX_BATCH} products. Submit it first, then import the rest.`, tone: 'error' }); return; }
      setItems([...base, ...imported.slice(0, room)]);
      setPage(Math.floor(base.length / PAGE_SIZE));
      setMessage({
        text: `${Math.min(room, imported.length)} product(s) imported. Now add a photo to each one.` +
          (imported.length > room ? ` ${imported.length - room} row(s) were left out (limit ${MAX_BATCH} per batch).` : '') +
          (unknownCats.size ? ` Unknown categories (pick them by hand): ${Array.from(unknownCats).slice(0, 5).join(', ')}.` : ''),
        tone: imported.length > room || unknownCats.size ? 'error' : 'success',
      });
    } catch {
      setMessage({ text: 'Could not read that file. Save it as CSV (comma separated) and try again.', tone: 'error' });
    }
  };

  const uploadImage = async (product: CatalogDraft, file?: File) => {
    if (!file || !vendorId) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrors((x) => ({ ...x, [product.id]: ['Choose a JPG, PNG, or WebP image file.'] }));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrors((x) => ({ ...x, [product.id]: ['Photos must be 15 MB or smaller (we shrink them automatically).'] }));
      return;
    }
    setErrors((x) => ({ ...x, [product.id]: [] }));
    setUploading((x) => ({ ...x, [product.id]: 'Uploading main image…' }));
    try {
      const dataUrl = await readImage(file);
      const result: any = await httpsCallable(functions, 'uploadVendorCatalogAsset')({
        vendorId,
        batchId,
        submissionId: product.id,
        filename: file.name,
        dataUrl,
      });
      setItems((old) => old.map((p) => (p.id === product.id ? { ...p, image: result.data.path } : p)));
      setMessage({ text: 'Product image uploaded securely.', tone: 'success' });
    } catch {
      setMessage({
        text: 'Image upload failed. Your form is saved in this browser; retry the upload.',
        tone: 'error',
      });
    } finally {
      setUploading((x) => {
        const next = { ...x };
        delete next[product.id];
        return next;
      });
    }
  };

  const uploadAdditionalImages = async (product: CatalogDraft, files: FileList | null) => {
    if (!files?.length || !vendorId) return;
    const chosen = Array.from(files);
    if (product.images.length + chosen.length > 3) {
      setMessage({ text: 'Each product has 4 photos: 1 main + up to 3 more.', tone: 'error' });
      return;
    }
    for (let i = 0; i < chosen.length; i++) {
      const file = chosen[i];
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024) {
        setUploading((x) => {
          const next = { ...x };
          delete next[product.id];
          return next;
        });
        setMessage({ text: 'Each photo must be JPG, PNG or WebP and no larger than 15 MB.', tone: 'error' });
        return;
      }
      setUploading((x) => ({
        ...x,
        [product.id]: `Uploading additional image ${i + 1}/${chosen.length}…`,
      }));
      try {
        const dataUrl = await readImage(file);
        const result: any = await httpsCallable(functions, 'uploadVendorCatalogAsset')({
          vendorId,
          batchId,
          submissionId: product.id,
          filename: file.name,
          dataUrl,
        });
        setItems((old) =>
          old.map((p) => (p.id === product.id ? { ...p, images: [...p.images, result.data.path] } : p))
        );
      } catch {
        setUploading((x) => {
          const next = { ...x };
          delete next[product.id];
          return next;
        });
        setMessage({
          text: 'An additional image could not be uploaded. Retry it before submitting.',
          tone: 'error',
        });
        return;
      }
    }
    setUploading((x) => {
      const next = { ...x };
      delete next[product.id];
      return next;
    });
    setMessage({ text: 'Additional images uploaded.', tone: 'success' });
  };

  const validate = () => {
    const next: Record<string, string[]> = {};
    items.forEach((p) => {
      const e: string[] = [];
      if (!p.image) e.push('Upload a product image.');
      else if (p.images.length < 1) e.push('Add at least 1 more photo (2 minimum, 4 maximum).');
      if (!p.name.trim()) e.push('Enter a product name.');
      if (!(Number(p.weight) > 0) || !normalizeUnit(p.unit)) e.push('Enter the quantity in one pack (e.g. 500) and choose its unit (g, kg, ml, L, pcs, pack).');
      if (!p.category) e.push('Choose a product category.');
      if (![p.originalPrice, p.mrp, p.price].every((n) => n !== '' && Number.isFinite(Number(n)) && Number(n) > 0)) {
        e.push('Enter valid Original Price, MRP and BioCart Selling Price greater than 0.');
      }
      if (money(p.price) > money(p.mrp) && money(p.mrp) > 0) {
        e.push('BioCart Selling Price cannot exceed MRP.');
      }
      if (p.stockQuantity !== '' && (!Number.isInteger(Number(p.stockQuantity)) || Number(p.stockQuantity) < 0)) {
        e.push('Stock Quantity must be a whole number 0 or greater.');
      }
      if (e.length) next[p.id] = e;
    });
    setErrors(next);
    const firstBad = items.findIndex((p) => next[p.id]);
    if (firstBad >= 0) setPage(Math.floor(firstBad / PAGE_SIZE)); // show the page with the first problem
    return Object.keys(next).length === 0;
  };

  const openConfirmation = () => {
    if (!vendorId || !firebaseUser) {
      setMessage({ text: 'An active vendor account is required to submit a catalog.', tone: 'error' });
      return;
    }
    if (!items.length || items.length > MAX_BATCH) {
      setMessage({ text: `Add between 1 and ${MAX_BATCH} products per batch.`, tone: 'error' });
      return;
    }
    if (Object.keys(uploading).length) {
      setMessage({ text: 'Wait for product image uploads to finish.', tone: 'error' });
      return;
    }
    if (!validate()) {
      setMessage({ text: 'Review the highlighted product fields before submitting.', tone: 'error' });
      return;
    }
    setMessage(null);
    setConfirmOpen(true);
  };

  const save = async (submit: boolean) => {
    if (busy) return; // double click / double tap guard (the server also ignores a repeated submit)
    if (!vendorId || !firebaseUser) {
      setMessage({ text: 'An active vendor account is required to submit a catalog.', tone: 'error' });
      return;
    }
    if (!items.length || items.length > MAX_BATCH) {
      setMessage({ text: `Add between 1 and ${MAX_BATCH} products per batch.`, tone: 'error' });
      return;
    }
    if (Object.keys(uploading).length) {
      setMessage({ text: 'Wait for product image uploads to finish.', tone: 'error' });
      return;
    }
    if (submit && !validate()) {
      setMessage({ text: 'Review the highlighted product fields.', tone: 'error' });
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const send = httpsCallable(functions, 'saveVendorCatalog');
      const result: any = await send({
        vendorId,
        batchId,
        submit,
        products: items.map((p) => ({
          ...p,
          originalPrice: p.originalPrice === '' ? '' : Number(p.originalPrice),
          mrp: p.mrp === '' ? '' : Number(p.mrp),
          price: p.price === '' ? '' : Number(p.price),
          weight: p.weight === '' ? '' : Number(p.weight),
          stockQuantity: p.stockQuantity === '' ? '' : Number(p.stockQuantity),
          variants: p.variants
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        })),
      });
      setBatchId(result.data.batchId || batchId);
      setConfirmOpen(false);
      setMessage({
        text: submit
          ? `${items.length} product(s) submitted for admin review (Batch ${String(result.data.batchId || batchId).slice(0, 8)}).`
          : 'Draft saved locally and to your BioCart vendor drafts.',
        tone: 'success',
      });
      if (submit) {
        localStorage.removeItem(storageKey);
        setItems([newProduct()]);
        setBatchId(createBatchId());
        setTab('history');
        setHistoryStatus('ALL');
      } else {
        persist();
      }
    } catch (err: any) {
      setMessage({
        text: err?.message || 'Could not save the catalog. Your browser draft is still available.',
        tone: 'error',
      });
      persist();
    } finally {
      setBusy(false);
    }
  };

  /** Opens saved products of one batch in the form (photos belong to a batch, so batches are never mixed). */
  const loadSubmissionsIntoEditor = (rows: any[]) => {
    // Going back to the products that are already in the form keeps what was typed since.
    const typed = new Map(items.map((p) => [p.id, p]));
    const sameProducts = batchId === rows[0].batchId && items.every((p) => rows.some((r) => r.id === p.id));
    const hasUnsaved = !sameProducts && items.some((p) => p.name.trim() || p.description.trim() || p.image);
    if (
      hasUnsaved &&
      !window.confirm('Replace the current form items with this submission? Save Draft first if you want to keep unsaved edits.')
    ) {
      return;
    }
    setItems(rows.map((row) => {
      const saved: CatalogDraft = {
        id: row.id,
        name: row.name || '',
        description: row.description || '',
        category: row.category || '',
        categoryId: row.categoryId || '',
        originalPrice: row.originalPrice ? String(row.originalPrice) : '',
        mrp: row.mrp ? String(row.mrp) : '',
        price: row.price ? String(row.price) : '',
        image: row.image || '',
        images: Array.isArray(row.images) ? row.images : [],
        weight: row.weight ? String(row.weight) : '',
        unit: row.unit || '',
        stockQuantity: row.stockQuantity !== undefined && row.stockQuantity !== null ? String(row.stockQuantity) : '',
        variants: Array.isArray(row.variants) ? row.variants.join(', ') : '',
      };
      const local = sameProducts ? typed.get(row.id) : undefined;
      return local ? { ...saved, ...Object.fromEntries(Object.entries(local).filter(([, v]) => (Array.isArray(v) ? v.length : v))) } : saved;
    }));
    setBatchId(rows[0].batchId || createBatchId());
    setErrors({});
    setPage(0);
    setTab('upload');
  };

  const openedDrafts = useRef('');
  useEffect(() => {
    const key = openDraftIds.join(',');
    if (!key || openedDrafts.current === key || !firebaseUser || hydratedUid !== firebaseUser.uid || !submissions) return;
    openedDrafts.current = key;
    const rows = submissions.filter((s) => openDraftIds.includes(s.id) && ['DRAFT', 'REVISION_REQUIRED'].includes(s.status));
    if (rows.length) loadSubmissionsIntoEditor(rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDraftIds, submissions, hydratedUid, firebaseUser]);

  return (
    <section className="space-y-6" aria-labelledby="catalog-heading">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[.18em] font-bold text-emerald-700">Vendor catalog</p>
          <h1 id="catalog-heading" className="text-2xl md:text-3xl font-bold text-slate-900 mt-1">
            Add Products
          </h1>
          <p className="text-sm text-slate-500 mt-2 max-w-2xl">
            Add up to {MAX_BATCH} products in one go — fill the form below or import a CSV file. Nothing goes live until BioCart admin approves each product.
          </p>
        </div>
        <div className="flex rounded-xl bg-slate-100 p-1 self-start">
          {(['upload', 'history'] as const).map((x) => (
            <button
              key={x}
              type="button"
              onClick={() => setTab(x)}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer ${
                tab === x ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {x === 'upload' ? 'Add products' : `History (${history.length})`}
            </button>
          ))}
        </div>
      </div>

      {message && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-start gap-2.5 ${
            message.tone === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {message.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          )}
          <span className="flex-1">{message.text}</span>
          <button type="button" onClick={() => setMessage(null)} className="ml-auto" aria-label="Dismiss message">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {tab === 'history' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
            {[
              ['Total Submitted', submittedRows.length, 'ALL'],
              ['Pending Review', counts.PENDING_REVIEW || 0, 'PENDING_REVIEW'],
              ['Under Review', counts.UNDER_REVIEW || 0, 'UNDER_REVIEW'],
              ['Approved', counts.APPROVED || 0, 'APPROVED'],
              ['Rejected', counts.REJECTED || 0, 'REJECTED'],
              ['Revision Required', counts.REVISION_REQUIRED || 0, 'REVISION_REQUIRED'],
              ['Published', counts.PUBLISHED || 0, 'PUBLISHED'],
            ].map(([label, count, statusKey]) => (
              <button
                key={String(label)}
                type="button"
                onClick={() => setHistoryStatus(String(statusKey))}
                className={`text-left rounded-2xl bg-white border p-4 transition-all cursor-pointer ${
                  historyStatus === statusKey
                    ? 'border-emerald-600 ring-2 ring-emerald-600/15 shadow-sm'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-medium text-slate-500">{label}</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{count}</p>
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-white border border-slate-200 rounded-2xl p-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search by product name, category or batch..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {(['ALL', ...SUBMITTED_STATUSES, 'DRAFT'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setHistoryStatus(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    historyStatus === st
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st === 'ALL' ? 'All' : st.replaceAll('_', ' ')}
                  {st === 'DRAFT' && (counts.DRAFT || 0) > 0 ? ` (${counts.DRAFT})` : ''}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {filteredHistory.map((row) => (
              <article
                key={row.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row gap-4"
              >
                <SecureStorageImage
                  storagePath={row.image}
                  alt={row.name || 'Vendor submitted product'}
                  className="w-20 h-20 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap gap-2 items-center">
                    <h2 className="font-bold text-slate-900">{row.name || 'Untitled draft'}</h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        STATUS_STYLE[row.status] || STATUS_STYLE.DRAFT
                      }`}
                    >
                      {String(row.status || 'DRAFT').replaceAll('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {row.category || 'Category not selected'} · Original ₹{row.originalPrice || 0} · MRP ₹{row.mrp || 0} · Selling ₹{row.price || 0}
                  </p>
                  <p className="text-xs text-slate-500">
                    Submitted: {row.submittedAt ? new Date(row.submittedAt).toLocaleString('en-IN') : 'Draft (not submitted)'} · Last Updated:{' '}
                    {row.updatedAt ? new Date(row.updatedAt).toLocaleString('en-IN') : '—'}
                  </p>
                  {row.adminFeedback && (
                    <p className="mt-2 text-sm rounded-lg bg-amber-50 border border-amber-200 p-3 text-amber-950">
                      <strong>Admin feedback:</strong> {row.adminFeedback}
                    </p>
                  )}
                </div>
                <div className="flex sm:flex-col gap-2 self-start shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewingRow(row)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    View Submission
                  </button>
                  {row.status === 'REVISION_REQUIRED' && (
                    <button
                      type="button"
                      onClick={() => loadSubmissionsIntoEditor([row])}
                      className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs cursor-pointer"
                    >
                      Edit and Resubmit
                    </button>
                  )}
                  {row.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => loadSubmissionsIntoEditor([row])}
                      className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs cursor-pointer"
                    >
                      Resume Draft
                    </button>
                  )}
                </div>
              </article>
            ))}

            {!filteredHistory.length && (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-slate-500">
                <Clock3 className="mx-auto mb-3 w-8 h-8 text-slate-400" />
                <p className="font-semibold text-slate-700">No matching catalog submissions.</p>
                <p className="text-xs text-slate-500 mt-1">
                  Submit products from the Upload Catalog tab to track review status and admin feedback here.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3">
            <p className="text-sm text-emerald-950">
              Add up to {MAX_BATCH} products. Your work is saved automatically in this browser; use Save Draft to keep it on BioCart too.
            </p>
            <div className="flex items-center gap-3 shrink-0">
              <span className="text-xs font-mono text-emerald-800">Batch {batchId.slice(0, 8)}</span>
              <span className="px-2.5 py-1 rounded-full bg-white border border-emerald-200 text-xs font-bold text-emerald-900">
                {items.length} / {MAX_BATCH} Products
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={downloadCsvTemplate}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
              Download CSV template
            </button>
            <label className="px-3.5 py-2 rounded-lg border border-emerald-600 bg-white hover:bg-emerald-50 text-xs font-semibold text-emerald-800 cursor-pointer">
              Import products from CSV
              <input type="file" accept=".csv,text/csv" className="sr-only"
                onChange={(e) => { void importCsv(e.target.files?.[0]); e.currentTarget.value = ''; }} />
            </label>
            {firstErrorPage >= 0 && (
              <span className="text-xs font-semibold text-rose-700">Some products need fixing (page {firstErrorPage + 1}).</span>
            )}
          </div>

          {pageCount > 1 && (
            <nav className="flex flex-wrap items-center gap-1.5" aria-label="Product pages">
              {Array.from({ length: pageCount }, (_, i) => {
                const hasErr = items.slice(i * PAGE_SIZE, i * PAGE_SIZE + PAGE_SIZE).some((p) => errors[p.id]?.length);
                return (
                  <button key={i} type="button" onClick={() => setPage(i)} aria-current={i === safePage}
                    className={`min-w-9 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${i === safePage ? 'bg-emerald-700 text-white' : hasErr ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                    {i * PAGE_SIZE + 1}–{Math.min(items.length, (i + 1) * PAGE_SIZE)}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="space-y-5">
            {pageItems.map((p, pageIndex) => { const index = safePage * PAGE_SIZE + pageIndex; return (
              <article key={p.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <header className="px-5 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                  <div>
                    <h2 className="font-bold text-slate-900">Product {index + 1}</h2>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono">Submission ID {p.id.slice(0, 8)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setItems((old) => (old.length > 1 ? old.filter((x) => x.id !== p.id) : old))
                    }
                    disabled={items.length <= 1}
                    aria-label={`Remove product ${index + 1}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-rose-600 rounded-lg hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Remove Product</span>
                  </button>
                </header>

                <div className="p-5 grid md:grid-cols-[240px_1fr] gap-6">
                  <div className="space-y-3">
                    <label className="block text-sm font-semibold text-slate-700">
                      Product Image <span className="text-rose-600">*</span>
                      <span className="block font-normal text-xs text-slate-500 mt-0.5">
                        JPG, PNG or WebP · shrunk automatically
                      </span>
                    </label>
                    <label className="group cursor-pointer block aspect-square rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 hover:border-emerald-500 overflow-hidden relative">
                      {p.image ? (
                        <SecureStorageImage
                          storagePath={p.image}
                          alt={`Preview for product ${index + 1}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="h-full flex flex-col gap-2 items-center justify-center text-slate-500 p-4 text-center">
                          <ImagePlus className="w-8 h-8" />
                          <span className="text-xs font-semibold">Choose product image</span>
                        </span>
                      )}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        onChange={(e) => {
                          void uploadImage(p, e.target.files?.[0]);
                          e.currentTarget.value = '';
                        }}
                      />
                      {uploading[p.id] && (
                        <span className="absolute inset-x-0 bottom-0 bg-emerald-800/95 text-white text-center text-xs py-2 px-2 flex items-center justify-center gap-1.5">
                          <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                          {uploading[p.id]}
                        </span>
                      )}
                    </label>
                    {p.image && (
                      <button
                        type="button"
                        className="text-xs text-rose-700 hover:underline font-medium cursor-pointer"
                        onClick={() => change(p.id, 'image', '')}
                      >
                        Remove main image
                      </button>
                    )}

                    <div className="pt-1 space-y-2">
                      <label className="block text-xs font-semibold text-slate-600">
                        More Photos ({p.images.length}/3) · 4 photos per product, at least 2
                        <input
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp"
                          className="block mt-1.5 w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50 hover:file:bg-slate-100"
                          onChange={(e) => {
                            void uploadAdditionalImages(p, e.target.files);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                      {p.images.length > 0 && (
                        <div className="grid grid-cols-3 gap-2">
                          {p.images.map((imgPath, imgIdx) => (
                            <div key={imgPath + imgIdx} className="relative aspect-square rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                              <SecureStorageImage
                                storagePath={imgPath}
                                alt={`Additional ${imgIdx + 1}`}
                                className="w-full h-full object-cover"
                              />
                              <button
                                type="button"
                                aria-label={`Remove additional image ${imgIdx + 1}`}
                                onClick={() =>
                                  change(
                                    p.id,
                                    'images',
                                    p.images.filter((_, i) => i !== imgIdx)
                                  )
                                }
                                className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-900/75 text-white grid place-items-center cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {errors[p.id]?.map((err) => (
                      <p key={err} className="text-xs text-rose-700 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{err}</span>
                      </p>
                    ))}
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4 content-start">
                    <Field label="Product Name" required>
                      <input
                        maxLength={200}
                        value={p.name}
                        onChange={(e) => change(p.id, 'name', e.target.value)}
                        placeholder="e.g. Organic Vermicompost"
                        className={inputStyle}
                      />
                    </Field>
                    <Field label="Product Category" required>
                      <select
                        value={p.categoryId || ''}
                        onChange={(e) => {
                          const c = activeCategories.find((x) => x.id === e.target.value);
                          change(p.id, 'categoryId', c?.id || '');
                          change(p.id, 'category', c?.name || '');
                        }}
                        className={inputStyle}
                      >
                        <option value="">Select a category</option>
                        {activeCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.parentId ? `↳ ${c.name}` : c.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Product Description (optional)" className="sm:col-span-2">
                      <textarea
                        rows={4}
                        maxLength={5000}
                        value={p.description}
                        onChange={(e) => change(p.id, 'description', e.target.value)}
                        placeholder="Optional — composition, usage, pack contents. Leave empty and BioCart writes a short one from the name, quantity and category."
                        className={`${inputStyle} resize-y`}
                      />
                    </Field>
                    {p.name.trim() && (
                      <div className="sm:col-span-2 rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-xs space-y-1" id={`seo-preview-${p.id}`}>
                        <p className="font-bold text-sky-900">Google search text (written automatically — nothing to type)</p>
                        {(() => {
                          const t = { name: p.name, category: p.category, quantityLabel: formatQuantity(p.weight, p.unit), description: p.description };
                          return (
                            <>
                              <p className="text-[#1a0dab] font-semibold">{buildSeoTitle(t)}</p>
                              <p className="text-slate-600">{buildSeoDescription(t)}</p>
                            </>
                          );
                        })()}
                      </div>
                    )}
                    <div className="sm:col-span-2 grid sm:grid-cols-3 gap-4">
                      <Field label="Original Price (₹)" required>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={p.originalPrice}
                          onChange={(e) => change(p.id, 'originalPrice', e.target.value)}
                          className={inputStyle}
                        />
                      </Field>
                      <Field label="MRP (₹)" required>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={p.mrp}
                          onChange={(e) => change(p.id, 'mrp', e.target.value)}
                          className={inputStyle}
                        />
                      </Field>
                      <Field label="BioCart Selling Price (₹)" required>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={p.price}
                          onChange={(e) => change(p.id, 'price', e.target.value)}
                          className={inputStyle}
                        />
                      </Field>
                    </div>
                    <Field label="Quantity in one pack (shown under the price)" required>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={p.weight}
                        onChange={(e) => change(p.id, 'weight', e.target.value)}
                        placeholder="e.g. 500"
                        className={inputStyle}
                      />
                    </Field>
                    <Field label="Unit" required>
                      <select
                        value={normalizeUnit(p.unit) || ''}
                        onChange={(e) => change(p.id, 'unit', e.target.value)}
                        className={inputStyle}
                      >
                        <option value="">Select unit</option>
                        <option value="g">g (grams)</option>
                        <option value="kg">kg (kilograms)</option>
                        <option value="ml">ml (millilitres)</option>
                        <option value="L">L (litres)</option>
                        <option value="pcs">pcs (pieces / seeds count)</option>
                        <option value="pack">pack</option>
                      </select>
                      {formatQuantity(p.weight, p.unit) && (
                        <span className="block mt-1 text-[11px] text-emerald-700 font-semibold">
                          Customers see: ₹{p.price || '—'} · {formatQuantity(p.weight, p.unit)}
                        </span>
                      )}
                    </Field>
                    <Field label="Stock Quantity">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={p.stockQuantity}
                        onChange={(e) => change(p.id, 'stockQuantity', e.target.value)}
                        placeholder="e.g. 50"
                        className={inputStyle}
                      />
                    </Field>
                    <Field label="Product Variants">
                      <input
                        placeholder="e.g. 1 kg, 5 kg, 10 kg"
                        value={p.variants}
                        onChange={(e) => change(p.id, 'variants', e.target.value)}
                        className={inputStyle}
                      />
                    </Field>
                  </div>
                </div>
              </article>
            ); })}
          </div>

          <datalist id="biocart-units">
            <option value="g" />
            <option value="kg" />
            <option value="ml" />
            <option value="L" />
            <option value="pcs" />
            <option value="pack" />
          </datalist>

          <div className="flex flex-col sm:flex-row justify-between gap-3">
            <button
              type="button"
              disabled={items.length >= MAX_BATCH}
              onClick={() => { setItems((old) => (old.length >= MAX_BATCH ? old : [...old, newProduct()])); setPage(Math.floor(items.length / PAGE_SIZE)); }}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 border border-emerald-700 text-emerald-800 hover:bg-emerald-50 font-bold rounded-xl disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Product
            </button>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  persist();
                  void save(false);
                }}
                className="px-5 py-3 border border-slate-300 hover:bg-slate-50 rounded-xl text-slate-700 font-bold disabled:opacity-50 cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={openConfirmation}
                className="px-5 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Submit Catalog ({items.length})
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            Submitted products enter PENDING REVIEW and never appear in the public BioCart store until an authorized administrator approves and publishes them.
          </p>
        </div>
      )}

      {/* Submission Confirmation Summary Modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Catalog Submission"
        >
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileCheck2 className="w-5 h-5 text-emerald-700" />
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Confirm Catalog Submission</h2>
                  <p className="text-xs text-slate-500">
                    Batch {batchId.slice(0, 12)} · {items.length} product(s) · Initial status: PENDING REVIEW
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                aria-label="Close confirmation"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="p-6 overflow-y-auto space-y-3">
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-950">
                Please verify your product details and pricing below. Submitted products remain private until BioCart Admin reviews, approves, and publishes them.
              </div>
              {items.map((p, idx) => (
                <div
                  key={p.id}
                  className="flex items-center gap-4 p-3 rounded-2xl border border-slate-200 bg-slate-50/70"
                >
                  <SecureStorageImage
                    storagePath={p.image}
                    alt={p.name}
                    className="w-16 h-16 rounded-xl object-cover bg-white border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-sm text-slate-900 truncate">
                      {idx + 1}. {p.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {p.category}
                      {p.weight ? ` · ${p.weight} ${p.unit || ''}` : ''}
                      {p.stockQuantity !== '' ? ` · Stock: ${p.stockQuantity}` : ''}
                    </p>
                    <p className="text-xs font-semibold text-slate-800 mt-1">
                      Original Price ₹{p.originalPrice} · MRP ₹{p.mrp} · BioCart Selling Price ₹{p.price}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <footer className="px-6 py-4 border-t border-slate-200 flex flex-wrap justify-end gap-3 bg-slate-50">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold cursor-pointer"
              >
                Back to Edit
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(true)}
                className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Confirm & Submit Catalog
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* View Submission Details Modal (Phase 2) */}
      {viewingRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Submission Details"
        >
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{viewingRow.name || 'Untitled submission'}</h2>
                <p className="text-xs text-slate-500 font-mono">
                  Submission {viewingRow.id} · Batch {viewingRow.batchId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingRow(null)}
                aria-label="Close submission details"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="p-6 overflow-y-auto space-y-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    STATUS_STYLE[viewingRow.status] || STATUS_STYLE.DRAFT
                  }`}
                >
                  {String(viewingRow.status || 'DRAFT').replaceAll('_', ' ')}
                </span>
                <span className="text-xs text-slate-500">
                  Submitted: {viewingRow.submittedAt ? new Date(viewingRow.submittedAt).toLocaleString('en-IN') : 'Not submitted'}
                </span>
                <span className="text-xs text-slate-500">
                  · Last Updated: {viewingRow.updatedAt ? new Date(viewingRow.updatedAt).toLocaleString('en-IN') : '—'}
                </span>
              </div>

              {viewingRow.adminFeedback && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-amber-950">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-800">Admin Feedback</p>
                  <p className="mt-1">{viewingRow.adminFeedback}</p>
                </div>
              )}

              <div className="grid sm:grid-cols-[180px_1fr] gap-4">
                <SecureStorageImage
                  storagePath={viewingRow.image}
                  alt={viewingRow.name}
                  className="w-full aspect-square rounded-2xl object-cover bg-slate-100 border border-slate-200"
                />
                <div className="space-y-2">
                  <p>
                    <strong className="text-slate-600">Category:</strong> {viewingRow.category || '—'}
                  </p>
                  <p>
                    <strong className="text-slate-600">Original Price:</strong> ₹{viewingRow.originalPrice || 0}
                  </p>
                  <p>
                    <strong className="text-slate-600">MRP:</strong> ₹{viewingRow.mrp || 0}
                  </p>
                  <p>
                    <strong className="text-slate-600">BioCart Selling Price:</strong> ₹{viewingRow.price || 0}
                  </p>
                  <p>
                    <strong className="text-slate-600">Quantity:</strong>{' '}
                    {viewingRow.weight ? `${viewingRow.weight} ${viewingRow.unit || ''}` : '—'}
                  </p>
                  <p>
                    <strong className="text-slate-600">Stock Quantity:</strong> {viewingRow.stockQuantity ?? 0}
                  </p>
                  <p>
                    <strong className="text-slate-600">Variants:</strong>{' '}
                    {Array.isArray(viewingRow.variants) && viewingRow.variants.length
                      ? viewingRow.variants.join(', ')
                      : '—'}
                  </p>
                </div>
              </div>

              <div>
                <p className="font-semibold text-slate-700 mb-1">Description</p>
                <p className="text-slate-600 whitespace-pre-line bg-slate-50 rounded-xl p-3 border border-slate-200">
                  {viewingRow.description || '—'}
                </p>
              </div>

              {Array.isArray(viewingRow.images) && viewingRow.images.length > 0 && (
                <div>
                  <p className="font-semibold text-slate-700 mb-2">Additional Images</p>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {viewingRow.images.map((path: string, idx: number) => (
                      <SecureStorageImage
                        key={path + idx}
                        storagePath={path}
                        alt={`Additional ${idx + 1}`}
                        className="aspect-square rounded-lg object-cover border border-slate-200 bg-slate-50"
                      />
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(viewingRow.revisionHistory) && viewingRow.revisionHistory.length > 0 && (
                <div>
                  <p className="font-semibold text-slate-700 mb-2">
                    Revision History ({viewingRow.revisionHistory.length})
                  </p>
                  <div className="space-y-2">
                    {viewingRow.revisionHistory.map((rev: any, idx: number) => (
                      <div key={idx} className="rounded-xl border border-slate-200 p-3 text-xs bg-slate-50">
                        <p className="font-semibold text-slate-800">
                          Revision {idx + 1} · {rev.updatedAt ? new Date(rev.updatedAt).toLocaleString('en-IN') : '—'}
                        </p>
                        <p className="text-slate-600 mt-0.5">
                          {rev.name} · Original ₹{rev.originalPrice} · MRP ₹{rev.mrp} · Selling ₹{rev.price}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <footer className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              {viewingRow.status === 'REVISION_REQUIRED' && (
                <button
                  type="button"
                  onClick={() => {
                    const row = viewingRow;
                    setViewingRow(null);
                    loadSubmissionsIntoEditor([row]);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-sm font-bold cursor-pointer"
                >
                  Edit and Resubmit
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewingRow(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold cursor-pointer"
              >
                Close
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
};

const inputStyle =
  'w-full mt-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600';

function Field({
  label,
  required,
  className = '',
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block text-sm font-semibold text-slate-700 ${className}`}>
      {label}
      {required && <span className="text-rose-600 ml-1">*</span>}
      {children}
    </label>
  );
}
