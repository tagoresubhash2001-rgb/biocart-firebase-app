import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { Bell, CheckCheck, ExternalLink, Package, ShoppingBag, Truck, Wallet } from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { VendorSection } from './VendorLayout';
import { BioCartLoader } from '../ui/BioCartLoader';

interface VendorNotificationDoc {
  id: string;
  userId: string;
  vendorId?: string;
  type?: string;
  title?: string;
  message?: string;
  orderId?: string;
  submissionId?: string;
  productId?: string;
  settlementId?: string;
  read?: boolean;
  isRead?: boolean;
  createdAt?: string;
}

interface VendorNotificationsProps {
  onNavigateSection: (sec: VendorSection) => void;
}

export const VendorNotifications: React.FC<VendorNotificationsProps> = ({ onNavigateSection }) => {
  const { firebaseUser } = useAuth();
  const [items, setItems] = useState<VendorNotificationDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseUser?.uid) {
      setLoading(false);
      return;
    }

    const q = query(collection(db, 'notifications'), where('userId', '==', firebaseUser.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) } as VendorNotificationDoc))
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setItems(list);
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err?.message || 'Could not load notifications.');
        setLoading(false);
      }
    );
    return () => unsub();
  }, [firebaseUser?.uid]);

  const markRead = async (n: VendorNotificationDoc) => {
    if (n.read || n.isRead) return;
    await updateDoc(doc(db, 'notifications', n.id), {
      read: true,
      isRead: true,
      readAt: Date.now(),
    });
  };

  const markAllRead = async () => {
    const unread = items.filter((i) => !i.read && !i.isRead);
    await Promise.all(unread.map((u) => markRead(u).catch(() => undefined)));
  };

  const targetFor = (n: VendorNotificationDoc): { label: string; sec: VendorSection } => {
    const t = String(n.type || '');
    if (t.startsWith('catalog_') || n.submissionId) return { label: 'Open Catalog', sec: 'catalog' };
    if (t.includes('stock') || n.productId) return { label: 'Open Products', sec: 'products' };
    if (t.includes('settlement') || t.includes('payout') || n.settlementId) return { label: 'Open Wallet', sec: 'wallet' };
    if (n.orderId || t.includes('order') || t.includes('shipment')) return { label: 'Open Orders', sec: 'orders' };
    return { label: 'Dashboard', sec: 'dashboard' };
  };

  const iconFor = (n: VendorNotificationDoc) => {
    const t = String(n.type || '');
    if (t.includes('settlement') || t.includes('payout')) return <Wallet className="w-4 h-4 text-emerald-600" />;
    if (t.includes('shipment')) return <Truck className="w-4 h-4 text-indigo-600" />;
    if (t.includes('stock') || t.startsWith('catalog_')) return <Package className="w-4 h-4 text-amber-600" />;
    return <ShoppingBag className="w-4 h-4 text-blue-600" />;
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <BioCartLoader message="Loading vendor notifications..." size="md" />
      </div>
    );
  }

  const unreadCount = items.filter((i) => !i.read && !i.isRead).length;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-emerald-600" />
            Vendor Notifications
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Synced in real time across Web Console and Android Vendor APK ({unreadCount} unread).
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            onClick={markAllRead}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <CheckCheck className="w-4 h-4" />
            Mark All Read
          </button>
        )}
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2 shadow-sm">
          <Bell className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-800">No notifications yet</p>
          <p className="text-xs text-slate-500">Order, EKART shipping, inventory, catalog review, and settlement updates will appear here.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((n) => {
            const isRead = Boolean(n.read || n.isRead);
            const target = targetFor(n);
            return (
              <div
                key={n.id}
                className={`p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isRead ? 'bg-white border-slate-200' : 'bg-emerald-50/50 border-emerald-200 shadow-sm'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 shrink-0 mt-0.5">
                    {iconFor(n)}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {!isRead && <span className="w-2 h-2 rounded-full bg-emerald-600" />}
                      <p className="text-sm font-bold text-slate-900">{n.title || 'BioCart Notification'}</p>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{n.message}</p>
                    {n.createdAt && (
                      <p className="text-[11px] font-mono text-slate-400">
                        {new Date(n.createdAt).toLocaleString('en-IN')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  {!isRead && (
                    <button
                      onClick={() => markRead(n)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      Mark Read
                    </button>
                  )}
                  <button
                    onClick={() => {
                      markRead(n).catch(() => undefined);
                      onNavigateSection(target.sec);
                    }}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <span>{target.label}</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default VendorNotifications;
