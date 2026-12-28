import React, { useState, useEffect, useMemo } from 'react';
import { AboutBrand } from '../components/ui/AboutBrand';
import { motion } from 'motion/react';
import { useApp } from '../context/AppContext';
import { useHomepageCMS } from '../hooks/useHomepageCMS';
import { fillDelivery, useDeliveryText } from '../hooks/useDeliveryText';
import { usePageCMS } from '../hooks/usePageCMS';
import {
  CategoryGridBlock, FaqBlock, LifestyleBlock, NewsletterBlock, PhilosophyBlock, ProductRowBlock, TestimonialsBlock,
} from '../components/cms/blocks';
import { CMSSectionBlock } from './GenericCMSPage';
import { Product, BannerItem, Review } from '../types';
import type { PageSection } from '../types/cms';
import { AdminService } from '../services/AdminService';
import { ArrowRight, ChevronLeft, ChevronRight as ChevronRightIcon, Globe, Leaf, ShieldCheck, Sparkles, Star } from 'lucide-react';
import { safeHtml } from '../utils/sanitizeHtml';
import { isHomepageVisible } from '../utils/productVisibility';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';

/** Element names of the standard product rows. */
const ROW_IDS: Record<string, string> = {
  best_sellers: 'best-sellers', new_arrivals: 'new-arrivals', trending: 'trending-now',
  featured: 'home-gardening-essentials', recommended: 'recommended-for-you',
};

