import { PhoneTables } from '../ui/PhoneTables';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import React, { useState, useEffect } from 'react';
import { BioCartLogo } from '../ui/BioCartLogo';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../context/AppContext';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  Wallet,
  Settings,
  Tag,
  LogOut,
  Menu,
  X,
  Upload,
  Bell,
  Printer,
  Smartphone,
  Boxes,
  Undo2,
  Store,
  ClipboardCheck,
  Lock,
  IndianRupee,
} from 'lucide-react';
import { canVendorSell, resolveVendorLifecycle, VENDOR_LIFECYCLE_LABELS } from '../../utils/authz';

export type VendorSection =
  | 'dashboard'
  | 'onboarding'
  | 'onboarding-fee'
  | 'products'
  | 'catalog'
  | 'orders'
  | 'returns'
  | 'inventory'
  | 'coupons'
  | 'wallet'
  | 'notifications'
  | 'print'
  | 'vendor-app'
  | 'store'
  | 'settings';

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

  const lifecycle = resolveVendorLifecycle(vendorData, userProfile);
  const sellingUnlocked = canVendorSell(lifecycle, userProfile);
  const statusMeta = VENDOR_LIFECYCLE_LABELS[lifecycle];

  const displayBusinessName = vendorData?.brandName || vendorData?.storeName || vendorData?.businessName || (userProfile as any)?.businessName || 'BioCart Partner';
  const displayOwnerName = vendorData?.ownerName || (userProfile?.name && !['biocart', 'biocart vendor', 'biocart user'].includes(userProfile.name.toLowerCase()) ? userProfile.name : '');
  const displayLogo = vendorData?.logo || (userProfile as any)?.logoUrl || null;

  const navItems: {
    id: VendorSection;
    label: string;
    icon: React.FC<{ className?: string }>;
    nestedUnderProducts?: boolean;
    badge?: number;
    requiresApproval?: boolean;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    ...(!sellingUnlocked
      ? [{ id: 'onboarding' as VendorSection, label: 'Onboarding & Docs', icon: ClipboardCheck }]
      : []),
    ...(['due', 'paid'].includes(vendorData?.onboardingFee?.status)
      ? [{ id: 'onboarding-fee' as VendorSection, label: 'Onboarding Fee', icon: IndianRupee, badge: vendorData.onboardingFee.status === 'due' ? 1 : 0 }]
      : []),
    { id: 'products', label: 'My Products', icon: Package, requiresApproval: true },
    { id: 'catalog', label: 'Bulk Upload', icon: Upload, nestedUnderProducts: true, requiresApproval: true },
    { id: 'inventory', label: 'Inventory', icon: Boxes, nestedUnderProducts: true, requiresApproval: true },
    { id: 'orders', label: 'My Orders', icon: ShoppingBag, requiresApproval: true },
    { id: 'returns', label: 'Returns', icon: Undo2, requiresApproval: true },
    { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifications },
    { id: 'print', label: 'Print Orders', icon: Printer, requiresApproval: true },
    { id: 'coupons', label: 'Coupons', icon: Tag, requiresApproval: true },
    { id: 'wallet', label: 'Wallet', icon: Wallet },
    { id: 'vendor-app', label: 'Download App', icon: Smartphone },
    { id: 'store', label: 'Store (soon)', icon: Store },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];
  // A rejected seller sees only what they need to apply again: no orders, shipping, wallet or products.
  const visibleNavItems = lifecycle === 'REJECTED'
    ? [
        { id: 'onboarding' as VendorSection, label: 'Apply Again', icon: ClipboardCheck },
        { id: 'notifications' as VendorSection, label: 'Notifications', icon: Bell, badge: unreadNotifications },
      ]
    : navItems;

  return (
    <div className="panel min-h-screen bg-slate-50 flex flex-col md:flex-row">
      <PhoneTables />
      {/* Mobile Top Header */}
      <header className="md:hidden bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-3">
          <BioCartLogo size="sm" showTagline={false} />
          <div className="flex flex-col">
            <span className="text-sm font-bold text-slate-900 truncate max-w-[120px]">
              {displayBusinessName}
            </span>
            <span className="text-[9px] font-mono text-emerald-600 uppercase tracking-wider">Vendor Console</span>
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
        {sellingUnlocked && (
          <button onClick={() => onSectionChange('print')} aria-label="Print orders" className="p-2 rounded-lg text-slate-700 hover:bg-gray-100">
            <Printer className="w-5 h-5" />
          </button>
        )}
        <button onClick={() => onSectionChange('notifications')} aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} new` : ''}`} className="relative p-2 rounded-lg text-slate-700 hover:bg-gray-100">
          <Bell className="w-5 h-5" />
          {unreadNotifications > 0 && <span className="absolute top-0.5 right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-600 !text-white text-[10px] font-bold leading-4 text-center">{unreadNotifications > 9 ? '9+' : unreadNotifications}</span>}
        </button>
        <button
          onClick={() => setIsMobileOpen(!isMobileOpen)}
          aria-label={isMobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          className="p-2 rounded-lg text-slate-700 hover:bg-gray-100 transition-colors"
        >
          {isMobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
        </div>
      </header>

      {/* Backdrop for Mobile */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 md:hidden transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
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
            <div className="flex flex-col min-w-0">
              <span className="truncate leading-tight">{displayBusinessName}</span>
              <span className="text-[10px] font-mono text-emerald-600 uppercase tracking-wider mt-1">Vendor Console</span>
            </div>
          </h1>
          <p className="text-sm text-gray-500 mt-1.5 truncate">{displayOwnerName}</p>
          <span
            className={`inline-block mt-2 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
              statusMeta.tone === 'emerald'
                ? 'bg-emerald-100 text-emerald-800'
                : statusMeta.tone === 'rose'
                ? 'bg-rose-100 text-rose-800'
                : 'bg-amber-100 text-amber-900'
            }`}
          >
            {lifecycle.replaceAll('_', ' ')}
          </span>
        </div>
        <nav className="flex-1 px-4 space-y-1.5 overflow-y-auto">
          {visibleNavItems.map((item: any) => {
            const locked = Boolean(item.requiresApproval && !sellingUnlocked);
            return (
              <button
                key={item.id}
                onClick={() => { onSectionChange(item.id); setIsMobileOpen(false); }}
                className={`w-full flex items-center justify-between gap-2 py-3 rounded-xl transition-all cursor-pointer ${
                  item.nestedUnderProducts ? 'pl-8 pr-4 text-sm' : 'px-4'
                } ${
                  activeSection === item.id
                    ? 'bg-emerald-600 text-white font-semibold shadow-lg shadow-emerald-600/20'
                    : locked
                    ? 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-emerald-50'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <item.icon className={`${item.nestedUnderProducts ? 'w-4 h-4' : 'w-5 h-5'} shrink-0`} />
                  <span className="truncate text-left">{item.label}</span>
                </span>
                {locked ? (
                  <Lock className="w-3.5 h-3.5 shrink-0 opacity-75" />
                ) : typeof item.badge === 'number' && item.badge > 0 ? (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                    activeSection === item.id ? 'bg-white !text-emerald-800' : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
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
            {!sellingUnlocked && (
              <div
                className={`mb-5 rounded-2xl border px-4 py-3.5 text-sm flex flex-wrap items-center justify-between gap-3 ${
                  lifecycle === 'REJECTED' || lifecycle === 'SUSPENDED'
                    ? 'border-rose-200 bg-rose-50 text-rose-950'
                    : 'border-amber-200 bg-amber-50 text-amber-950'
                }`}
                data-testid="vendor-pending-banner"
              >
                <div>
                  <strong>{statusMeta.label}:</strong> {statusMeta.description}
                </div>
                {lifecycle !== 'SUSPENDED' && activeSection !== 'onboarding' && (
                  <button
                    type="button"
                    onClick={() => onSectionChange('onboarding')}
                    className="px-3.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-xs font-bold hover:bg-amber-100 cursor-pointer shrink-0"
                  >
                    {lifecycle === 'REGISTERED' || lifecycle === 'ONBOARDING_INCOMPLETE'
                      ? 'Complete Onboarding'
                      : 'View / Update Onboarding'}
                  </button>
                )}
              </div>
            )}
            {children}
          </div>
        </ErrorBoundary>
      </main>
    </div>
  );
};
