import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { ArrowRight, BadgeCheck, RotateCcw, Search, ShieldCheck, SlidersHorizontal, Truck, X } from 'lucide-react';
import { AboutBrand } from '../components/ui/AboutBrand';
import { useApp } from '../context/AppContext';
import { useHomepageCMS } from '../hooks/useHomepageCMS';
import { fillDelivery, useDeliveryText } from '../hooks/useDeliveryText';
import { usePageCMS } from '../hooks/usePageCMS';
import { useGoTo } from '../hooks/useGoTo';
import { useShopCategories } from '../hooks/useShopCategories';
import { useBuyAgain } from '../hooks/useBuyAgain';
import { rememberStoreSpot, returningCount, useRestoreStoreSpot } from '../hooks/useStoreScroll';
import { FaqBlock, LifestyleBlock, NewsletterBlock, PhilosophyBlock, productsForRow, TestimonialsBlock } from '../components/cms/blocks';
import { CMSSectionBlock } from './GenericCMSPage';
import { ProductCard } from '../components/ui/ProductCard';
import { ProductCardSkeleton } from '../components/ui/ProductCardSkeleton';
import { DeliveryPin } from '../components/store/DeliveryPin';
import { FilterPanel } from '../components/store/FilterPanel';
import { AdminService } from '../services/AdminService';
import { db } from '../config/firebase';
import { matchesCategoryFilter, shopGroupOf } from '../data/categoryCatalog';
import { isHomepageVisible, isProductSoldOut, sortAvailableFirst } from '../utils/productVisibility';
import { applyFilters, brandOf, countFilters, NO_FILTERS, searchProducts, ShopFilters, sorterFor, SORTS } from '../utils/shopFilters';
import { safeHtml } from '../utils/sanitizeHtml';
import { categoryPath, linkProps } from '../utils/siteUrls';
import { optimizedImage } from '../utils/optimizedImage';
import type { Product, Review } from '../types';
import type { PageSection } from '../types/cms';

/** Element names of the standard product rows. */
const ROW_IDS: Record<string, string> = {
  best_sellers: 'best-sellers', new_arrivals: 'new-arrivals', trending: 'trending-now',
  featured: 'home-gardening-essentials', recommended: 'recommended-for-you',
};
/** Sections that sell. The rest of the admin's sections (story, questions, newsletter) follow the product list. */
const SHOPPING = ['hero', 'promotional_ribbon', 'stats', 'category_grid', 'product_carousel', 'product_grid'];
/** Figures the site was first filled with. Nothing backs them, so they are not shown to shoppers. */
const SAMPLE_STATS = ['50K+', '4.8★', '100%', 'India'];
const KITCHEN_BANNER = {
  title: 'Home-style kitchen foods, delivered to your door', subtitle: 'Made in small batches by sellers across Andhra Pradesh and India.',
  imageUrl: '/assets/products/prod_instant_foods.webp', primaryButtonText: 'Shop kitchen', primaryButtonUrl: '#kitchen',
} as Record<string, string>;
const PAGE = 24;
const OFFER_EVERY = 12;

const plain = (s?: string) => String(s || '').replace(/<br\s*\/?>/gi, ' ').trim();

/**
 * The whole shop on one page: categories, one banner, offers, kitchen first, then every product.
 * Choosing a category or typing in the search bar changes the products in place.
 */
