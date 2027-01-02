import React, { useEffect, useState } from 'react';
import { LayoutGrid, Package, RotateCcw, User, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useShopCategories } from '../../hooks/useShopCategories';
import { SHOP_GROUPS, shopGroupOf } from '../../data/categoryCatalog';
import { opensAdminConsole } from '../../utils/authz';
import { optimizedImage } from '../../utils/optimizedImage';

/** Phone only: the four things a returning shopper needs, always within reach of the thumb. */
export const StoreBottomBar: React.FC = () => {
  const { user, currentTab, subView, setTab, setSubView, setAuthModalOpen, setSelectedCategory, selectedCategory, setSearchQuery, isCartOpen } = useApp();
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (!sheet) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setSheet(false);
    document.addEventListener('keydown', close);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', close); document.body.style.overflow = ''; };
  }, [sheet]);
  if (isCartOpen) return null;

  const openDashboard = (tab: string) => {
    if (!user) { setAuthModalOpen(true); return; }
    setSubView('dashboard');
    window.location.hash = `dashboard?tab=${tab}`;
  };
  const buyAgain = () => {
    if (!user) { setAuthModalOpen(true); return; }
    setSearchQuery(''); setSelectedCategory('All'); setTab('home');
    let tries = 0;
    const find = () => {
      const row = document.getElementById('buy-again');
      if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else if (tries++ < 12) setTimeout(find, 250);
      else openDashboard('orders');
    };
    setTimeout(find, 350);
  };
  const account = () => {
    if (!user) setAuthModalOpen(true);
    else if (opensAdminConsole(user.role)) setSubView('admin');
    else if (user.role === 'vendor') setSubView('vendor');
    else setSubView('dashboard');
  };
  const items = [
    { label: 'Categories', icon: LayoutGrid, run: () => setSheet((v) => !v), on: sheet },
    { label: 'Buy again', icon: RotateCcw, run: buyAgain, on: false },
    { label: 'Orders', icon: Package, run: () => openDashboard('orders'), on: false },
    { label: user ? 'Account' : 'Sign in', icon: User, run: account, on: subView === 'dashboard' },
  ];
  const pick = (name: string) => { setSheet(false); setSearchQuery(''); setSelectedCategory(name); if (currentTab !== 'home' && currentTab !== 'shop' || subView) setTab('shop'); window.scrollTo({ top: 0 }); };

  return (
    <>
      {sheet && <CategorySheet selected={selectedCategory} onPick={pick} onClose={() => setSheet(false)} />}
      <nav aria-label="Shop" id="store-bottom-bar" className="md:hidden print:hidden fixed inset-x-0 bottom-0 z-40 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
        <ul className="grid grid-cols-4">
          {items.map((it) => (
            <li key={it.label}>
              <button type="button" onClick={it.run} className={`w-full h-14 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${it.on ? 'text-[#004643]' : 'text-slate-600'}`}>
                <it.icon className="w-5 h-5" />
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
};

const CategorySheet: React.FC<{ selected: string; onPick: (name: string) => void; onClose: () => void }> = ({ selected, onPick, onClose }) => {
  const { categories } = useShopCategories();
  return (
    <div className="md:hidden fixed inset-0 z-40 bg-black/40" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Categories" onClick={(e) => e.stopPropagation()} className="absolute inset-x-0 bottom-14 max-h-[70vh] overflow-y-auto bg-white rounded-t-2xl p-4 pb-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Categories</h2>
          <button type="button" aria-label="Close categories" onClick={onClose} className="w-10 h-10 -mr-2 flex items-center justify-center text-slate-600 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <button type="button" onClick={() => onPick('All')} className={`w-full h-11 rounded-xl border text-sm font-semibold cursor-pointer ${selected === 'All' ? 'border-[#004643] text-[#004643] bg-emerald-50' : 'border-slate-200 text-slate-800'}`}>All products</button>
        {SHOP_GROUPS.map((g) => {
          const list = categories.filter((c) => shopGroupOf(c) === g.id);
          return list.length ? (
            <div key={g.id} className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-600">{g.label}</h3>
              <div className="grid grid-cols-3 gap-2">
                {list.map((c) => (
                  <button key={c.id} type="button" onClick={() => onPick(c.name)} className={`rounded-xl border p-2 flex flex-col items-center gap-1.5 text-center text-xs font-medium text-slate-800 cursor-pointer ${selected === c.name ? 'border-[#004643] bg-emerald-50' : 'border-slate-200'}`}>
                    <img src={optimizedImage(c.image || '')} alt="" className="w-14 h-14 rounded-lg object-cover bg-slate-100" />
                    <span className="line-clamp-2 leading-tight">{c.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
};
