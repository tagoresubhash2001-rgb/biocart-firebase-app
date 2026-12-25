import React, { useState, useEffect } from 'react';
import { collection, deleteDoc, doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { AdminService } from '../../services/AdminService';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../context/AppContext';
import { STAR_MEANING, STAR_REASONS } from '../../constants/reviewReasons';
import { Star, Eye, EyeOff, Trash2, Filter, Pencil, Save, X } from 'lucide-react';

type Rev = {
  id: string; kind?: string; orderId?: string; productId?: string | null; productName?: string; user?: string; userId?: string;
  rating: number; reasons?: string[]; comment?: string; photos?: string[]; status?: string; date?: string; createdAt?: string; editedByAdmin?: boolean;
};

/**
 * Review moderation. Reviews come only from verified buyers after delivery (submitProductReview).
 * Admin can edit the text / stars, hide or show, or delete. Vendors have no access.
 * Product ratings recompute automatically on every change (onReviewWritten).
 */
export const AdminReviews: React.FC = () => {
  const { userProfile } = useAuth();
  const { addToast } = useApp();
  const [reviews, setReviews] = useState<Rev[]>([]);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ rating: number; comment: string; reasons: string[] }>({ rating: 5, comment: '', reasons: [] });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => onSnapshot(collection(db, 'reviews'), (s) => {
    setReviews(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))
      .sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))));
  }, () => setReviews([])), []);

  const actor = { id: userProfile?.uid || 'admin', email: userProfile?.email || '' };
  const log = (action: string, id: string) => AdminService.logAuditAction(actor.id, actor.email, action, 'review', id).catch(() => undefined);

  const setStatus = async (r: Rev, status: 'published' | 'hidden') => {
    try {
      await updateDoc(doc(db, 'reviews', r.id), { status, moderatedBy: actor.id, moderatedAt: new Date().toISOString() });
      await log(`Review ${r.id} ${status === 'hidden' ? 'hidden' : 'shown'}`, r.id);
      addToast(status === 'hidden' ? 'Review hidden from customers.' : 'Review is visible again.', 'success');
    } catch (e: any) { addToast(e?.message || 'Could not change the review.', 'warning'); }
  };

  const saveEdit = async (r: Rev) => {
    if (!(draft.rating >= 1 && draft.rating <= 5)) return;
    try {
      await updateDoc(doc(db, 'reviews', r.id), {
        rating: draft.rating, ratingMeaning: STAR_MEANING[draft.rating], comment: draft.comment.trim().slice(0, 1000),
        reasons: draft.reasons.filter((x) => STAR_REASONS[draft.rating].includes(x)),
        editedByAdmin: true, moderatedBy: actor.id, moderatedAt: new Date().toISOString(),
      });
      await log(`Edited review ${r.id}`, r.id);
      setEditing(null);
      addToast('Review updated.', 'success');
    } catch (e: any) { addToast(e?.message || 'Could not save the review.', 'warning'); }
  };

  const remove = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'reviews', id));
      await log(`Deleted review ${id}`, id);
      setConfirmDelete(null);
      addToast('Review deleted.', 'info');
    } catch (e: any) { addToast(e?.message || 'Could not delete the review.', 'warning'); }
  };

  const visible = reviews.filter((r) => filterStatus === 'all' || (r.status || 'published') === filterStatus);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Star className="w-5 h-5 text-amber-400 fill-amber-400" /> Customer Reviews
          </h1>
          <p className="text-xs text-[#777777]">Only buyers whose items were delivered can review. You can edit, hide or delete any review; sellers cannot.</p>
        </div>
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-[#777777]" />
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-700">
            <option value="all">All ({reviews.length})</option>
            <option value="published">Shown to customers</option>
            <option value="hidden">Hidden</option>
          </select>
        </div>
      </div>

      <div className="space-y-3">
        {visible.length ? visible.map((r) => (
          <div key={r.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3" data-testid={`admin-review-${r.id}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-xs">{r.user || 'Customer'}</h3>
                <p className="text-[11px] text-[#777777]">
                  {r.kind === 'order' ? `Whole order ${r.orderId}` : `${r.productName || r.productId} · order ${r.orderId || '—'}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex text-amber-400">
                  {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={`w-3.5 h-3.5 ${n <= r.rating ? 'fill-amber-400' : 'text-slate-300'}`} />)}
                </div>
                <span className="text-[10px] text-[#777777] font-mono">{r.date || String(r.createdAt || '').slice(0, 10)}</span>
              </div>
            </div>

            {editing === r.id ? (
              <div className="space-y-2">
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setDraft((d) => ({ ...d, rating: n }))} aria-label={`${n} stars`}>
                      <Star className={`w-5 h-5 ${n <= draft.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                    </button>
                  ))}
                  <span className="text-xs font-bold text-amber-700 ml-2">{STAR_MEANING[draft.rating]}</span>
                </div>
                <div className="flex gap-2">
                  {STAR_REASONS[draft.rating].map((x) => (
                    <button key={x} type="button" onClick={() => setDraft((d) => ({ ...d, reasons: d.reasons.includes(x) ? d.reasons.filter((y) => y !== x) : [...d.reasons, x] }))}
                      className={`px-2 py-1 rounded-full text-[11px] border ${draft.reasons.includes(x) ? 'bg-amber-500 text-white border-amber-500' : 'border-slate-300 text-slate-600'}`}>{x}</button>
                  ))}
                </div>
                <textarea value={draft.comment} onChange={(e) => setDraft((d) => ({ ...d, comment: e.target.value }))} rows={3} className="w-full text-xs border border-slate-200 rounded-xl p-2" />
                <div className="flex justify-end gap-2">
                  <button onClick={() => setEditing(null)} className="px-3 py-1 text-xs rounded-lg border border-slate-200 inline-flex items-center gap-1"><X className="w-3.5 h-3.5" />Cancel</button>
                  <button onClick={() => saveEdit(r)} className="px-3 py-1 text-xs rounded-lg bg-emerald-600 text-white inline-flex items-center gap-1"><Save className="w-3.5 h-3.5" />Save</button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">{STAR_MEANING[r.rating]}</span>
                  {(r.reasons || []).map((x) => <span key={x} className="text-[10px] border border-slate-200 px-2 py-0.5 rounded-full text-slate-600">{x}</span>)}
                  {r.editedByAdmin && <span className="text-[10px] text-slate-400">edited by admin</span>}
                </div>
                {r.comment && <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">{r.comment}</p>}
                {(r.photos || []).length > 0 && (
                  <div className="flex gap-2">{(r.photos || []).map((p, i) => <a key={i} href={p} target="_blank" rel="noopener noreferrer"><img src={p} alt="" className="w-14 h-14 rounded-lg object-cover border border-slate-200" /></a>)}</div>
                )}
              </>
            )}

            <div className="flex items-center justify-between pt-2">
              <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${(r.status || 'published') === 'published' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'}`}>
                {(r.status || 'published') === 'published' ? 'Shown' : r.status}
              </span>
              <div className="flex items-center gap-2">
                <button data-need="edit" onClick={() => { setEditing(r.id); setDraft({ rating: r.rating, comment: r.comment || '', reasons: r.reasons || [] }); }} className="px-3 py-1 rounded-lg text-xs border border-slate-200 inline-flex items-center gap-1"><Pencil className="w-3.5 h-3.5" />Edit</button>
                {(r.status || 'published') === 'published'
                  ? <button data-need="edit" onClick={() => setStatus(r, 'hidden')} className="px-3 py-1 rounded-lg text-xs bg-slate-100 inline-flex items-center gap-1"><EyeOff className="w-3.5 h-3.5" />Hide</button>
                  : <button data-need="edit" onClick={() => setStatus(r, 'published')} className="px-3 py-1 rounded-lg text-xs bg-emerald-600 text-white inline-flex items-center gap-1"><Eye className="w-3.5 h-3.5" />Show</button>}
                {confirmDelete === r.id
                  ? <button onClick={() => remove(r.id)} className="px-3 py-1 rounded-lg text-xs bg-rose-600 text-white">Confirm delete</button>
                  : <button data-need="full" onClick={() => setConfirmDelete(r.id)} className="p-1.5 text-[#777777] hover:text-rose-500 rounded-lg" aria-label="Delete review"><Trash2 className="w-4 h-4" /></button>}
              </div>
            </div>
          </div>
        )) : (
          <div className="p-8 text-center text-[#777777] text-xs bg-white/60 rounded-2xl border border-slate-200">No reviews yet. Reviews appear here after customers rate delivered orders.</div>
        )}
      </div>
    </div>
  );
};
