import { ErrorBoundary } from '../ui/ErrorBoundary';
import React, { useState, useEffect } from 'react';
import { BioCartLogo } from '../ui/BioCartLogo';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../context/AppContext';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { LayoutDashboard, Package, ShoppingBag, Wallet, Settings, Tag, LogOut, Menu, X, Upload, Bell, Smartphone, Boxes, Undo2, Store } from 'lucide-react';

export type VendorSection = 'dashboard' | 'products' | 'catalog' | 'orders' | 'returns' | 'inventory' | 'coupons' | 'wallet' | 'notifications' | 'vendor-app' | 'store' | 'settings';

interface Props {
  activeSection: VendorSection;
  onSectionChange: (section: VendorSection) => void;
  vendorData?: any | null;
  children: React.ReactNode;
}

export const VendorLayout: React.FC<Props> = ({ activeSection, onSectionChange, vendorData, children }) => {
  const { userProfile, firebaseUser, logout } = useAuth();
  const { setTab } = useApp();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    if (!firebaseUser?.uid) {
      setUnreadNotifications(0);
      return;
    }
    const q = query(collection(db, 'notifications'), where('userId', '==', firebaseUser.uid));
    return onSnapshot(
      q,
      (snap) => {
        const unread = snap.docs.filter((d) => !d.data().read && !d.data().isRead).length;
        setUnreadNotifications(unread);
      },
      () => undefined
    );
  }, [firebaseUser?.uid]);

  // Resolved canonical business name and owner name
  const displayBusinessName = vendorData?.storeName || vendorData?.businessName || (userProfile as any)?.businessName || 'BioCart Partner';
  const displayOwnerName = vendorData?.ownerName || (userProfile?.name && !['biocart', 'biocart vendor', 'biocart user'].includes(userProfile.name.toLowerCase()) ? userProfile.name : '');
  const displayLogo = vendorData?.logo || (userProfile as any)?.logoUrl || null;

  const navItems: { id: VendorSection; label: string; icon: React.FC<{ className?: string }>; nestedUnderProducts?: boolean; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'products', label: 'My Products', icon: Package },
    { id: 'catalog', label: 'Bulk Upload', icon: Upload, nestedUnderProducts: true },
    { id: 'inventory', label: 'Inventory', icon: Boxes, nestedUnderProducts: true },
    { id: 'orders', label: 'My Orders', icon: ShoppingBag },
    { id: 'returns', label: 'Returns & Cancellations', icon: Undo2 },
    { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifications },
    { id: 'coupons', label: 'Coupons', icon: Tag },
    { id: 'wallet', label: 'Wallet', icon: Wallet },
    { id: 'vendor-app', label: 'Download App', icon: Smartphone },
    { id: 'store', label: 'Store (Coming Soon)', icon: Store },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="panel min-h-screen bg-slate-50 flex flex-col md:flex-row">
      {/* Mobile Top Header */}
      <header className="md:hidden bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-3">
          <BioCartLogo size="sm" showTagline={false} />
          <div className="flex flex-col">
            <span className="text-sm font-bold text-slate-900 truncate max-w-[160px]">
              {displayBusinessName}
            </span>
            <span className="text-[9px] font-mono text-emerald-600 uppercase tracking-wider">Vendor Console</span>
          </div>
        </div>
        <button
          onClick={() => setIsMobileOpen(!isMobileOpen)}
          aria-label={isMobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          className="p-2 rounded-lg text-slate-700 hover:bg-gray-100 transition-colors"
        >
          {isMobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </header>

      {/* Backdrop for Mobile */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 md:hidden transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Sidebar (Desktop fixed, Mobile sliding drawer) */}
      <aside
        className={`w-64 bg-white border-r border-gray-200 flex flex-col fixed inset-y-0 z-50 transition-transform duration-300 ease-in-out md:translate-x-0 ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="p-6">
          <div className="flex items-center justify-between mb-4">
            <BioCartLogo size="md" showTagline={false} />
            <button
              onClick={() => setIsMobileOpen(false)}
              className="md:hidden p-1.5 rounded-lg text-slate-500 hover:bg-gray-100"
              aria-label="Close sidebar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <h1 className="text-xl font-bold flex items-center gap-2 text-slate-900">
            {displayLogo ? (
              <img src={displayLogo} alt="Vendor Logo" className="w-8 h-8 rounded bg-white object-cover border border-gray-200" />
            ) : null}
            <div className="flex flex-col">
              <span className="truncate leading-tight">{displayBusinessName}</span>
              <span className="text-[10px] font-mono text-emerald-600 uppercase tracking-wider mt-1">Vendor Console</span>
            </div>
          </h1>
          <p className="text-sm text-gray-500 mt-2 truncate">{displayOwnerName}</p>
        </div>
        <nav className="flex-1 px-4 space-y-1.5 overflow-y-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => { onSectionChange(item.id); setIsMobileOpen(false); }}
              className={`w-full flex items-center justify-between gap-2 py-3 rounded-xl transition-all ${
                item.nestedUnderProducts ? 'pl-8 pr-4 text-sm' : 'px-4'
              } ${
                activeSection === item.id ? 'bg-emerald-600 text-white font-semibold shadow-lg shadow-emerald-600/20' : 'text-slate-600 hover:text-slate-900 hover:bg-emerald-50'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <item.icon className={`${item.nestedUnderProducts ? 'w-4 h-4' : 'w-5 h-5'} shrink-0`} />
                <span className="truncate text-left">{item.label}</span>
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                  activeSection === item.id ? 'bg-white text-emerald-700' : 'bg-emerald-100 text-emerald-700'
                }`}>
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="p-4 border-t border-gray-200">
          <button
            onClick={async () => {
              await logout();
              setTab('home');
            }}
            className="w-full flex items-center gap-3 px-4 py-3 text-red-600 hover:bg-red-50 rounded-xl transition-all cursor-pointer"
          >
            <LogOut className="w-5 h-5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 md:ml-64 p-4 md:p-8 overflow-x-hidden">
        <ErrorBoundary>
          <div className="max-w-7xl mx-auto">
            {vendorData?.status === 'pending' && (
              <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="vendor-pending-banner">
                <strong>Your store is waiting for BioCart approval.</strong> You can add products, photos and stock now.
                Customers will see your store, and orders and payouts start, once BioCart approves it.
              </div>
            )}
            {children}
          </div>
        </ErrorBoundary>
      </main>
    </div>
  );
};
