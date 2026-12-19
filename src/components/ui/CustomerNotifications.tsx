import React, { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, updateDoc, where } from 'firebase/firestore';
import { Bell, CheckCheck } from 'lucide-react';
import { db } from '../../config/firebase';

type Note = { id: string; title?: string; message?: string; createdAt?: string; read?: boolean; orderId?: string };

/**
 * Live order updates for the signed-in customer (written only by the server, one per event).
 * Uses the existing notifications (userId, createdAt desc) index; customers can only mark them read.
 */
export const CustomerNotifications: React.FC<{ uid: string; onOpenOrder?: (orderId: string) => void }> = ({ uid, onOpenOrder }) => {
  const [items, setItems] = useState<Note[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'notifications'), where('userId', '==', uid), orderBy('createdAt', 'desc'), limit(20));
    return onSnapshot(
      q,
      (snap) => { setItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))); setError(''); },
      () => setError('Order updates could not be loaded right now. Please refresh in a moment.')
    );
  }, [uid]);

  const unread = items.filter((n) => !n.read);
  const markRead = (ids: string[]) =>
    Promise.all(ids.map((id) => updateDoc(doc(db, 'notifications', id), { read: true }).catch(() => undefined)));

  if (!items.length && !error) return null;

  return (
    <section className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3" aria-labelledby="customer-updates-title">
      <div className="flex items-center justify-between gap-2">
        <h4 id="customer-updates-title" className="font-bold text-slate-900 flex items-center gap-2">
          <Bell className="w-4 h-4 text-emerald-700" /> Order updates
          {unread.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[11px] font-bold">{unread.length} new</span>
          )}
        </h4>
        {unread.length > 0 && (
          <button type="button" onClick={() => void markRead(unread.map((n) => n.id))}
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline cursor-pointer">
            <CheckCheck className="w-3.5 h-3.5" /> Mark all read
          </button>
        )}
      </div>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <ul className="space-y-2 max-h-72 overflow-y-auto">
        {items.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => { if (!n.read) void markRead([n.id]); if (n.orderId && onOpenOrder) onOpenOrder(n.orderId); }}
              className={`w-full text-left rounded-xl border p-3 cursor-pointer ${n.read ? 'bg-white border-slate-200' : 'bg-emerald-50 border-emerald-200'}`}
            >
              <p className="text-sm font-semibold text-slate-900">{n.title}</p>
              <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
              {n.createdAt && <p className="text-[11px] text-slate-400 mt-1">{new Date(n.createdAt).toLocaleString('en-IN')}</p>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
