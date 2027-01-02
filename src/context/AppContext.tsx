import React, { createContext, useContext, useState, useEffect } from 'react';
import { Product } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { WishlistService } from '../services/WishlistService';
import { MASTER_CATEGORIES } from '../data/categoryCatalog';
import { categoryBySlug, categoryPath, productIdFromUrl, productPath, slugify } from '../utils/siteUrls';
import { AdminService } from '../services/AdminService';
import { isPubliclyVisible } from '../utils/productVisibility';
import { cartLineKey, sellableSizes, toCartLine } from '../utils/productSizes';
import { opensAdminConsole } from '../utils/authz';

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'info' | 'warning' | 'error';
}

interface AppContextType {
  currentTab: string;
  subView: string | null;
  theme: 'light' | 'dark';
  cart: Product[];
  wishlist: string[];
  user: { 
    uid?: string; 
    name: string; 
    email: string; 
    phone?: string; 
    location?: string; 
    photoURL?: string; 
    role?: string; 
    createdAt?: string; 
    status?: string 
  } | null;
  toasts: ToastMessage[];
  activeProductDetails: Product | null;
  activeBlogSlug: string | null;
  searchQuery: string;
  selectedCategory: string;
  activeOrderTrackId: string | null;
  isCartOpen: boolean;
  isAuthModalOpen: boolean;
  authModalMode: 'login' | 'register' | 'forgot' | 'phone';
  
  setTab: (tab: string, meta?: { blogSlug?: string }) => void;
  setSubView: (view: string | null) => void;
  setActiveBlogSlug: (slug: string | null) => void;

  toggleTheme: () => void;
  /** quiet: the caller shows its own message, e.g. one for a whole bundle */
  addToCart: (product: Product, quantity?: number, size?: string, quiet?: boolean) => void;
  /** lineKey: cartLineKey(item), so two sizes of one product are two lines. */
  updateCartQuantity: (lineKey: string, quantity: number) => void;
  removeFromCart: (lineKey: string) => void;
  clearCart: () => void;
  toggleWishlist: (productId: string) => void;
  login: (email: string, name?: string, password?: string) => void;
  loginWithGoogleProvider: () => void;
  sendPhoneOtp: (phoneNumber: string, containerId?: string) => Promise<any>;
  verifyPhoneOtp: (confirmation: any, otpCode: string) => Promise<void>;
  logout: () => void;
  addToast: (message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
  removeToast: (id: string) => void;
  setActiveProductDetails: (product: Product | null) => void;
  /** The product in the address is still being read. */
  productLoading: boolean;
  setSearchQuery: (query: string) => void;
  setSelectedCategory: (category: string) => void;
  setActiveOrderTrackId: (trackId: string | null) => void;
  setCartOpen: (open: boolean) => void;
  setAuthModalOpen: (open: boolean) => void;
  setAuthModalMode: (mode: 'login' | 'register' | 'forgot' | 'phone') => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    userProfile,
    userRole,
    portalIntent,
    isAuthenticated,
    loginWithEmail,
    registerWithEmail,
    logout: firebaseLogout,
    loginWithGoogle,
    resetPassword,
    sendPhoneOtp,
    verifyPhoneOtp
  } = useAuth();

  const user = React.useMemo(() => {
    if (!isAuthenticated || !userProfile) return null;
    return {
      uid: userProfile.uid,
      name: userProfile.name,
      email: userProfile.email || '',
      phone: userProfile.phone || userProfile.phoneNumber || '',
      location: userProfile.location || '',
      photoURL: userProfile.photoURL || '',
      role: userProfile.role || 'customer',
      customerId: userProfile.customerId || '',
      createdAt: userProfile.createdAt || '',
      status: userProfile.role === 'super_admin' ? 'Super Admin' : (userProfile.role === 'admin' ? 'Admin' : (userProfile.role === 'vendor' ? 'Vendor' : userProfile.role === 'staff' ? 'Staff' : 'Premium Green Member'))
    };
  }, [userProfile, isAuthenticated]);

