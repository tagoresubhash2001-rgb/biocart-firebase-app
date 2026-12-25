import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ImagePlus, Loader2, Sparkles, X } from 'lucide-react';
import {
  PHOTO_SLOTS, PhotoSlot, ThemeFacts, ThemePhoto,
  isGeneratedImage, isThemedImage, loadThemePhoto, renderThemedImage, themedImageFile,
} from '../../utils/imageTheme';

export interface ProductPhotoThemeHandle {
  /**
   * Uploads the pictures that changed and returns the product's 4 images, cover first. Returns null when
   * nobody touched the photos: leave the product's images as they are. Throws a readable message.
   */
  finalize: () => Promise<string[] | null>;
}

interface Props {
  /** The product's current pictures, cover first. Read once per `resetKey`. */
  images: string[];
  /** Change this when another product is opened. */
  resetKey: string;
  facts: ThemeFacts;
  upload: (file: File, slot: PhotoSlot) => Promise<string>;
  /** How to read an existing picture; private seller uploads need their own way. */
  load?: (src: string) => Promise<Blob>;
  /** Put the theme on the existing pictures straight away (admin review of a seller's own photos). */
  autoApply?: boolean;
  /** Draws a saved picture that has no public address. */
  renderExisting?: (src: string) => React.ReactNode;
  disabled?: boolean;
}

type Slot = { url?: string; photo?: ThemePhoto; keepBackground?: boolean };

const LABELS: Record<PhotoSlot, { title: string; hint: string }> = {
  front: { title: '1. Front', hint: 'Whole pack, from the front' },
  back: { title: '2. Back & label', hint: 'Back side, so the label can be read' },
  closeup: { title: '3. Close-up', hint: 'What is inside. Empty: made from the front photo' },
  details: { title: '4. In use', hint: 'Product being used. Empty: a details card is made' },
};

const fetchImage = async (src: string): Promise<Blob> => {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
};
const slotsFrom = (images: string[]): Slot[] => PHOTO_SLOTS.map((_, i) => ({ url: images.filter(Boolean)[i] }));