export const Home: React.FC = () => {
  const { cms } = useHomepageCMS();
  const deliveryText = useDeliveryText();
  const { setTab, setActiveProductDetails } = useApp();
  const { cmsData: homePage, customised } = usePageCMS('home');
  // Once the admin has published the home page, its sections decide what is shown and in which order.
  // Until then the built-in list is used, with any older text saved on the home record.
  const homeSections = useMemo(
    () => ((homePage?.sections || []) as PageSection[])
      .filter((sec) => sec.enabled)
      .map((sec) => (customised || sec.type === 'product_carousel' ? sec : { ...sec, data: {} })),
    [homePage, customised],
  );
  const firstHeroId = homeSections.find((sec) => sec.type === 'hero')?.id;
  const lastTopSection = Math.max(0, ...homeSections.map((sec, i) => (['hero', 'promotional_ribbon'].includes(sec.type) ? i : 0)));

  // Firestore Real-Time State
  const [realtimeProducts, setRealtimeProducts] = useState<Product[]>([]);
  const [realtimeBanners, setRealtimeBanners] = useState<BannerItem[]>([]);
  const [realtimeReviews, setRealtimeReviews] = useState<Review[]>([]);
  const [promoRibbons, setPromoRibbons] = useState<any[]>([]);
  const [productPromos, setProductPromos] = useState<any[]>([]);

  useEffect(() => {
    const unsubProducts = AdminService.subscribeToProducts(
      (list) => setRealtimeProducts(list),
      (err) => console.error('Home products subscription error:', err)
    );
    const unsubBanners = AdminService.subscribeToBanners((list) => {
      setRealtimeBanners(list.filter(b => b.active !== false));
    });
    const unsubReviews = AdminService.subscribeToReviews((list) => setRealtimeReviews(list));
    // Admin → Marketing → Promotional Ribbons / Product Promotions (live)
    const byOrder = (a: any, b: any) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0);
    const unsubRibbons = onSnapshot(
      collection(db, 'promotion_ribbons'),
      (snap) => setPromoRibbons(snap.docs.map((d) => ({ id: d.id, ...d.data() } as any)).filter((r: any) => r.active !== false && String(r.text || '').trim()).sort(byOrder)),
      (err) => console.error('Home ribbons subscription error:', err)
    );
    const unsubPromos = onSnapshot(
      collection(db, 'product_promotions'),
      (snap) => setProductPromos(snap.docs.map((d) => ({ id: d.id, ...d.data() } as any)).filter((p: any) => p.active !== false && p.productId).sort(byOrder)),
      (err) => console.error('Home product promotions subscription error:', err)
    );

    return () => {
      unsubRibbons();
      unsubPromos();
      unsubProducts();
      unsubBanners();
      unsubReviews();
    };
  }, []);

  // Production Catalog Policy: In production, prioritize live approved Firestore inventory.
  // SEED_PRODUCTS are preserved as an explicit fallback during initial catalog cold-start or offline dev.
  const activeProducts = realtimeProducts.filter(isHomepageVisible);


    const getIcon = (iconName: string) => {
    switch (iconName) {
      case 'ShieldCheck': return ShieldCheck;
      case 'Leaf': return Leaf;
      case 'Globe': return Globe;
      case 'Star': return Star;
      default: return Leaf;
    }
  };

  const statsOf = (sec: PageSection) =>
    ((sec.data?.stats?.length ? sec.data.stats : cms.stats) as any[]).map((s: any) => ({ ...s, icon: getIcon(s.iconName) }));

  // Active Hero Banners: prioritize canonical CMS banners from pages/home, then fallback to realtimeBanners or defaults
  const activeBanners = (cms.heroBanners && cms.heroBanners.length > 0
    ? cms.heroBanners
    : realtimeBanners.length > 0
      ? realtimeBanners
      : [
          {
            id: 'default-hero-1',
            title: cms.hero.titleLine1 || 'BioCart – The Way of Living Earth',
            titleLine1: cms.hero.titleLine1,
            titleLine2: cms.hero.titleLine2,
            titleLine3: cms.hero.titleLine3,
            subtitle: cms.hero.subtitle,
            badgeText: cms.hero.badgeText,
            imageUrl: 'https://images.unsplash.com/photo-1466692476868-aef1dfb1e735?auto=format&fit=crop&w=1920&q=80',
            primaryButtonText: cms.hero.primaryButtonText,
            primaryButtonUrl: '#shop',
            secondaryButtonText: cms.hero.secondaryButtonText,
            secondaryButtonUrl: '#about',
            scrollIndicatorText: cms.hero.scrollIndicatorText,
            active: true,
            order: 1
          }
        ]
  ).filter((b: any) => b.active !== false);

  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  // Auto-rotate hero banners
  useEffect(() => {
    if (activeBanners.length <= 1 || isPaused) return;
    const intervalTime = (cms as any).hero?.autoplayInterval || 5000;
    const timer = setInterval(() => {
      setCurrentSlideIndex((prev) => (prev + 1) % activeBanners.length);
    }, intervalTime);
    return () => clearInterval(timer);
  }, [activeBanners.length, isPaused, (cms as any).hero?.autoplayInterval]);

  const activeBanner = activeBanners[currentSlideIndex % Math.max(1, activeBanners.length)] || activeBanners[0];

  // Active Promotional Ads: Admin → Promotional Ribbons first, then the homepage CMS ribbon ads
  // (same text shown once). The built-in default appears only when neither has anything.
  const ribbonAds = promoRibbons.map((r: any) => ({
    id: r.id,
    text: r.text,
    campaignLabel: r.campaignLabel || 'OFFER',
    ctaText: r.linkUrl ? (r.ctaText || 'Shop now') : '',
    ctaLink: r.linkUrl || '',
    active: true
  }));
  const cmsAds = fillDelivery((cms.promotionalRibbon?.ads || []) as any[], deliveryText).filter((a: any) => a.active !== false);
  const mergedAds = [...ribbonAds, ...cmsAds].filter((a: any, i: number, arr: any[]) =>
    arr.findIndex((b: any) => String(b.text || '').trim().toLowerCase() === String(a.text || '').trim().toLowerCase()) === i);
  const activeAds = (mergedAds.length > 0
    ? mergedAds
    : [
        {
          id: 'ad-default',
          text: cms.promotionalRibbon?.text || '🌱 Spring Bio-Harvest Sale: Get 25% Off Premium Vermicompost & Bio-Fertilizers!',
          campaignLabel: cms.promotionalRibbon?.campaignLabel || 'PROMO OFFER',
          ctaText: cms.promotionalRibbon?.ctaText || 'Shop Bio-Deals',
          ctaLink: cms.promotionalRibbon?.ctaLink || '#shop',
          active: true,
          order: 1
        }
      ]
  ).filter((a: any) => a.active !== false);

  const nextBanner = () => {
    setCurrentSlideIndex((prev) => (prev + 1) % activeBanners.length);
  };

  const prevBanner = () => {
    setCurrentSlideIndex((prev) => (prev - 1 + activeBanners.length) % activeBanners.length);
  };

  const promotions = (
    <>
      {(() => {
        const promos = productPromos
          .map((pr: any) => ({ pr, product: activeProducts.find((p) => p.id === pr.productId) }))
          .filter((x) => x.product)
          .slice(0, 6);
        if (promos.length === 0) return null;
        return (
          <section className="max-w-7xl mx-auto px-6" id="home-product-promotions">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {promos.map(({ pr, product }) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => { setActiveProductDetails(product!); setTab('product-details'); }}
                  className="text-left flex items-center gap-4 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800/50 bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/40 dark:to-charcoal-900 hover:shadow-lg transition-shadow cursor-pointer"
                  id={`home-promo-${pr.id}`}
                >
                  <img src={product!.image} alt={product!.name} className="w-20 h-20 object-contain rounded-xl bg-white shrink-0" loading="lazy" />
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-nature-900 dark:text-nature-300 line-clamp-2">{pr.title || product!.name}</p>
                    {pr.subtitle && <p className="text-xs text-charcoal-500 dark:text-slate-400 mt-1 line-clamp-2">{pr.subtitle}</p>}
                    <span className="inline-flex items-center gap-1 mt-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      {pr.ctaLabel || 'View product'} <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        );
      })()}
    </>
  );

  const heroSection = (
      <section 
        className="cinematic-hero relative flex items-center justify-center pt-24 md:pt-28 pb-28 px-4 sm:px-8 overflow-hidden group select-none min-h-[540px] sm:min-h-[580px] lg:min-h-[640px] w-full" 
        id="hero-section"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
      >
        <img 
          key={activeBanner?.id || currentSlideIndex}
          src={activeBanner?.imageUrl || "https://images.unsplash.com/photo-1466692476868-aef1dfb1e735?auto=format&fit=crop&w=1920&q=80"}
          alt={activeBanner?.title || "BioCart Premium Organic Farming"}
          fetchPriority="high"
          loading="eager"
          decoding="sync"
          className="absolute inset-0 w-full h-full object-cover object-center z-0 transition-opacity duration-1000 ease-in-out"
        />
        {/* Semi-transparent high-contrast dark overlay */}
        <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/65 to-black/40 z-10 pointer-events-none" />

        {/* Decorative background grid pattern for depth */}
        <div className="absolute inset-0 opacity-[0.05] dark:opacity-[0.03] z-10 pointer-events-none" style={{ backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)', backgroundSize: '24px 24px' }} />
        
        <div className="max-w-7xl mx-auto w-full relative z-20 flex flex-col items-start text-left" id="hero-content">
          <motion.div
            key={activeBanner?.id || currentSlideIndex}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: 'easeOut' }}
            className="max-w-2xl text-left"
          >
            {/* Badge */}
            <div className="inline-flex items-center gap-2 bg-emerald-500/20 text-emerald-300 px-5 py-2 rounded-full border border-emerald-500/35 text-[10px] sm:text-xs font-bold uppercase tracking-[0.2em] mb-6">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
              <span>{activeBanner?.badgeText || cms.hero.badgeText}</span>
            </div>

            {/* Title */}
            <h1 className="font-serif font-bold text-4xl sm:text-5xl md:text-6xl text-white leading-[1.15] tracking-tight mb-8">
              {activeBanner?.titleLine1 ? (
                <>
                  <span dangerouslySetInnerHTML={{ __html: safeHtml(activeBanner.titleLine1.replace(/<br\s*\/?>/gi, ' ').trim()) }} />
                  {activeBanner.titleLine2 && (
                    <span 
                      className="text-emerald-400 font-sans font-extrabold italic drop-shadow-[0_2px_15px_rgba(52,211,153,0.3)] ml-2" 
                      dangerouslySetInnerHTML={{ __html: safeHtml(activeBanner.titleLine2.replace(/<br\s*\/?>/gi, ' ').trim()) }}
                    />
                  )}
                  {activeBanner.titleLine3 && ` ${activeBanner.titleLine3.replace(/<br\s*\/?>/gi, ' ').trim()}`}
                </>
              ) : activeBanner?.title ? (
                <span dangerouslySetInnerHTML={{ __html: safeHtml(activeBanner.title.replace(/<br\s*\/?>/gi, ' ').trim()) }} />
              ) : (
                <>
                  {cms.hero.titleLine1?.replace(/<br\s*\/?>/gi, ' ')}
                  <span className="text-emerald-400 font-sans font-extrabold italic drop-shadow-[0_2px_15px_rgba(52,211,153,0.3)]" dangerouslySetInnerHTML={{ __html: safeHtml((cms.hero.titleLine2 || '').replace(/<br\s*\/?>/gi, ' ')) }}></span> {cms.hero.titleLine3?.replace(/<br\s*\/?>/gi, ' ')}
                </>
              )}
            </h1>

            {/* Description */}
            <p className="text-sm sm:text-base md:text-lg text-slate-200 max-w-xl font-sans leading-relaxed tracking-wide mb-12">
              {activeBanner?.subtitle || cms.hero.subtitle}
            </p>

            {/* CTAs */}
            <div className="flex flex-wrap gap-4 sm:gap-6" id="hero-ctas">
              <button
                onClick={() => {
                  const banner = activeBanner as any;
                  const targetUrl = banner?.primaryButtonUrl || banner?.linkUrl || '#shop';
                  if (targetUrl === '#shop') setTab('shop');
                  else if (targetUrl.startsWith('http')) window.open(targetUrl, '_blank');
                  else window.location.hash = targetUrl;
                }}
                className="px-7 py-3.5 bg-[#004643] hover:bg-[#003532] text-white rounded-full font-bold shadow-lg shadow-[#004643]/30 transition-all hover:scale-[1.03] active:scale-[0.98] cursor-pointer flex items-center gap-2.5 !text-white"
              >
                <span className="!text-white font-semibold">{activeBanner?.primaryButtonText || 'Explore Premium Collection'}</span>
                <ArrowRight className="w-4 h-4 text-white" />
              </button>
              <button
                onClick={() => {
                  const secUrl = activeBanner?.secondaryButtonUrl || '#about';
                  if (secUrl === '#about') setTab('about');
                  else window.location.hash = secUrl;
                }}
                className="px-7 py-3.5 bg-white/10 text-white hover:bg-white/20 border border-white/25 backdrop-blur-sm rounded-full font-bold transition-all hover:scale-[1.03] active:scale-[0.98] cursor-pointer !text-white"
              >
                <span className="!text-white font-semibold">{activeBanner?.secondaryButtonText || cms.hero.secondaryButtonText}</span>
              </button>
            </div>
          </motion.div>
        </div>

        {/* Carousel Navigation Arrows */}
        {activeBanners.length > 1 && (
          <div className="absolute bottom-6 inset-x-4 md:inset-x-8 2xl:bottom-auto 2xl:inset-y-0 flex items-center justify-between pointer-events-none z-20">
            <button
              onClick={prevBanner}
              className="p-3 rounded-full bg-black/40 hover:bg-black/70 text-white/90 border border-white/20 transition-all pointer-events-auto backdrop-blur-sm hover:scale-110 active:scale-95"
              aria-label="Previous Slide"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            <button
              onClick={nextBanner}
              className="p-3 rounded-full bg-black/40 hover:bg-black/70 text-white/90 border border-white/20 transition-all pointer-events-auto backdrop-blur-sm hover:scale-110 active:scale-95"
              aria-label="Next Slide"
            >
              <ChevronRightIcon className="w-6 h-6" />
            </button>
          </div>
        )}

        {/* Pagination Dots Indicators */}
        {activeBanners.length > 1 && (
          <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 bg-black/30 backdrop-blur-md px-4 py-1.5 rounded-full border border-white/10">
            {activeBanners.map((_, dotIdx) => (
              <button
                key={dotIdx}
                onClick={() => setCurrentSlideIndex(dotIdx)}
                // the visible dot stays small; the transparent ::before gives a 32px tap area
                className={`relative before:absolute before:-inset-3 before:content-[''] transition-all rounded-full ${
                  dotIdx === (currentSlideIndex % activeBanners.length)
                    ? 'w-7 h-2 bg-emerald-400'
                    : 'w-2 h-2 bg-white/50 hover:bg-white/80'
                }`}
                aria-label={`Go to slide ${dotIdx + 1}`}
              />
            ))}
          </div>
        )}

        {/* Scroll indicator with high contrast light colors */}
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.85, y: [0, 8, 0] }}
          transition={{ duration: 2.0, repeat: Infinity, ease: 'easeInOut', delay: 1.5 }}
          className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 hidden md:flex flex-col items-center gap-1 cursor-pointer"
          onClick={() => {
            const nextSec = document.getElementById('stats-section');
            if (nextSec) {
              nextSec.scrollIntoView({ behavior: 'smooth' });
            } else {
              window.scrollTo({ top: window.innerHeight, behavior: 'smooth' });
            }
          }}
          id="hero-scroll-indicator"
        >
          <span className="text-[9px] uppercase tracking-[0.25em] text-white/70 font-semibold">{activeBanner?.scrollIndicatorText || cms.hero.scrollIndicatorText}</span>
          <div className="w-5 h-8 border-2 border-white/35 rounded-full flex justify-center p-1">
            <div className="w-1 h-1.5 bg-emerald-400 rounded-full animate-bounce" />
          </div>
        </motion.div>
      </section>
  );

  const ribbonSection = (
    <>
      {(cms.promotionalRibbon?.enabled !== false || ribbonAds.length > 0) && activeAds.length > 0 && (
        <section className="w-full max-w-7xl mx-auto px-4 sm:px-6 -mt-12 z-20 relative pause-on-hover" id="promotional-ad-ribbon">
          <div className="bg-white dark:bg-emerald-900 text-black dark:text-white rounded-2xl shadow-2xl border border-slate-200 dark:border-emerald-500/30 overflow-hidden relative transition-all">
            {/* Seamless Double-List Marquee Stream */}
            <div className="overflow-hidden py-3 sm:py-4">
              <div className="animate-marquee flex items-center gap-8">
                {/* First set of ads */}
                {activeAds.map((ad: any, idx: number) => (
                  <div key={`ad-1-${ad.id || idx}`} className="flex items-center gap-3 shrink-0 px-4 border-r border-slate-200 dark:border-white/10 last:border-r-0">
                    <span className="px-2 py-0.5 bg-emerald-600 text-white font-extrabold font-mono text-[9px] uppercase rounded shrink-0">
                      {ad.campaignLabel || 'PROMO OFFER'}
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {ad.text}
                    </span>
                    {ad.ctaText && (
                      <a
                        href={ad.ctaLink || '#shop'}
                        onClick={(e) => {
                          if (ad.ctaLink === '#shop' || !ad.ctaLink) {
                            e.preventDefault();
                            setTab('shop');
                          }
                        }}
                        className="underline text-emerald-700 dark:text-emerald-300 font-extrabold text-xs inline-flex items-center gap-1 hover:text-emerald-900 shrink-0"
                      >
                        <span>{ad.ctaText}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}

                {/* Duplicated set for infinite, continuous seamless looping without gaps */}
                {activeAds.map((ad: any, idx: number) => (
                  <div key={`ad-2-${ad.id || idx}`} className="flex items-center gap-3 shrink-0 px-4 border-r border-slate-200 dark:border-white/10 last:border-r-0" aria-hidden="true">
                    <span className="px-2 py-0.5 bg-emerald-600 text-white font-extrabold font-mono text-[9px] uppercase rounded shrink-0">
                      {ad.campaignLabel || 'PROMO OFFER'}
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {ad.text}
                    </span>
                    {ad.ctaText && (
                      <a
                        tabIndex={-1} /* copy of the link above, hidden from screen readers: keep it out of keyboard focus too */
                        href={ad.ctaLink || '#shop'}
                        onClick={(e) => {
                          if (ad.ctaLink === '#shop' || !ad.ctaLink) {
                            e.preventDefault();
                            setTab('shop');
                          }
                        }}
                        className="underline text-emerald-700 dark:text-emerald-300 font-extrabold text-xs inline-flex items-center gap-1 hover:text-emerald-900 shrink-0"
                      >
                        <span>{ad.ctaText}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );

  const statsSection = (sec: PageSection) => (
      <section className="max-w-7xl mx-auto px-6" id="stats-section">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-24px" id="stats-grid">
          {statsOf(sec).map((stat, idx) => {
            const Icon = stat.icon;
            return (
              <motion.div 
                key={idx} 
                initial={{ opacity: 0, scale: 0.9 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true, margin: '-20px' }}
                transition={{
                  type: 'spring',
                  stiffness: 160,
                  damping: 18,
                  delay: idx * 0.08,
                }}
                whileHover={{ y: -4, scale: 1.02 }}
                className="p-6 bg-[#FDFBD4]/50 dark:bg-charcoal-800/20 border border-slate-150 dark:border-white/5 rounded-3xl flex flex-col items-center text-center space-y-2 transition-shadow duration-300 hover:shadow-lg dark:hover:shadow-black/20"
                id={`stat-card-${idx}`}
              >
                <div className="p-3 bg-nature-50 dark:bg-nature-950/40 rounded-2xl text-nature-700 mb-2 border border-nature-100/30 dark:border-nature-900/30">
                  <Icon className="w-6 h-6" />
                </div>
                <span className="font-display font-extrabold text-3xl md:text-4xl text-charcoal-900 dark:text-white">
                  {stat.value}
                </span>
                <span className="text-xs md:text-sm font-semibold text-charcoal-500 tracking-tight">
                  {stat.label}
                </span>
              </motion.div>
            );
          })}
        </div>
      </section>
  );

  /** Every section the admin has on, in the admin's order. */
  const renderSection = (sec: PageSection) => {
    const data = sec.data || {};
    switch (sec.type) {
      case 'hero': return sec.id === firstHeroId ? heroSection : <CMSSectionBlock section={sec} />;
      case 'promotional_ribbon': return ribbonSection;
      case 'stats': return statsSection(sec);
      case 'category_grid': return <CategoryGridBlock data={{ ...cms.categoryDiscovery, ...data }} />;
      case 'product_carousel':
      case 'product_grid':
        return <ProductRowBlock data={{ viewAllButton: cms.productSections.viewAllButton, ...data }} rowId={ROW_IDS[data.filterType] || sec.id} products={realtimeProducts} />;
      case 'brand_philosophy': return <PhilosophyBlock data={{ ...cms.philosophy, ...data }} />;
      case 'lifestyle_bento': return <LifestyleBlock data={{ ...cms.lifestyle, ...data }} />;
      case 'testimonials': return <TestimonialsBlock data={{ ...cms.testimonialsSection, ...data }} />;
      case 'faq': return <FaqBlock data={data} />;
      case 'newsletter': return <NewsletterBlock data={{ ...cms.newsletter, ...data }} />;
      default: return <CMSSectionBlock section={sec} />;
    }
  };

  return (
    <div className="space-y-24 pb-20 animate-fade-in" id="home-page">
      {homeSections.map((sec, index) => (
        <React.Fragment key={sec.id}>
          {renderSection(sec)}
          {index === lastTopSection && promotions}
        </React.Fragment>
      ))}

      {/* Dynamic Approved Reviews Section */}
      {realtimeReviews.filter(r => r.status === 'published').length > 0 && (
        <section className="py-20 px-6 bg-[#FDFBD4] dark:bg-black border-t border-slate-200 dark:border-white/10">
          <div className="max-w-7xl mx-auto space-y-12">
            <div className="text-center space-y-4">
              <h2 className="font-serif text-3xl md:text-5xl font-bold text-slate-900 dark:text-white">{cms.reviewsSection.title}</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {realtimeReviews.filter(r => r.status === 'published').slice(0, 3).map(review => (
                <div key={review.id} className="p-6 bg-white dark:bg-[#1C1C1E] border border-slate-200 dark:border-white/5 rounded-2xl shadow-sm">
                  <div className="flex items-center gap-1 mb-4">
                    {Array.from({ length: review.rating || 5 }).map((_, i) => (
                      <span key={i} className="text-amber-400">★</span>
                    ))}
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 italic mb-6">"{review.comment}"</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">- {review.reviewerName || review.user}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <AboutBrand />
    </div>
  );
};