export const Home: React.FC = () => {
  const { cms } = useHomepageCMS();
  const deliveryText = useDeliveryText();
  const goTo = useGoTo();
  const {
    user, setTab, setActiveProductDetails, addToCart, setCartOpen, wishlist, toggleWishlist,
    searchQuery, setSearchQuery, selectedCategory, setSelectedCategory,
  } = useApp();
  const { products, allProducts, categories, allCategories, loading } = useShopCategories();
  const { cmsData: homePage, customised } = usePageCMS('home');
  const { cmsData: shopPage, customised: shopCustomised } = usePageCMS('shop-catalog');
  const boughtIds = useBuyAgain(user?.uid);

  const [filters, setFilters] = useState<ShopFilters>(NO_FILTERS);
  const [sortBy, setSortBy] = useState('default');
  const [filterSheet, setFilterSheet] = useState(false);
  const [shown, setShown] = useState(() => Math.max(PAGE, returningCount()));
  const [reviews, setReviews] = useState<Review[]>([]);
  const [ribbons, setRibbons] = useState<any[]>([]);
  const [promos, setPromos] = useState<any[]>([]);
  const [extraBanners, setExtraBanners] = useState<any[]>([]);

  useEffect(() => {
    const byOrder = (a: any, b: any) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0);
    const live = (name: string, keep: (d: any) => boolean, set: (l: any[]) => void) => onSnapshot(
      collection(db, name),
      (snap) => set(snap.docs.map((d) => ({ id: d.id, ...d.data() } as any)).filter((d) => d.active !== false && keep(d)).sort(byOrder)),
      (err) => console.error(`${name} could not be read:`, err),
    );
    const stops = [
      AdminService.subscribeToReviews((list) => setReviews(list.filter((r) => r.status === 'published'))),
      AdminService.subscribeToBanners((list) => setExtraBanners(list.filter((b) => b.active !== false))),
      live('promotion_ribbons', (r) => String(r.text || '').trim() !== '', setRibbons),
      live('product_promotions', (p) => Boolean(p.productId), setPromos),
    ];
    return () => stops.forEach((s) => s());
  }, []);

  const query = searchQuery.trim();
  const narrowed = query !== '' || selectedCategory !== 'All';

  // A new question starts at the top of its answer.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setShown(PAGE); setFilters(NO_FILTERS);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [selectedCategory, query]);
  useRestoreStoreSpot(!loading);

  // ── Products ──
  const inScope = useMemo(() => {
    const inCategory = selectedCategory === 'All' ? products : products.filter((p) => matchesCategoryFilter(p.category || '', selectedCategory, allCategories));
    return searchProducts(inCategory, query);
  }, [products, allCategories, selectedCategory, query]);
  const brands = useMemo(() => [...new Set(inScope.map(brandOf).filter(Boolean))].sort(), [inScope]);
  const results = useMemo(() => {
    const place = new Map(categories.map((c, i) => [c.name.toLowerCase(), i]));
    const rank = (p: Product) => place.get(String(p.category || '').toLowerCase()) ?? 999;
    const normal = query ? undefined : (a: Product, b: Product) =>
      Number(b.isBestSeller === true) - Number(a.isBestSeller === true) || rank(a) - rank(b);
    return sortAvailableFirst(applyFilters(inScope, filters), sorterFor(sortBy) || normal);
  }, [inScope, filters, sortBy, categories, query]);

  const more = useRef<HTMLDivElement>(null);
  const moreLeft = results.length > shown;
  useEffect(() => {
    if (!moreLeft || !more.current) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setShown((n) => n + PAGE); }, { rootMargin: '600px' });
    io.observe(more.current);
    return () => io.disconnect();
  }, [moreLeft, shown]);

  const openProduct = (p: Product) => { rememberStoreSpot(shown); setActiveProductDetails(p); setTab('product-details'); };
  const card = (p: Product) => (
    <ProductCard
      product={p} isWishlisted={wishlist.includes(p.id)} onToggleWishlist={toggleWishlist} onQuickView={openProduct}
      onAddToCart={(x) => addToCart(x, 1)} onBuyNow={(x) => { addToCart(x, 1); setCartOpen(true); }}
    />
  );
  const rail = (id: string, title: string, list: Product[], opts: { tagline?: string; all?: string } = {}) => (list.length === 0 ? null : (
    <section className="max-w-7xl mx-auto px-4 sm:px-6" id={id} aria-label={title}>
      <div className="flex items-end justify-between gap-4 mb-3">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-2xl font-bold text-slate-900">{title}</h2>
          {opts.tagline && <p className="text-sm text-slate-600 line-clamp-1">{opts.tagline}</p>}
        </div>
        {opts.all && (
          <a {...linkProps(categoryPath(opts.all), () => setSelectedCategory(opts.all!))} className="shrink-0 min-h-10 inline-flex items-center gap-1 text-sm font-semibold text-[#004643]">See all <ArrowRight className="w-4 h-4" /></a>
        )}
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 snap-x scroll-px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {list.map((p) => <div key={p.id} className="w-[44vw] max-w-[176px] sm:w-[208px] sm:max-w-none shrink-0 snap-start">{card(p)}</div>)}
      </div>
    </section>
  ));

  const kitchen = categories.filter((c) => shopGroupOf(c) === 'kitchen');
  const ready = useMemo(() => products.filter((p) => isHomepageVisible(p) && !isProductSoldOut(p)), [products]);
  const buyAgain = boughtIds.flatMap((id) => { const p = products.find((x) => x.id === id); return p && !isProductSoldOut(p) ? [p] : []; }).slice(0, 12);

  // ── Banner and offers ──
  const banners = ((cms.heroBanners?.length ? cms.heroBanners : []) as any[]).filter((b) => b.active !== false);
  // The first banner the site was filled with is about gardening. Until an admin changes it, the kitchen one stands there.
  const untouched = !banners[0] || (/photo-1466692476868/.test(banners[0].imageUrl || '') && /Living Earth/.test(banners[0].title || ''));
  const banner = untouched && kitchen.length ? KITCHEN_BANNER : banners[0];
  const offers = useMemo(() => {
    const ribbon = ribbons.map((r) => ({ id: r.id, text: r.text, label: r.campaignLabel || 'Offer', cta: r.linkUrl ? r.ctaText || 'See offer' : '', link: r.linkUrl || '' }));
    // The built-in sample adverts promise discounts nobody set, so only adverts an admin wrote are shown.
    const own = customised ? ((cms.promotionalRibbon?.enabled !== false ? cms.promotionalRibbon?.ads : []) as any[] || []).filter((a) => a.active !== false && !/^ad-\d$/.test(a.id || '')).map((a) => ({ id: a.id, text: a.text, label: a.campaignLabel || 'Offer', cta: a.ctaText || '', link: a.ctaLink || '' })) : [];
    const seen = new Set<string>();
    return fillDelivery([...ribbon, ...own], deliveryText).filter((o) => { const k = String(o.text || '').trim().toLowerCase(); return k && !seen.has(k) && (seen.add(k), true); });
  }, [ribbons, cms, customised, deliveryText]);
  const promoCards = promos.flatMap((pr) => { const product = products.find((p) => p.id === pr.productId); return product ? [{ pr, product }] : []; }).slice(0, 6);
  /** Shown one at a time between the products further down. */
  const between = useMemo(() => {
    const seen = new Set<string>();
    return [...extraBanners, ...(customised ? banners.slice(1) : [])].flatMap((b: any) => {
      const title = plain(b.title || [b.titleLine1, b.titleLine2, b.titleLine3].filter(Boolean).join(' '));
      const image = b.imageUrl || b.image;
      if (!title || !image || seen.has(title)) return [];
      seen.add(title);
      return [{ id: b.id, title, text: plain(b.subtitle), image, cta: b.primaryButtonText || b.ctaText || 'See products', link: b.primaryButtonUrl || b.linkUrl || b.ctaLink || '#shop' }];
    });
  }, [extraBanners, banners, customised]);

  const openLink = (link: string) => {
    const category = /^[#/]*category\/(.+)$/.exec(link)?.[1];
    const match = category && categories.find((c) => categoryPath(c.name) === `/category/${category}`);
    if (link === '#kitchen') document.querySelector('[id^="kitchen-"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else if (match) setSelectedCategory(match.name);
    else if (/^[#/]*(shop|home)?\/?$/.test(link)) document.getElementById('filters-section')?.scrollIntoView({ behavior: 'smooth' });
    else goTo(link);
  };

  const heroSection = loading && untouched ? <div className="max-w-7xl mx-auto px-4 sm:px-6" aria-hidden="true"><div className="rounded-2xl min-h-[200px] sm:min-h-[300px] lg:min-h-[340px] bg-slate-200 animate-pulse" /></div> : banner && (
    <section className="max-w-7xl mx-auto px-4 sm:px-6" id="hero-section">
      <div className="cinematic-hero relative overflow-hidden rounded-2xl min-h-[200px] sm:min-h-[300px] lg:min-h-[340px] flex items-end sm:items-center bg-[#00302E]">
        <img key={banner.imageUrl} src={banner.imageUrl} alt="" fetchPriority="high" onError={(e) => { e.currentTarget.hidden = true; }} className="absolute inset-0 w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t sm:bg-gradient-to-r from-black/80 via-black/50 to-transparent" />
        <div className="relative z-10 p-5 sm:p-10 max-w-xl">
          <h1 className="text-2xl sm:text-4xl font-bold leading-tight text-white" dangerouslySetInnerHTML={{ __html: safeHtml(plain(banner.titleLine1 ? [banner.titleLine1, banner.titleLine2, banner.titleLine3].filter(Boolean).join(' ') : banner.title)) }} />
          {banner.subtitle && <p className="mt-2 text-sm sm:text-base line-clamp-2">{plain(banner.subtitle)}</p>}
          <button type="button" onClick={() => openLink(banner.primaryButtonUrl || '#shop')} className="mt-4 h-11 px-5 rounded-lg bg-white text-[#004643] text-sm font-bold inline-flex items-center gap-2 cursor-pointer">
            {banner.primaryButtonText || 'Shop now'} <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  );

  const offerSection = (offers.length > 0 || promoCards.length > 0) && (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-3" id="shop-offers">
      {offers.length > 0 && (
        <ul className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" id="promotional-ad-ribbon" aria-label="Offers">
          {offers.map((o) => (
            <li key={o.id} className="shrink-0 w-[82%] sm:w-auto sm:max-w-md rounded-xl bg-[#FDFBD4] border border-amber-200 px-4 py-3">
              <p className="text-xs font-semibold text-amber-900">{o.label}</p>
              <p className="text-sm font-semibold text-slate-900">{o.text}</p>
              {o.cta && <button type="button" onClick={() => openLink(o.link)} className="min-h-8 text-sm font-semibold text-[#004643] underline cursor-pointer">{o.cta}</button>}
            </li>
          ))}
        </ul>
      )}
      {promoCards.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" id="home-product-promotions">
          {promoCards.map(({ pr, product }) => (
            <button key={pr.id} id={`home-promo-${pr.id}`} type="button" onClick={() => openProduct(product)} className="text-left flex items-center gap-3 p-3 rounded-xl border border-emerald-200 bg-emerald-50 cursor-pointer">
              <img src={optimizedImage(product.image)} alt="" className="w-20 h-20 object-contain rounded-lg bg-white shrink-0" loading="lazy" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-slate-900 line-clamp-2">{pr.title || product.name}</span>
                {pr.subtitle && <span className="block text-sm text-slate-700 line-clamp-2">{pr.subtitle}</span>}
                <span className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-[#004643]">{pr.ctaLabel || 'See product'} <ArrowRight className="w-4 h-4" /></span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const promises = (sec: PageSection) => {
    const own = ((sec.data?.stats || []) as any[]).filter((s) => s.value && !SAMPLE_STATS.includes(String(s.value).trim()));
    const facts = [
      { icon: Truck, text: deliveryText || 'Delivery charge shown before you pay' },
      { icon: ShieldCheck, text: 'Secure online payment' },
      { icon: RotateCcw, text: 'Damaged parcel? Tell us within 7 days with a photo' },
      { icon: BadgeCheck, text: 'Every seller is checked by BioCart' },
    ];
    return (
      <section className="max-w-7xl mx-auto px-4 sm:px-6" id="stats-section" aria-label="Why shop here">
        <ul className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3 rounded-2xl bg-white border border-slate-200 p-4">
          {facts.map((f) => <li key={f.text} className="flex items-start gap-2.5 text-sm text-slate-800"><f.icon className="w-5 h-5 shrink-0 text-[#004643]" /><span>{f.text}</span></li>)}
          {own.map((s) => <li key={s.label} className="text-sm text-slate-800"><b className="text-slate-900">{s.value}</b> {s.label}</li>)}
        </ul>
      </section>
    );
  };

  // ── The admin's sections ──
  const sections = useMemo(
    () => ((homePage?.sections || []) as PageSection[]).filter((s) => s.enabled).map((s) => (customised || s.type === 'product_carousel' ? s : { ...s, data: {} })),
    [homePage, customised],
  );
  const heroAt = sections.findIndex((s) => s.type === 'hero');
  const heroId = sections[heroAt]?.id;
  const above = sections.slice(0, Math.max(0, heroAt)); // the admin moved these over the banner
  const after = sections.slice(Math.max(0, heroAt));
  const renderSection = (sec: PageSection): React.ReactNode => {
    const data = sec.data || {};
    switch (sec.type) {
      case 'hero': return sec.id === heroId ? heroSection : <CMSSectionBlock section={sec} />;
      case 'promotional_ribbon': return null; // with the offers, under the banner
      case 'category_grid': return null; // the category bar is always on the page
      case 'stats': return promises(sec);
      case 'product_carousel':
      case 'product_grid':
        return rail(`section-${ROW_IDS[data.filterType] || sec.id}`, data.title || 'More products', productsForRow(ready, data.filterType, data.categoryFilter), { tagline: data.tagline });
      case 'brand_philosophy': return <PhilosophyBlock data={{ ...cms.philosophy, ...data }} />;
      case 'lifestyle_bento': return <LifestyleBlock data={{ ...cms.lifestyle, ...data }} />;
      case 'testimonials': return <TestimonialsBlock data={{ ...cms.testimonialsSection, ...data }} hideEmpty />;
      case 'faq': return <FaqBlock data={data} />;
      case 'newsletter': return customised ? <NewsletterBlock data={{ ...cms.newsletter, ...data }} /> : null; // the footer has the same form
      default: return <CMSSectionBlock section={sec} />;
    }
  };
  const render = (list: PageSection[]) => list.map((s) => <React.Fragment key={s.id}>{renderSection(s)}</React.Fragment>);
  const added = shopCustomised ? ((shopPage?.sections || []) as PageSection[]).filter((s) => s.enabled && s.type !== 'hero') : [];

  const current = allCategories.find((c) => c.name === selectedCategory);
  const activeFilters = countFilters(filters);
  const heading = query ? `Results for "${query}"` : selectedCategory !== 'All' ? selectedCategory : 'All products';
  const Heading = narrowed || !banner ? 'h1' : 'h2';

  return (
    <div className="pb-20 md:pb-16" id="home-page">
      {/* Categories: stay under the search bar while the page scrolls */}
      <div className="sticky top-0 z-30 bg-white border-b border-slate-200 pt-[76px] md:pt-[92px]">
        <nav aria-label="Categories" id="shop-categories" className="max-w-7xl mx-auto flex gap-2 overflow-x-auto px-4 sm:px-6 pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {[{ id: 'all', name: 'All', image: '' }, ...categories].map((c) => {
            const on = selectedCategory === c.name;
            return (
              <a
                key={c.id} id={`shop-cat-item-${categoryPath(c.name).split('/').pop() || 'all'}`} aria-current={on ? 'page' : undefined}
                {...linkProps(categoryPath(c.name), () => { setSearchQuery(''); setSelectedCategory(c.name); })}
                className={`shrink-0 h-10 inline-flex items-center gap-2 rounded-full border text-[13px] font-semibold ${c.image ? 'pl-1 pr-3.5' : 'px-4'} ${on ? 'bg-[#004643] border-[#004643] text-white !text-white' : 'bg-white border-slate-200 text-slate-800 hover:border-[#004643]'}`}
              >
                {c.image && <img src={optimizedImage(c.image)} alt="" className="w-8 h-8 rounded-full object-cover bg-slate-100" loading="lazy" />}
                {c.name}
              </a>
            );
          })}
        </nav>
      </div>

      <div className="lg:hidden max-w-7xl mx-auto px-4 sm:px-6 pt-1"><DeliveryPin /></div>
      <div className="space-y-7 sm:space-y-10 pt-1 lg:pt-4">

        {!narrowed && (
          <>
            {render(above)}
            {render(after.filter((s) => s.type === 'hero').slice(0, 1))}
            {offerSection}
            {rail('buy-again', 'Buy again', buyAgain)}
            {kitchen.map((c) => <React.Fragment key={c.id}>{rail(`kitchen-${c.id}`, c.name, ready.filter((p) => matchesCategoryFilter(p.category || '', c.name, allCategories)).slice(0, 12), { tagline: c.description, all: c.name })}</React.Fragment>)}
            {render(after.filter((s) => s.id !== heroId && SHOPPING.includes(s.type)))}
          </>
        )}

        {/* Every product */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 scroll-mt-36" id="filters-section" aria-label={heading}>
          <div className="lg:grid lg:grid-cols-[220px_1fr] lg:gap-8">
            <aside className="hidden lg:block" aria-label="Filters"><div className="sticky top-40"><FilterPanel idPrefix="side" filters={filters} brands={brands} onChange={(f) => { setFilters(f); setShown(PAGE); }} /></div></aside>
            <div id="product-grid-section">
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 mb-4">
                <div className="min-w-0">
                  <Heading className="text-xl sm:text-2xl font-bold text-slate-900 break-words">{heading}</Heading>
                  {!query && selectedCategory !== 'All' && current?.description && <p className="text-sm text-slate-600 max-w-prose">{current.description}</p>}
                  <p className="text-sm text-slate-600" aria-live="polite">{loading ? 'Loading products' : `${results.length} ${results.length === 1 ? 'product' : 'products'}`}</p>
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  <button type="button" onClick={() => setFilterSheet(true)} className="lg:hidden flex-1 sm:flex-none h-11 px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 inline-flex items-center justify-center gap-2 cursor-pointer">
                    <SlidersHorizontal className="w-4 h-4" /> Filter{activeFilters ? ` (${activeFilters})` : ''}
                  </button>
                  <select id="sort-selector" aria-label="Sort products" value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="flex-1 sm:flex-none h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 cursor-pointer">
                    {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </div>
              </div>

              {loading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3" id="products-skeleton-container">{Array.from({ length: 8 }, (_, i) => <ProductCardSkeleton key={i} />)}</div>
              ) : results.length === 0 ? (
                <div className="text-center py-14 px-6 border border-dashed border-slate-300 rounded-2xl" id="empty-results">
                  <Search className="w-8 h-8 text-slate-500 mx-auto" />
                  <p className="mt-3 text-base font-semibold text-slate-900">{query ? `Nothing matches "${query}"` : 'No products here yet'}</p>
                  <p className="text-sm text-slate-600">{activeFilters ? 'Remove a filter to see more.' : 'Try another word, or look through all products.'}</p>
                  <button type="button" onClick={() => { setFilters(NO_FILTERS); if (!activeFilters) { setSearchQuery(''); setSelectedCategory('All'); } }} className="mt-4 h-11 px-5 rounded-lg bg-[#004643] text-white !text-white text-sm font-semibold cursor-pointer">{activeFilters ? 'Clear filters' : 'See all products'}</button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3" id="products-grid-container">
                  {results.slice(0, shown).map((p, i) => {
                    const offer = !narrowed && (i + 1) % OFFER_EVERY === 0 ? between[(i + 1) / OFFER_EVERY - 1] : undefined;
                    return (
                      <React.Fragment key={p.id}>
                        {card(p)}
                        {offer && (
                          <button type="button" onClick={() => openLink(offer.link)} className="col-span-full relative overflow-hidden rounded-2xl min-h-[130px] text-left cursor-pointer bg-[#00302E]">
                            <img src={offer.image} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
                            <span className="absolute inset-0 bg-gradient-to-r from-black/80 to-black/20" />
                            <span className="relative block p-5 max-w-lg">
                              <span className="block text-lg font-bold text-white">{offer.title}</span>
                              {offer.text && <span className="block text-sm text-white/90 line-clamp-2">{offer.text}</span>}
                              <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-white">{offer.cta} <ArrowRight className="w-4 h-4" /></span>
                            </span>
                          </button>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
              {moreLeft && <div ref={more} className="py-6 text-center"><button type="button" onClick={() => setShown((n) => n + PAGE)} className="h-11 px-5 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 cursor-pointer">Show more products</button></div>}
            </div>
          </div>
        </section>

        {!narrowed && (
          <>
            {reviews.length > 0 && (
              <section className="max-w-7xl mx-auto px-4 sm:px-6" id="customer-reviews">
                <h2 className="text-lg sm:text-2xl font-bold text-slate-900 mb-3">{cms.reviewsSection.title}</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {reviews.slice(0, 3).map((r) => (
                    <figure key={r.id} className="p-4 bg-white border border-slate-200 rounded-2xl">
                      <p className="text-amber-600" aria-label={`${r.rating || 5} out of 5`}>{'★'.repeat(r.rating || 5)}</p>
                      <blockquote className="mt-1 text-sm text-slate-800">{r.comment}</blockquote>
                      <figcaption className="mt-2 text-sm font-semibold text-slate-900">{r.reviewerName || r.user}</figcaption>
                    </figure>
                  ))}
                </div>
              </section>
            )}
            {render(after.filter((s) => s.id !== heroId && !SHOPPING.includes(s.type)))}
            {added.map((s) => <CMSSectionBlock key={s.id} section={s} />)}
            <AboutBrand />
          </>
        )}
      </div>

      {filterSheet && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/40" onClick={() => setFilterSheet(false)}>
          <div role="dialog" aria-modal="true" aria-label="Filters" onClick={(e) => e.stopPropagation()} className="absolute inset-x-0 bottom-0 max-h-[85vh] flex flex-col bg-white rounded-t-2xl">
            <button type="button" aria-label="Close filters" onClick={() => setFilterSheet(false)} className="self-end w-11 h-11 mt-1 mr-2 flex items-center justify-center text-slate-600 cursor-pointer"><X className="w-5 h-5" /></button>
            <div className="overflow-y-auto px-5 pb-4 -mt-2"><FilterPanel idPrefix="sheet" filters={filters} brands={brands} onChange={(f) => { setFilters(f); setShown(PAGE); }} /></div>
            <div className="p-4 border-t border-slate-200"><button type="button" onClick={() => setFilterSheet(false)} className="w-full h-12 rounded-lg bg-[#004643] text-white !text-white font-semibold cursor-pointer">Show {results.length} {results.length === 1 ? 'product' : 'products'}</button></div>
          </div>
        </div>
      )}
    </div>
  );
};