  const [currentTab, setCurrentTabState] = useState<string>('home');
  const [subView, setSubViewState] = useState<string | null>(null);
  const currentTabRef = React.useRef<string>('home');
  const activeBlogSlugRef = React.useRef<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [cart, setCart] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem('biocart-cart');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [wishlist, setWishlist] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('biocart-wishlist');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Real-time synchronization of Wishlist with Firestore for authenticated users
  useEffect(() => {
    if (!user?.uid) return;
    
    // Subscribe to Firestore wishlist
    const unsub = WishlistService.subscribeToUserWishlist(user.uid, (firestoreIds) => {
      if (firestoreIds && firestoreIds.length > 0) {
        setWishlist((local) => {
          // Merge local and firestore uniquely
          const merged = Array.from(new Set([...firestoreIds, ...local]));
          return merged;
        });
      } else {
        // If firestore is empty but we have local items, backfill firestore
        setWishlist((local) => {
          if (local.length > 0) {
            WishlistService.saveWishlist(user.uid!, local).catch(err => {
              console.warn('Failed to sync initial local wishlist to Firestore:', err);
            });
          }
          return local;
        });
      }
    });

    return () => unsub();
  }, [user?.uid]);

  // Save cart and wishlist to localStorage on updates
  useEffect(() => {
    try {
      localStorage.setItem('biocart-cart', JSON.stringify(cart));
    } catch (e) {
      console.error('Failed to save cart to localStorage', e);
    }
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem('biocart-wishlist', JSON.stringify(wishlist));
      if (user?.uid) {
        WishlistService.saveWishlist(user.uid, wishlist).catch(err => {
          console.warn('Failed to persist wishlist update to Firestore:', err);
        });
      }
    } catch (e) {
      console.error('Failed to save wishlist to localStorage', e);
    }
  }, [wishlist, user?.uid]);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [activeProductDetails, setActiveProductState] = useState<Product | null>(() => {
    try {
      const saved = localStorage.getItem('biocart-active-product');
      const product: Product | null = saved ? JSON.parse(saved) : null;
      // An address that names another product must not show the one opened last time.
      const wanted = productIdFromUrl(window.location.pathname, window.location.search);
      return wanted && product?.id !== wanted ? null : product;
    } catch {
      return null;
    }
  });
  const [productLoading, setProductLoading] = useState(() => !!productIdFromUrl(window.location.pathname, window.location.search));
  const activeProductRef = React.useRef<Product | null>(activeProductDetails);
  const setActiveProductDetails = (product: Product | null) => {
    activeProductRef.current = product;
    setProductLoading(false);
    setActiveProductState(product);
  };

  useEffect(() => {
    try {
      if (activeProductDetails) {
        localStorage.setItem('biocart-active-product', JSON.stringify(activeProductDetails));
      } else {
        localStorage.removeItem('biocart-active-product');
      }
    } catch (e) {
      console.warn('Failed to save active product to localStorage', e);
    }
  }, [activeProductDetails]);

  // Keep the saved cart and the open product in step with the live catalogue: an admin price/stock/
  // image change shows up immediately, and products taken off sale leave the cart with a clear message.
  // (Checkout is priced on the server, so this is about what the customer sees, not what they pay.)
  useEffect(() => {
    let firstSnapshot = true;
    const unsub = AdminService.subscribeToProducts((list) => {
      if (!list.length && firstSnapshot) { firstSnapshot = false; return; } // offline/empty first load: keep the cart as-is
      firstSnapshot = false;
      const byId = new Map(list.map((p) => [p.id, p]));
      const refresh = (item: Product): Product | null => {
        const live = byId.get(item.id);
        if (!live || !isPubliclyVisible(live)) return null;
        // A size that is no longer sold leaves the cart. (Carts saved before sizes had prices get the main size.)
        if (item.cartSize && !sellableSizes(live).includes(item.cartSize)) return null;
        return toCartLine(live, item.quantityInCart || 1, item.cartSize);
      };
      setCart((prev) => {
        if (!prev.length) return prev;
        const removed: string[] = [];
        const next = prev.flatMap((item) => { const r = refresh(item); if (!r) { removed.push(item.name); return []; } return [r]; })
          .reduce<Product[]>((lines, line) => {
            const same = lines.findIndex((l) => cartLineKey(l) === cartLineKey(line));
            if (same < 0) return [...lines, line];
            return lines.map((l, i) => (i === same ? { ...l, quantityInCart: (l.quantityInCart || 0) + (line.quantityInCart || 0) } : l));
          }, []);
        if (removed.length) setTimeout(() => addToast(`${removed.join(', ')} is no longer available and was removed from your cart.`, 'warning'), 0);
        const changed = removed.length > 0 || next.length !== prev.length || next.some((n, i) => n.price !== prev[i]?.price || n.inStock !== prev[i]?.inStock || n.name !== prev[i]?.name || n.cartSize !== prev[i]?.cartSize || n.image !== prev[i]?.image);
        return changed ? next : prev;
      });
      setActiveProductState((cur) => {
        if (!cur) return cur;
        const live = byId.get(cur.id);
        return live ? { ...cur, ...live } : cur;
      });
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategoryState] = useState('All');
  const selectedCategoryRef = React.useRef('All');
  const setSelectedCategory = (category: string) => {
    selectedCategoryRef.current = category || 'All';
    setSelectedCategoryState(category || 'All');
    // On the shop page (the start page) the address follows the chosen category.
    const parts = window.location.pathname.split('/').filter(Boolean);
    const path = categoryPath(category);
    if ((!parts.length || parts[0] === 'shop' || parts[0] === 'category') && window.location.pathname !== path) window.history.pushState(null, '', path);
  };
  const [activeOrderTrackId, setActiveOrderTrackId] = useState<string | null>(null);
  const [activeBlogSlug, setActiveBlogSlug] = useState<string | null>(null);
  const [isCartOpen, setCartOpen] = useState(false);
  const [isAuthModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'forgot' | 'phone'>('login');


  // Theme: BioCart is permanently Light Theme only.
  // Always remove the dark class and reset any stale localStorage preference.
  useEffect(() => {
    // Force light theme unconditionally — remove any stale dark preference
    localStorage.setItem('biocart-theme', 'light');
    localStorage.setItem('biocart-theme-migrated', 'true');
    document.documentElement.classList.remove('dark');
    setTheme('light');

    // Synchronize tab and view with clean path-based URL on load & popstate
    const resolveRouteFromUrl = () => {
      // 1. Migrate legacy hash routes (e.g. /#/terms-of-service or /#about-us) to clean paths
      const rawHash = window.location.hash.replace(/^#\/?/, '');
      if (rawHash) {
        const [hashRoute, hashQuery] = rawHash.split('?');
        const cleanPath = hashRoute === 'home' ? '/' : `/${hashRoute}`;
        const searchSuffix = hashQuery ? `?${hashQuery}` : window.location.search;
        window.history.replaceState(null, '', `${cleanPath}${searchSuffix}`);
      }

      // 2. Read clean pathname
      const pathSegments = window.location.pathname.replace(/^\/+/, '').split('/');
      const pathname = pathSegments[0] || 'home';
      const knownSubViews = ['admin', 'vendor', 'dashboard', 'dealer-portal', 'distributor-portal'];

      if (knownSubViews.includes(pathname)) {
        setSubViewState(pathname);
        activeBlogSlugRef.current = null;
        setActiveBlogSlug(null);
      } else if (pathname === 'blogs' || pathname === 'blog') {
        setSubViewState(null);
        currentTabRef.current = 'blogs';
        setCurrentTabState('blogs');
        if (pathSegments.length > 1 && pathSegments[1]) {
          activeBlogSlugRef.current = pathSegments[1];
          setActiveBlogSlug(pathSegments[1]);
        } else {
          activeBlogSlugRef.current = null;
          setActiveBlogSlug(null);
        }
      } else {
        const productId = productIdFromUrl(window.location.pathname, window.location.search);
        const tab = productId || pathname === 'product' ? 'product-details' : pathname === 'category' ? 'shop' : pathname;
        setSubViewState(null);
        activeBlogSlugRef.current = null;
        setActiveBlogSlug(null);
        currentTabRef.current = tab;
        setCurrentTabState(tab);

        if (tab === 'shop' || tab === 'home') {
          const show = (name: string) => { selectedCategoryRef.current = name; setSelectedCategoryState(name); };
          const slug = pathname === 'category' ? (pathSegments[1] || '').toLowerCase() : slugify(new URLSearchParams(window.location.search).get('category') || '');
          const known = slug ? categoryBySlug(slug, MASTER_CATEGORIES) : undefined;
          show(known?.name || 'All');
          // The shop and the start page are one page now; old /shop links open it.
          const search = new URLSearchParams(window.location.search);
          if (pathname === 'shop' && !search.has('cmsPreview') && (!slug || known)) window.history.replaceState(null, '', categoryPath(known?.name || 'All'));
          if (slug && !known) {
            // A category the admin added
            const unsub = AdminService.subscribeToCategories((list) => {
              if (!list.length) return;
              const path = window.location.pathname;
              const match = categoryBySlug(slug, list);
              if (match && (path === `/category/${slug}` || path === '/shop')) show(match.name);
              setTimeout(() => unsub(), 0);
            });
          }
        }

        // If navigating to product-details with a product query param, hydrate activeProductDetails
        if (tab === 'product-details') {
          if (productId) {
            if (activeProductRef.current?.id !== productId) {
              setActiveProductDetails(null);
              setProductLoading(true);
            }
            const stillWanted = () => productIdFromUrl(window.location.pathname, window.location.search) === productId;
            AdminService.getProductById(productId).then(remoteProd => {
              if (!stillWanted()) return;
              if (remoteProd && isPubliclyVisible(remoteProd)) {
                setActiveProductDetails(remoteProd);
              } else if (import.meta.env.VITE_USE_SEED_FALLBACK === 'true') {
                import('../data/seedData').then(({ SEED_PRODUCTS }) => { const canonicalMatch = SEED_PRODUCTS.find(p => p.id === productId || p.sku === productId); if (canonicalMatch) setActiveProductDetails(canonicalMatch); });
              }
              else setActiveProductDetails(null);
            }).catch(() => {
              if (stillWanted()) setProductLoading(false);
              if (import.meta.env.VITE_USE_SEED_FALLBACK === 'true') {
                import('../data/seedData').then(({ SEED_PRODUCTS }) => { const canonicalMatch = SEED_PRODUCTS.find(p => p.id === productId || p.sku === productId); if (canonicalMatch) setActiveProductDetails(canonicalMatch); });
              }
            });
          }
        }
      }
    };

    resolveRouteFromUrl();
    window.addEventListener('popstate', resolveRouteFromUrl);
    window.addEventListener('hashchange', resolveRouteFromUrl);
    return () => {
      window.removeEventListener('popstate', resolveRouteFromUrl);
      window.removeEventListener('hashchange', resolveRouteFromUrl);
    };
  }, []);

  /** The address of a page of the site; a product and a category have their own. */
  const pathOfTab = (tab: string) => {
    if (tab === 'home' || tab === 'shop') return categoryPath(selectedCategoryRef.current);
    if (tab === 'product-details' && activeProductRef.current) return productPath(activeProductRef.current);
    return `/${tab}`;
  };

  const setTab = (tab: string, meta?: { blogSlug?: string }) => {
    currentTabRef.current = tab;
    setCurrentTabState(tab);
    setSubViewState(null);
    let targetPath = pathOfTab(tab);
    if (tab === 'blogs' && meta?.blogSlug) {
      activeBlogSlugRef.current = meta.blogSlug;
      setActiveBlogSlug(meta.blogSlug);
      targetPath = `/blogs/${meta.blogSlug}`;
    } else if (tab === 'blogs') {
      activeBlogSlugRef.current = null;
      setActiveBlogSlug(null);
      targetPath = '/blogs';
    } else {
      activeBlogSlugRef.current = null;
      setActiveBlogSlug(null);
    }
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const setSubView = (view: string | null) => {
    setSubViewState(view);
    activeBlogSlugRef.current = null;
    setActiveBlogSlug(null);
    if (view) {
      const targetPath = `/${view}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    } else {
      const latestTab = currentTabRef.current;
      const latestSlug = activeBlogSlugRef.current;
      const targetPath = latestTab === 'blogs' && latestSlug ? `/blogs/${latestSlug}` : pathOfTab(latestTab);
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };


  const toggleTheme = () => {
    // BioCart is permanently Light Theme — dark mode is disabled.
    document.documentElement.classList.remove('dark');
    localStorage.setItem('biocart-theme', 'light');
    setTheme('light');
  };

  const addToCart = (product: Product, quantity: number = 1, size?: string, quiet = false) => {
    const line = toCartLine(product, quantity, size);
    const key = cartLineKey(line);
    const inCart = cart.find((item) => cartLineKey(item) === key)?.quantityInCart || 0;
    setCart((prevCart) => {
      const existingItem = prevCart.find((item) => cartLineKey(item) === key);
      if (existingItem) {
        return prevCart.map((item) =>
          cartLineKey(item) === key
            ? { ...item, quantityInCart: (item.quantityInCart || 0) + quantity }
            : item
        );
      }
      return [...prevCart, line];
    });
    if (quiet) return;
    if (inCart > 0) {
      addToast(`Updated quantity of ${line.name} to ${inCart + quantity}`, 'success');
    } else {
      addToast(`Added ${line.name} to your cart`, 'success');
    }
  };

  const updateCartQuantity = (lineKey: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(lineKey);
      return;
    }
    setCart((prevCart) =>
      prevCart.map((item) =>
        cartLineKey(item) === lineKey ? { ...item, quantityInCart: quantity } : item
      )
    );
  };

  const removeFromCart = (lineKey: string) => {
    const item = cart.find((i) => cartLineKey(i) === lineKey);
    if (item) {
      addToast(`Removed ${item.name} from cart`, 'info');
    }
    setCart((prevCart) => prevCart.filter((item) => cartLineKey(item) !== lineKey));
  };

  const clearCart = () => {
    setCart([]);
  };

  const toggleWishlist = (productId: string) => {
    setWishlist((prevWishlist) => {
      const exists = prevWishlist.includes(productId);
      if (exists) {
        addToast('Removed from wishlist', 'info');
        return prevWishlist.filter((id) => id !== productId);
      } else {
        addToast('Added to your wishlist', 'success');
        return [...prevWishlist, productId];
      }
    });
  };

  const login = async (email: string, name: string = '', password?: string) => {
    try {
      if (authModalMode === 'login') {
        if (!password) {
          addToast('Please enter your password', 'warning');
          return;
        }
        await loginWithEmail(email, password, portalIntent);
      } else if (authModalMode === 'register') {
        if (!password) {
          addToast('Please set a secure password', 'warning');
          return;
        }
        await registerWithEmail(email, password, name, undefined, undefined, portalIntent);
      } else if (authModalMode === 'forgot') {
        await resetPassword(email);
      }
      setAuthModalOpen(false);
    } catch (err: any) {
      console.error('Firebase Auth action failed:', err);
    }
  };

  const loginWithGoogleProvider = async () => {
    try {
      await loginWithGoogle(portalIntent);
      setAuthModalOpen(false);
    } catch (err: any) {
      console.error('Firebase Google Auth failed:', err);
    }
  };

  // Automatic authoritative portal redirect right after sign-in completes cleanly
  const prevAuthRef = React.useRef<boolean>(false);
  useEffect(() => {
    if (!isAuthenticated || !userProfile) {
      prevAuthRef.current = isAuthenticated;
      return;
    }
    const justAuthenticated = !prevAuthRef.current;
    prevAuthRef.current = true;
    if (!justAuthenticated) return;
    if (isCartOpen) return;
    if (subView === 'admin' || subView === 'vendor') return;
    if (currentTabRef.current === 'vendor-onboarding') return;

    if (opensAdminConsole(userRole)) {
      setSubView('admin');
    } else if (userRole === 'vendor') {
      setSubView('vendor');
    } else if (userRole === 'customer' && ['customer-login', 'vendor-login', 'admin-login'].includes(currentTabRef.current)) {
      setSubView('dashboard');
    }
  }, [isAuthenticated, userProfile, userRole, isCartOpen, subView]);

  const logout = async () => {
    try {
      await firebaseLogout();
      currentTabRef.current = 'home';
      activeBlogSlugRef.current = null;
      setSubViewState(null);
      setCurrentTabState('home');
      if (window.location.pathname !== '/' || window.location.hash) {
        window.history.pushState(null, '', '/');
      }
    } catch (err: any) {
      console.error('Firebase Logout failed:', err);
    }
  };

  const addToast = (message: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      removeToast(id);
    }, 4000);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <AppContext.Provider
      value={{
        currentTab,
        subView,
        theme,
        cart,
        wishlist,
        user,
        toasts,
        activeProductDetails,
        activeBlogSlug,
        searchQuery,
        selectedCategory,
        activeOrderTrackId,
        isCartOpen,
        isAuthModalOpen,
        authModalMode,
        setTab,
        setSubView,
        setActiveBlogSlug,
        toggleTheme,
        addToCart,
        updateCartQuantity,
        removeFromCart,
        clearCart,
        toggleWishlist,
        login,
        loginWithGoogleProvider,
        sendPhoneOtp,
        verifyPhoneOtp,
        logout,
        addToast,
        removeToast,
        setActiveProductDetails,
        productLoading,
        setSearchQuery,
        setSelectedCategory,
        setActiveOrderTrackId,
        setCartOpen,
        setAuthModalOpen,
        setAuthModalMode,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