/** Four photo boxes. Whatever the seller picks is put on the same BioCart backdrop; every product ends with 4 pictures. */
export const ProductPhotoTheme = forwardRef<ProductPhotoThemeHandle, Props>(
  ({ images, resetKey, facts, upload, load = fetchImage, autoApply = false, renderExisting, disabled = false }, handle) => {
    const [slots, setSlots] = useState<Slot[]>(() => slotsFrom(images));
    const [previews, setPreviews] = useState<Partial<Record<PhotoSlot, string>>>({});
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const generation = useRef(0);
    const openedWith = useRef('');
    const factsKey = JSON.stringify([facts.name, facts.category, facts.vendorName, facts.description]);

    const front = slots[0].photo;
    const touched = slots.some((s) => s.photo) || slots.some((s, i) => (images.filter(Boolean)[i] || undefined) !== s.url);
    // Boxes 3 and 4 without a photo are made from the front photo.
    const isAuto = (i: number) => i >= 2 && !slots[i].photo && !slots[i].url;

    const applyTheme = async (current: Slot[]) => {
      const run = ++generation.current;
      setBusy('Putting the BioCart theme on the photos…');
      setError('');
      try {
        const next = await Promise.all(current.map(async (s): Promise<Slot> => {
          if (!s.url || isThemedImage(s.url)) return s;
          return { photo: await loadThemePhoto(await load(s.url)) };
        }));
        if (run === generation.current) setSlots(next);
      } catch {
        if (run === generation.current) setError('The present photos could not be opened here. Please choose the photos again from your phone or computer.');
      } finally {
        if (run === generation.current) setBusy('');
      }
    };

    useEffect(() => {
      generation.current++;
      openedWith.current = factsKey;
      const initial = slotsFrom(images);
      setSlots(initial);
      setBusy('');
      setError('');
      if (autoApply && initial[0].url && !isThemedImage(initial[0].url)) void applyTheme(initial);
      return () => { generation.current++; };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resetKey]);

    // Live preview; waits a moment while the seller is typing the name or description.
    const { name, category, vendorName, description } = facts;
    useEffect(() => {
      let alive = true;
      const timer = window.setTimeout(async () => {
        const next: Partial<Record<PhotoSlot, string>> = {};
        for (let i = 0; i < PHOTO_SLOTS.length; i++) {
          const s = slots[i];
          const base = s.photo || front;
          if (!base || (!s.photo && !isAuto(i))) continue;
          const canvas = await renderThemedImage(PHOTO_SLOTS[i], s.photo || null, front || base, { name, category, vendorName, description }, s);
          if (!alive) return;
          next[PHOTO_SLOTS[i]] = canvas.toDataURL('image/jpeg', 0.8);
        }
        if (alive) setPreviews(next);
      }, 250);
      return () => { alive = false; window.clearTimeout(timer); };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slots, name, category, vendorName, description]);

    const pick = async (i: number, file?: File) => {
      if (!file) return;
      setError('');
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError('Please choose a JPG, PNG or WebP photo.'); return; }
      if (file.size > 15 * 1024 * 1024) { setError('Photos must be 15 MB or smaller.'); return; }
      const run = ++generation.current;
      setBusy('Preparing the photo…');
      try {
        const photo = await loadThemePhoto(file);
        if (run !== generation.current) return;
        // A new front photo also renews the pictures BioCart made from the old one.
        setSlots((old) => old.map((s, n) => (n === i ? { photo } : i === 0 && isGeneratedImage(s.url) ? {} : s)));
      } catch (e: any) {
        if (run === generation.current) setError(e?.message || 'This photo could not be opened.');
      } finally {
        if (run === generation.current) setBusy('');
      }
    };
    const update = (i: number, slot: Slot) => setSlots((old) => old.map((s, n) => (n === i ? slot : s)));

    useImperativeHandle(handle, () => ({
      finalize: async () => {
        if (busy) throw new Error('Please wait until the photos are ready.');
        // Saving a price or stock change must not depend on photos nobody touched.
        const hasExisting = images.some(Boolean);
        if (!touched && hasExisting) return null;
        if (!slots[0].photo && !slots[0].url) throw new Error('Please add the front photo (box 1).');
        if (!slots[1].photo && !slots[1].url) throw new Error('Please add the back or label photo (box 2).');

        let base = front;
        if (!base && PHOTO_SLOTS.some((_, i) => isAuto(i))) {
          // The saved front picture already carries the backdrop, so it cannot be used to make the others.
          if (isThemedImage(slots[0].url)) throw new Error('Please add photos in boxes 3 and 4, or choose the front photo again so BioCart can make them.');
          try {
            base = await loadThemePhoto(await load(slots[0].url!));
          } catch {
            throw new Error('Please choose the front photo again so BioCart can make the other pictures.');
          }
        }
        const result: string[] = [];
        for (let i = 0; i < PHOTO_SLOTS.length; i++) {
          const s = slots[i];
          if (s.url) { result.push(s.url); continue; }
          const canvas = await renderThemedImage(PHOTO_SLOTS[i], s.photo || null, base || s.photo!, facts, s);
          result.push(await upload(await themedImageFile(canvas, PHOTO_SLOTS[i], !s.photo), PHOTO_SLOTS[i]));
        }
        return result;
      },
    }));

    const canApply = slots.some((s) => s.url && !isThemedImage(s.url));
    return (
      <section className="space-y-3 p-3.5 bg-white border border-slate-200 rounded-2xl" aria-label="Product photos" data-testid="photo-theme">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="max-w-md">
            <p className="text-xs font-bold text-slate-800">Product photos</p>
            <p className="text-[11px] text-slate-600">
              Every product shows 4 pictures in the same BioCart style. Add at least the front and the back. A plain white background gives the best result.
            </p>
          </div>
          {canApply && (
            <button
              type="button"
              disabled={disabled || !!busy}
              onClick={() => void applyTheme(slots)}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 !text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" /> Put theme on these photos
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {PHOTO_SLOTS.map((slot, i) => {
            const s = slots[i];
            const src = s.url || previews[slot];
            const { title, hint } = LABELS[slot];
            return (
              <div key={slot} className="space-y-1.5" data-testid={`photo-slot-${slot}`}>
                <div className="relative">
                  <label
                    className={`block aspect-square rounded-xl overflow-hidden border bg-slate-50 cursor-pointer focus-within:ring-2 focus-within:ring-emerald-500 ${
                      src ? 'border-slate-200' : 'border-dashed border-slate-400'
                    } ${disabled || busy ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    {s.url && renderExisting ? renderExisting(s.url) : src ? (
                      <img src={src} alt={`${title} picture`} referrerPolicy="no-referrer" className="w-full h-full object-contain" />
                    ) : (
                      <span className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 text-center text-[11px] text-slate-600">
                        <ImagePlus className="w-6 h-6 text-emerald-600" />
                        {hint}
                      </span>
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label={`${title}: choose photo`}
                      disabled={disabled || !!busy}
                      className="sr-only"
                      onChange={(e) => { void pick(i, e.target.files?.[0]); e.target.value = ''; }}
                    />
                  </label>
                  {(s.photo || s.url) && !disabled && !busy && (
                    <button
                      type="button"
                      onClick={() => update(i, {})}
                      aria-label={`Remove ${title} photo`}
                      className="absolute top-1.5 right-1.5 p-1.5 rounded-full bg-white border border-slate-300 text-slate-700 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] font-semibold text-slate-800">
                  {slot === 'details' && !s.photo && (isAuto(i) || isGeneratedImage(s.url)) ? '4. Details card' : title}
                </p>
                {src && <p className="text-[11px] text-slate-600">{isAuto(i) ? 'Made by BioCart. Tap to use your own photo.' : 'Tap the picture to change it.'}</p>}
                {s.photo?.cutout && (
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700">
                    <input type="checkbox" checked={!!s.keepBackground} onChange={(e) => update(i, { ...s, keepBackground: e.target.checked })} />
                    Keep my background
                  </label>
                )}
              </div>
            );
          })}
        </div>
        {isGeneratedImage(slots[3].url) && openedWith.current && openedWith.current !== factsKey && (
          <p className="text-[11px] text-slate-700">Picture 4 still shows the old details. Choose the front photo again to renew it.</p>
        )}
        {busy && <p role="status" className="text-xs text-slate-700 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {busy}</p>}
        {error && <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p>}
      </section>
    );
  },
);
ProductPhotoTheme.displayName = 'ProductPhotoTheme';
