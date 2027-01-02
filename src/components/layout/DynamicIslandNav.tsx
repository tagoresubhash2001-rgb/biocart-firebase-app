import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { Heart, ShoppingBag, User, Menu, X, Search } from 'lucide-react';
import { DeliveryPin } from '../store/DeliveryPin';
import { BioCartLogo } from '../ui/BioCartLogo';
import { opensAdminConsole } from '../../utils/authz';
import { linkProps } from '../../utils/siteUrls';

export const DynamicIslandNav: React.FC = () => {
  const {
    currentTab,
    subView,
    setTab,
    setSubView,
    cart,
    wishlist,
    user,
    setCartOpen,
    setAuthModalOpen,
    searchQuery,
    setSearchQuery,
    selectedCategory,
    setSelectedCategory,
  } = useApp();

  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Use refs to handle scroll state without triggering unnecessary component re-renders
  const scrollRef = useRef({ lastScrolled: false });

  useEffect(() => {
    let ticking = false;

    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentScrollY = window.scrollY;
          const shouldBeScrolled = currentScrollY > 30;
          
          if (shouldBeScrolled !== scrollRef.current.lastScrolled) {
            scrollRef.current.lastScrolled = shouldBeScrolled;
            setIsScrolled(shouldBeScrolled);
          }
          ticking = false;
        });
        ticking = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    // Check initial scroll position immediately
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  const totalCartItems = useMemo(() => {
    return cart.reduce((sum, item) => sum + (item.quantityInCart || 0), 0);
  }, [cart]);

  const navLinks = useMemo(() => [
    { label: 'All products', tab: 'home' as const },
    { label: 'Blogs', tab: 'blogs' as const },
    { label: 'About us', tab: 'about-us' as const },
    { label: 'Contact', tab: 'contact-us' as const },
  ], []);


  // Use stable useCallback for all event handlers to optimize performance and prevent re-renders
  const handleProfileClick = useCallback(() => {
    if (user) {
      if (opensAdminConsole(user.role)) {
        setSubView('admin');
      } else if (user.role === 'vendor') {
        setSubView('vendor');
      } else {
        setSubView('dashboard');
      }
    } else {
      setAuthModalOpen(true);
    }
  }, [user, setSubView, setAuthModalOpen]);

  const handleWishlistClick = useCallback(() => {
    if (user) {
      setSubView('dashboard');
      window.location.hash = 'dashboard?tab=wishlist';
    } else {
      setAuthModalOpen(true);
    }
  }, [user, setSubView, setAuthModalOpen]);

  const handleLogoClick = useCallback(() => {
    setSelectedCategory('All');
    setSearchQuery('');
    setTab('home');
    setSubView(null);
  }, [setTab, setSubView, setSelectedCategory, setSearchQuery]);

  const handleNavLinkClick = useCallback((tab: any) => {
    if (tab === 'home') { setSelectedCategory('All'); setSearchQuery(''); } // the whole shop
    setTab(tab);
    setSubView(null);
  }, [setTab, setSubView, setSelectedCategory, setSearchQuery]);

  const handleCartClick = useCallback(() => {
    setCartOpen(true);
  }, [setCartOpen]);


  const handleToggleMobileMenu = useCallback(() => {
    setIsMobileMenuOpen((prev) => !prev);
  }, []);

  const handleCloseMobileMenu = useCallback(() => {
    setIsMobileMenuOpen(false);
  }, []);

  const handleMobileNavLinkClick = useCallback((tab: any) => {
    handleNavLinkClick(tab);
    setIsMobileMenuOpen(false);
  }, [handleNavLinkClick]);

  const handleMobileProfileClick = useCallback(() => {
    handleProfileClick();
    setIsMobileMenuOpen(false);
  }, [handleProfileClick]);

  const handleMobileCartClick = useCallback(() => {
    setCartOpen(true);
    setIsMobileMenuOpen(false);
  }, [setCartOpen]);

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
    if (selectedCategory !== 'All') setSelectedCategory('All'); // search looks through the whole shop
    if (!['home', 'shop'].includes(currentTab) || subView !== null) setTab('home');
  }, [currentTab, subView, selectedCategory, setTab, setSelectedCategory, setSearchQuery]);

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
  }, [setSearchQuery]);

  return (
    <>
      {/* The island: search is always in it. Clicks beside it reach the page (pointer-events-none). */}
      <header className="fixed top-2.5 md:top-4 inset-x-0 z-40 px-3 md:px-6 pointer-events-none print:hidden" id="dynamic-island-wrapper">
        <nav
          aria-label="Main"
          id="dynamic-island-nav"
          className={`pointer-events-auto mx-auto max-w-7xl h-14 md:h-16 flex items-center gap-2 md:gap-4 rounded-full border border-slate-200 bg-white pl-3 pr-1.5 md:px-6 transition-shadow duration-300 ${isScrolled ? 'shadow-lg' : 'shadow-sm'}`}
        >
          <a {...linkProps('/', handleLogoClick)} aria-label="BioCart, all products" className="shrink-0 flex items-center">
            <img src="/assets/biocart_logo_official.png" alt="" className="md:hidden w-9 h-9 object-contain" />
            <span className="hidden md:block"><BioCartLogo size="sm" showTagline onDesktopOnlyTagline className="scale-95 origin-left" /></span>
          </a>
          <DeliveryPin className="hidden lg:block max-w-[190px]" />

          <form role="search" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }} className="relative flex-1 min-w-0" id="nav-global-search-input">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              type="text"
              enterKeyHint="search"
              value={searchQuery}
              onChange={handleSearchChange}
              placeholder="Search products"
              aria-label="Search products"
              className="w-full h-10 md:h-11 pl-9 pr-10 rounded-full bg-slate-100 border border-transparent text-base md:text-sm text-slate-900 placeholder:text-slate-500 focus:bg-white focus:border-[#004643] focus:outline-none"
            />
            {searchQuery && <button type="button" aria-label="Clear search" onClick={handleClearSearch} className="absolute right-0 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-slate-600 cursor-pointer"><X className="w-4 h-4" /></button>}
          </form>

          <div className="flex items-center shrink-0 md:gap-1" id="nav-action-buttons">
            <button type="button" onClick={handleWishlistClick} id="wishlist-nav-btn" aria-label="Wishlist" className="hidden md:flex relative w-10 h-10 items-center justify-center rounded-full text-slate-800 hover:bg-slate-100 cursor-pointer">
              <Heart className="w-5 h-5" />
              {wishlist.length > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-rose-600 rounded-full" />}
            </button>
            <button type="button" onClick={handleCartClick} id="cart-nav-btn" aria-label={`Cart, ${totalCartItems} items`} className="relative w-10 h-10 flex items-center justify-center rounded-full text-slate-800 hover:bg-slate-100 cursor-pointer">
              <ShoppingBag className="w-5 h-5" />
              {totalCartItems > 0 && <span className="absolute top-0 right-0 min-w-[18px] h-[18px] px-1 rounded-full bg-[#004643] text-white !text-white text-[11px] font-bold flex items-center justify-center">{totalCartItems}</span>}
            </button>
            <button type="button" onClick={handleProfileClick} id="profile-nav-btn" aria-label={user ? 'My account' : 'Sign in'} className="hidden md:flex h-10 px-2.5 items-center gap-1.5 rounded-full text-slate-800 hover:bg-slate-100 cursor-pointer">
              <User className="w-5 h-5" />
              <span className="hidden lg:inline text-sm font-semibold max-w-[90px] truncate">{user ? user.name.split(' ')[0] : 'Sign in'}</span>
            </button>
            <button type="button" onClick={handleToggleMobileMenu} id="mobile-menu-toggle-btn" aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu'} aria-expanded={isMobileMenuOpen} className="md:hidden w-10 h-10 flex items-center justify-center rounded-full text-slate-800 cursor-pointer">
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </nav>
      </header>

      {/* Mobile Menu Backdrop & Drawer */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-30 md:hidden"
            onClick={handleCloseMobileMenu}
            id="mobile-menu-overlay"
          >
            <motion.div
              initial={{ y: -100, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -100, opacity: 0 }}
              className="absolute top-20 left-4 right-4 max-h-[80vh] overflow-y-auto bg-white dark:bg-charcoal-900 rounded-3xl p-6 shadow-2xl border border-black/5 dark:border-white/10 flex flex-col gap-4 z-40"
              onClick={(e) => e.stopPropagation()}
              id="mobile-menu-drawer"
            >
              <div className="flex flex-col gap-2" id="mobile-menu-links">
                {navLinks.map((link) => {
                  const isActive = currentTab === link.tab && subView === null;
                  return (
                    <a
                      key={link.tab}
                      {...linkProps(link.tab === 'home' ? '/' : `/${link.tab}`, () => handleMobileNavLinkClick(link.tab))}
                      className={`w-full text-left py-3 px-4 rounded-xl font-medium text-lg transition-colors ${
                        isActive
                          ? 'bg-nature-50 dark:bg-nature-950/40 text-nature-800 dark:text-nature-400 border-l-4 border-emerald-800'
                          : 'text-charcoal-700 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                      id={`mobile-nav-link-${link.tab}`}
                    >
                      {link.label}
                    </a>
                  );
                })}
              </div>

              <div className="h-[1px] bg-black/10 dark:bg-white/10" />

              <div className="flex flex-wrap gap-2 text-xs" id="mobile-menu-portals">
                <button
                  type="button"
                  onClick={() => { setSubView(null); setTab('vendor-onboarding'); handleCloseMobileMenu(); }}
                  className="px-3 py-2 rounded-xl bg-emerald-50 text-emerald-900 font-semibold cursor-pointer"
                >
                  Vendor Onboarding
                </button>
                <button
                  type="button"
                  onClick={() => { setSubView(null); setTab('vendor-login'); handleCloseMobileMenu(); }}
                  className="px-3 py-2 rounded-xl bg-slate-100 text-slate-800 font-semibold cursor-pointer"
                >
                  Vendor Login
                </button>
                <button
                  type="button"
                  onClick={() => { setSubView(null); setTab('admin-login'); handleCloseMobileMenu(); }}
                  className="px-3 py-2 rounded-xl bg-slate-100 text-slate-800 font-semibold cursor-pointer"
                >
                  Admin Login
                </button>
              </div>



              <div className="grid grid-cols-2 gap-3" id="mobile-menu-quick-actions">
                <button
                  onClick={handleMobileProfileClick}
                  className="flex items-center justify-center gap-2 py-3 bg-black/5 dark:bg-white/5 hover:bg-black/10 rounded-xl font-medium text-sm text-charcoal-800 dark:text-white cursor-pointer"
                  id="mobile-menu-profile"
                >
                  <User className="w-4.5 h-4.5" />
                  <span>{user ? 'Dashboard' : 'Sign In'}</span>
                </button>
                <button
                  onClick={handleMobileCartClick}
                  className="flex items-center justify-center gap-2 py-3 bg-[#004643] hover:bg-[#003532] text-white rounded-xl font-medium text-sm cursor-pointer shadow-sm"
                  id="mobile-menu-cart"
                >
                  <ShoppingBag className="w-4.5 h-4.5 text-white" />
                  <span className="!text-white">Cart ({totalCartItems})</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
