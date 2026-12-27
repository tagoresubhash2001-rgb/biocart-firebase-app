import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Camera, X } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { compressPhoto } from '../../utils/photo';
import { RETURN_REASONS, RETURN_STATUS, RETURN_WINDOW_DAYS, returnWindowOpen } from '../../constants/returnRequests';

type Toast = (message: string, type?: any) => void;
const names = (parcel: any) => (parcel.items || []).map((it: any) => `${it.name} ×${it.quantity}`).join(', ');

const ReturnForm: React.FC<{ orderId: string; parcel: any; onDone: () => void; toast: Toast }> = ({ orderId, parcel, onDone, toast }) => {
  const [reason, setReason] = useState('');
  const [wants, setWants] = useState<'refund' | 'replacement'>('refund');
  const [details, setDetails] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const addPhotos = async (files: FileList | null) => {
    const next = [...photos];
    for (const file of Array.from(files || [])) {
      if (next.length >= 3) break;
      try { next.push(await compressPhoto(file)); } catch { toast('That photo could not be read.', 'warning'); }
    }
    setPhotos(next);
  };
  const send = async () => {
    if (!reason) { toast('Choose what went wrong.', 'warning'); return; }
    if (!photos.length) { toast('Add at least one photo of the problem.', 'warning'); return; }
    setBusy(true);
    try {
      await httpsCallable(functions, 'requestReturn')({ orderId, vendorId: parcel.id, reason, wants, details, photos });
      toast('Your return request is sent. BioCart will answer soon.', 'success');
      onDone();
    } catch (e: any) {
      toast(e?.message || 'Could not send the request. Please try again.', 'warning');
    } finally { setBusy(false); }
  };

  return (
    <div className="p-4 rounded-2xl border border-slate-300 bg-slate-50 space-y-3" data-testid="return-form">
      <p className="text-sm font-bold">What went wrong?</p>
      <div className="flex flex-wrap gap-2">
        {RETURN_REASONS.map((r) => (
          <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}
            className={`px-3 py-2 rounded-full text-sm font-semibold border cursor-pointer ${reason === r ? 'bg-emerald-700 border-emerald-700 text-white' : 'bg-white border-slate-300 text-slate-700'}`}>{r}</button>
        ))}
      </div>
      <textarea value={details} onChange={(e) => setDetails(e.target.value.slice(0, 1000))} rows={3} aria-label="Tell us more" placeholder="Tell us more (optional)" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white" />
      <div>
        <p className="text-sm font-bold mb-2">Photos of the problem (1 to 3)</p>
        <div className="flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden border border-slate-300">
              <img src={p} alt={`Problem photo ${i + 1}`} className="w-full h-full object-cover" />
              <button type="button" aria-label="Remove photo" onClick={() => setPhotos((x) => x.filter((_, j) => j !== i))} className="absolute top-0.5 right-0.5 bg-black/60 rounded-full p-1 cursor-pointer"><X className="w-3.5 h-3.5 text-white" /></button>
            </div>
          ))}
          {photos.length < 3 && (
            <label className="w-20 h-20 rounded-lg border-2 border-dashed border-slate-400 bg-white flex flex-col items-center justify-center text-slate-600 cursor-pointer">
              <Camera className="w-5 h-5" /><span className="text-xs">Add photo</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => { void addPhotos(e.target.files); e.target.value = ''; }} />
            </label>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        {(['refund', 'replacement'] as const).map((w) => (
          <label key={w} className="inline-flex items-center gap-2 font-semibold cursor-pointer">
            <input type="radio" name={`wants-${parcel.id}`} checked={wants === w} onChange={() => setWants(w)} />
            {w === 'refund' ? 'I want my money back' : 'I want a replacement'}
          </label>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="px-4 py-2 text-sm font-bold text-slate-600 rounded-xl hover:bg-slate-200 cursor-pointer">Cancel</button>
        <button type="button" onClick={send} disabled={busy} className="px-4 py-2 text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-50 cursor-pointer">{busy ? 'Sending…' : 'Send request'}</button>
      </div>
    </div>
  );
};

/** "Problem with your order?" in My Orders: one request per delivered parcel, within the return window. */
export const ReturnRequestPanel: React.FC<{ order: any; uid: string; toast: Toast }> = ({ order, uid, toast }) => {
  const [parcels, setParcels] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const a = onSnapshot(query(collection(db, 'orders', order.id, 'vendor_orders'), where('userId', '==', uid)),
      (s) => setParcels(s.docs.map((d) => ({ ...(d.data() as any), id: d.id }))), () => setParcels([]));
    const b = onSnapshot(query(collection(db, 'return_requests'), where('userId', '==', uid)),
      (s) => setRequests(s.docs.map((d) => d.data() as any).filter((r) => r.orderId === order.id)), () => setRequests([]));
    return () => { a(); b(); };
  }, [order.id, uid]);

  const rows = parcels
    .map((parcel) => ({ parcel, request: requests.find((r) => r.vendorId === parcel.id) }))
    .filter(({ parcel, request }) => request || (parcel.status === 'delivered' && returnWindowOpen(parcel.deliveredAt)));
  if (!rows.length) return null;
  return (
    <div className="pt-3 border-t border-slate-200 space-y-3" data-testid="return-requests">
      <div>
        <h5 className="font-bold text-sm">Problem with your order?</h5>
        <p className="text-sm">Tell us within {RETURN_WINDOW_DAYS} days of delivery, with a photo.</p>
      </div>
      {rows.map(({ parcel, request }) => (
        <div key={parcel.id} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold min-w-0">{names(request || parcel)}</p>
            {request
              ? <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-800 border border-slate-300">{RETURN_STATUS[request.status] || request.status}</span>
              : open !== parcel.id && <button type="button" onClick={() => setOpen(parcel.id)} className="px-4 py-2 text-sm font-bold rounded-xl border border-emerald-700 text-emerald-800 hover:bg-emerald-50 cursor-pointer">Return or replace</button>}
          </div>
          {request?.note && <p className="text-sm">BioCart says: {request.note}</p>}
          {!request && open === parcel.id && <ReturnForm orderId={order.id} parcel={parcel} toast={toast} onDone={() => setOpen(null)} />}
        </div>
      ))}
    </div>
  );
};
