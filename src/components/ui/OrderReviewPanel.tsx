import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Star, Camera, X, CheckCircle2 } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { STAR_MEANING, STAR_REASONS } from '../../constants/reviewReasons';

type Item = { productId?: string; id?: string; name: string };
type Existing = { id: string; productId: string | null; orderId: string; rating: number; reasons?: string[]; comment?: string; photos?: string[]; status?: string };

/** Shrinks a photo to at most 1280 px and JPEG, so uploads stay small on slow connections. */
async function compress(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

const Stars: React.FC<{ value: number; onChange?: (n: number) => void; size?: string }> = ({ value, onChange, size = 'w-6 h-6' }) => (
  <div className="flex items-center gap-1" role={onChange ? 'radiogroup' : undefined} aria-label="Star rating">
    {[1, 2, 3, 4, 5].map((n) => (
      <button key={n} type="button" disabled={!onChange} onClick={() => onChange?.(n)} aria-label={`${n} star${n > 1 ? 's' : ''} — ${STAR_MEANING[n]}`}
        className={onChange ? 'cursor-pointer transition-transform hover:scale-110 active:scale-95' : 'cursor-default'} data-testid={onChange ? `star-${n}` : undefined}>
        <Star className={`${size} ${n <= value ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
      </button>
    ))}
  </div>
);

const ReviewForm: React.FC<{ orderId: string; productId: string | null; title: string; existing?: Existing; onDone: () => void; toast: (m: string, t?: any) => void }> = ({ orderId, productId, title, existing, onDone, toast }) => {
  const [rating, setRating] = useState(existing?.rating || 0);
  const [reasons, setReasons] = useState<string[]>(existing?.reasons || []);
  const [text, setText] = useState(existing?.comment || '');
  const [photos, setPhotos] = useState<string[]>(existing?.photos || []);
  const [busy, setBusy] = useState(false);

  const pickStars = (n: number) => { setRating(n); setReasons((r) => r.filter((x) => STAR_REASONS[n].includes(x))); };
  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const next = [...photos];
    for (const f of Array.from(files)) {
      if (next.length >= 3) { toast('You can add up to 3 photos.', 'warning'); break; }
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast('Photos must be JPG, PNG or WebP.', 'warning'); continue; }
      try { next.push(await compress(f)); } catch { toast('That photo could not be read.', 'warning'); }
    }
    setPhotos(next);
  };
  const submit = async () => {
    if (!rating) { toast('Tap the stars to choose a rating.', 'warning'); return; }
    setBusy(true);
    try {
      await httpsCallable(functions, 'submitProductReview')({ orderId, productId, rating, reasons, text, photos });
      toast(existing ? 'Your review is updated. Thank you!' : 'Thank you! Your review is now on the product page.', 'success');
      onDone();
    } catch (e: any) {
      toast(e?.message || 'Could not save your review. Please try again.', 'warning');
    } finally { setBusy(false); }
  };

  return (
    <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-3" data-testid="review-form">
      <p className="text-xs font-bold text-slate-700">{title}</p>
      <div className="flex items-center gap-3 flex-wrap">
        <Stars value={rating} onChange={pickStars} />
        {rating > 0 && <span className="text-sm font-bold text-amber-700">{STAR_MEANING[rating]}</span>}
      </div>
      {rating > 0 && (
        <div className="flex flex-wrap gap-2">
          {STAR_REASONS[rating].map((r) => {
            const on = reasons.includes(r);
            return (
              <button key={r} type="button" onClick={() => setReasons((x) => on ? x.filter((y) => y !== r) : [...x, r])}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${on ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-300 text-slate-700 hover:border-amber-400'}`}
                aria-pressed={on}>{r}</button>
            );
          })}
        </div>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 1000))} rows={3} placeholder="Tell other gardeners about it (optional)"
        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white" />
      <div className="flex items-center gap-2 flex-wrap">
        {photos.map((p, i) => (
          <div key={i} className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-200">
            <img src={p} alt={`Review photo ${i + 1}`} className="w-full h-full object-cover" />
            <button type="button" onClick={() => setPhotos((x) => x.filter((_, j) => j !== i))} className="absolute top-0.5 right-0.5 bg-black/60 rounded-full p-0.5 cursor-pointer" aria-label="Remove photo">
              <X className="w-3 h-3 text-white" />
            </button>
          </div>
        ))}
        {photos.length < 3 && (
          <label className="w-16 h-16 rounded-lg border-2 border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-500 cursor-pointer hover:border-amber-400">
            <Camera className="w-4 h-4" /><span className="text-[10px]">Photo</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
          </label>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="px-4 py-2 text-xs font-bold text-slate-600 rounded-xl hover:bg-slate-100 cursor-pointer">Cancel</button>
        <button type="button" onClick={submit} disabled={busy} className="px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-50 cursor-pointer" data-testid="review-submit">
          {busy ? 'Saving…' : existing ? 'Update review' : 'Post review'}
        </button>
      </div>
    </div>
  );
};

/**
 * "Rate your order" box in My Orders. Shown for every order; reviewing opens once the items are
 * delivered (the server checks this again). One review per product and one for the whole order.
 */
export const OrderReviewPanel: React.FC<{ order: any; uid: string; toast: (m: string, t?: any) => void }> = ({ order, uid, toast }) => {
  const [mine, setMine] = useState<Existing[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const delivered = ['delivered', 'partially_delivered', 'completed'].includes(String(order?.status || '').toLowerCase());

  useEffect(() => {
    if (!uid) return;
    return onSnapshot(query(collection(db, 'reviews'), where('userId', '==', uid)),
      (s) => setMine(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) })).filter((r) => r.orderId === order.id)),
      () => setMine([]));
  }, [uid, order?.id]);

  const items: Item[] = Array.from(new Map((order?.items || []).filter((it: any) => !it.rejected).map((it: any) => [String(it.productId || it.id), it])).values()) as Item[];
  const find = (pid: string | null) => mine.find((r) => (r.productId || null) === pid);

  return (
    <div className="pt-3 border-t border-slate-200 space-y-3" id="order-reviews">
      <h5 className="font-bold text-xs text-slate-700 uppercase tracking-wider">Rate & review</h5>
      {!delivered && <p className="text-xs text-slate-500">You can rate the products after your order is delivered.</p>}
      {[...items.map((it) => ({ key: String(it.productId || it.id), pid: String(it.productId || it.id) as string | null, label: it.name })), { key: '__order', pid: null as string | null, label: 'Whole order (packing, delivery, seller)' }].map(({ key, pid, label }) => {
        const ex = find(pid);
        return (
          <div key={key} className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 truncate">{label}</p>
                {ex && <div className="flex items-center gap-2"><Stars value={ex.rating} size="w-3.5 h-3.5" /><span className="text-[11px] text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />{ex.status === 'hidden' ? 'Hidden by BioCart' : 'Posted'}</span></div>}
              </div>
              {delivered && open !== key && (
                <button type="button" onClick={() => setOpen(key)} className="shrink-0 px-3 py-1.5 text-xs font-bold rounded-xl border border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100 cursor-pointer" data-testid={`review-open-${key}`}>
                  {ex ? 'Edit' : 'Rate'}
                </button>
              )}
            </div>
            {open === key && <ReviewForm orderId={order.id} productId={pid} title={label} existing={ex} onDone={() => setOpen(null)} toast={toast} />}
          </div>
        );
      })}
    </div>
  );
};
