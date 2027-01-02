import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, ChevronRight as ChevronRightIcon,
  HelpCircle, MessageSquare, Send, Sparkles, Star,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AdminService } from '../../services/AdminService';
import { MASTER_CATEGORIES } from '../../data/categoryCatalog';
import type { CategoryItem, Product } from '../../types';
import { isHomepageVisible } from '../../utils/productVisibility';
import { renderSafeLineBreaks } from '../../utils/textUtils';
import { ProductCard } from '../ui/ProductCard';
import { CategoryCircularNav } from '../ui/CategoryCircularNav';

/** Page blocks that work on any page: the home page and pages made in the page editor share them. */
type BlockProps = { data: Record<string, any> };

const MAX_PER_ROW = 12;

/** Exactly the products the admin flagged for this row. An empty row is hidden, never padded. */
export const productsForRow = (all: Product[], filterType: string | undefined, category?: string): Product[] => {
  const flag: Record<string, (p: Product) => boolean> = {
    best_sellers: (p) => p.isBestSeller === true,
    new_arrivals: (p) => p.isNewArrival === true,
    trending: (p) => p.isSponsored === true || (p.discount !== undefined && p.discount > 30),
    featured: (p) => p.isFeatured === true,
    category: (p) => p.category === category,
  };
  const seen = new Set<string>();
  return all
    .filter(isHomepageVisible)
    .filter(flag[filterType || 'best_sellers'] || (() => true))
    .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
    .slice(0, MAX_PER_ROW);
};

export const CategoryGridBlock: React.FC<BlockProps> = ({ data }) => {
  const { setTab, setSelectedCategory } = useApp();
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const categoryScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => AdminService.subscribeToCategories(setCategories), []);
  const scrollCategories = (direction: 'left' | 'right') =>
    categoryScrollRef.current?.scrollBy({ left: direction === 'left' ? -320 : 320, behavior: 'smooth' });
  return (
      <section className="max-w-7xl mx-auto px-6 space-y-6" id="home-category-discovery">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1 text-center md:text-left">
            <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-earth-800 dark:text-earth-500">
              {data.eyebrow ?? 'Explore Curated Collections'}
            </span>
            <h2 className="font-serif font-bold text-3xl md:text-4xl text-nature-900 dark:text-nature-400">
              {data.title ?? 'Discover Pure Sustainability'}
            </h2>
            <p className="text-xs md:text-sm text-charcoal-500 dark:text-slate-400">
              {data.subtitle ?? data.description ?? data.content}
            </p>
          </div>

          {/* Accessible Category Scroll Navigation Arrows (Desktop / Tablet) */}
          <div className="hidden sm:flex items-center gap-2 self-center md:self-end">
            <button
              onClick={() => scrollCategories('left')}
              aria-label="Scroll categories left"
              className="w-10 h-10 rounded-full bg-white dark:bg-charcoal-800 border border-slate-200 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 dark:hover:bg-emerald-950/40 transition-colors shadow-sm cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              onClick={() => scrollCategories('right')}
              aria-label="Scroll categories right"
              className="w-10 h-10 rounded-full bg-white dark:bg-charcoal-800 border border-slate-200 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 dark:hover:bg-emerald-950/40 transition-colors shadow-sm cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Horizontal non-wrapping scroller track with Shared CategoryCircularNav */}
        <div className="relative group/categoryTrack">
          <div 
            ref={categoryScrollRef}
            id="home-categories-track"
            className="flex-row flex-nowrap overflow-x-auto snap-x snap-mandatory"
          >
            <CategoryCircularNav
              categories={(categories.length > 0 ? categories : MASTER_CATEGORIES).filter(c => c.active !== false && c.isFeatured !== false)}
              selectedCategory=""
              onSelectCategory={(catName) => {
                setSelectedCategory(catName);
                setTab('shop');
              }}
              showAllOption={false}
              idPrefix="home-categories"
              className="gap-6 sm:gap-8"
            />
          </div>
        </div>
      </section>
  );
};

/** rowId names the row's elements, so several rows can stand on one page. */
export const ProductRowBlock: React.FC<BlockProps & { rowId: string; products?: Product[] }> = ({ data, rowId, products: given }) => {
  const { setTab, setSelectedCategory, addToCart, setActiveProductDetails, wishlist, toggleWishlist, setCartOpen } = useApp();
  const [live, setLive] = useState<Product[]>([]);
  useEffect(() => (given ? undefined : AdminService.subscribeToProducts(setLive)), [Boolean(given)]);
  const products = productsForRow(given || live, data.filterType, data.categoryFilter);
  const scrollCarousel = (id: string, direction: 'left' | 'right') =>
    document.getElementById(id)?.scrollBy({ left: direction === 'left' ? -380 : 380, behavior: 'smooth' });
  if (!products.length) return null;
  return (
      <section
        className="max-w-7xl mx-auto px-6 space-y-6 relative group/carousel" 
        id={`section-${rowId}`}
      >
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-100 dark:border-white/5 pb-4">
          <div>
            <h2 className="font-serif font-bold text-2xl md:text-3xl text-nature-900 dark:text-nature-400 flex items-center gap-2">
              {data.title}
            </h2>
            <p className="text-xs text-charcoal-500 mt-1">
              {data.tagline}
            </p>
          </div>
          
          <div className="flex items-center gap-3">
            {/* Carousel Scroll Buttons - visible on desktop */}
            <div className="hidden md:flex items-center gap-1.5">
              <button
                onClick={() => scrollCarousel(`carousel-${rowId}`, 'left')}
                className="p-2 bg-slate-100 hover:bg-slate-200 dark:bg-charcoal-800 dark:hover:bg-charcoal-700 text-charcoal-700 dark:text-white rounded-full transition-colors cursor-pointer"
                title="Previous"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => scrollCarousel(`carousel-${rowId}`, 'right')}
                className="p-2 bg-slate-100 hover:bg-slate-200 dark:bg-charcoal-800 dark:hover:bg-charcoal-700 text-charcoal-700 dark:text-white rounded-full transition-colors cursor-pointer"
                title="Next"
              >
                <ChevronRightIcon className="w-4 h-4" />
              </button>
            </div>

            {/* View All Button */}
            <button
              onClick={() => {
                setSelectedCategory(data.categoryFilter || 'All');
                setTab('shop');
              }}
              className="text-xs font-bold text-nature-700 dark:text-nature-400 hover:underline flex items-center gap-0.5 cursor-pointer bg-[#FDFBD4] dark:bg-charcoal-800/20 px-3.5 py-2 rounded-xl border border-slate-100 dark:border-white/5"
            >
              <span>{data.viewAllButton || 'View All'}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Premium Swipeable Horizontal Carousel */}
        <div 
          id={`carousel-${rowId}`}
          className="flex gap-6 overflow-x-auto py-2.5 px-1 pb-6 w-full scrollbar-none snap-x snap-mandatory touch-pan-x items-stretch"
        >
          {products.map((p, idx) => (
            <div 
              key={`${rowId}-${p.id}-${idx}`}
              className="w-[280px] sm:w-[310px] md:w-[320px] flex-shrink-0 snap-center flex flex-col"
            >
              <ProductCard
                product={p}
                isWishlisted={wishlist.includes(p.id)}
                onToggleWishlist={toggleWishlist}
                onQuickView={(prod) => {
                  setActiveProductDetails(prod);
                  setTab('product-details');
                }}
                onAddToCart={(prod) => addToCart(prod, 1)}
                onBuyNow={(prod) => {
                  addToCart(prod, 1);
                  setCartOpen(true);
                }}
              />
            </div>
          ))}
        </div>
      </section>
  );
};

export const PhilosophyBlock: React.FC<BlockProps> = ({ data }) => (
  <section className="bg-[#F8FAF6] dark:bg-charcoal-900 text-[#2E2E2E] dark:text-[#cbd5e1] py-24 overflow-hidden" id="philosophy-section">
    <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-2 gap-64px items-center">
      <div className="space-y-8" id="philosophy-text-col">
        <span className="text-xs font-bold uppercase tracking-widest text-[#15803D] dark:text-emerald-400">
          {data.eyebrow ?? 'Our Ecological Vision'}
        </span>
        <h2 className="font-serif font-bold text-4xl md:text-5xl text-nature-800 dark:text-white leading-tight">
          {renderSafeLineBreaks(data.title)}
        </h2>
        <p className="text-sm md:text-base text-[#2E2E2E] dark:text-slate-300 leading-relaxed max-w-xl">
          {data.description ?? data.content}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4" id="philosophy-bullets">
          <div className="flex items-start gap-4 p-5 bg-white/60 dark:bg-charcoal-800/40 backdrop-blur-sm rounded-[24px] border border-black/5 dark:border-white/5 shadow-sm transition-all hover:shadow-md">
            <div className="p-2 bg-emerald-50 dark:bg-emerald-900/30 rounded-xl flex-shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h5 className="font-bold text-sm text-nature-800 dark:text-white mb-1">{data.bullet1Title}</h5>
              <p className="text-xs text-[#2E2E2E] dark:text-slate-400 leading-relaxed">{data.bullet1Desc}</p>
            </div>
          </div>
          <div className="flex items-start gap-4 p-5 bg-white/60 dark:bg-charcoal-800/40 backdrop-blur-sm rounded-[24px] border border-black/5 dark:border-white/5 shadow-sm transition-all hover:shadow-md">
            <div className="p-2 bg-emerald-50 dark:bg-emerald-900/30 rounded-xl flex-shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h5 className="font-bold text-sm text-nature-800 dark:text-white mb-1">{data.bullet2Title}</h5>
              <p className="text-xs text-[#2E2E2E] dark:text-slate-400 leading-relaxed">{data.bullet2Desc}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="relative aspect-video lg:aspect-square rounded-3xl overflow-hidden shadow-2xl border border-white/10" id="philosophy-img-col">
        <img
          src={data.imageUrl}
          alt="Organic Home Gardening"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover filter brightness-90 saturate-75"
        />
        {/* Embedded Luxury Badge Overlay */}
        <div className="absolute bottom-6 left-6 p-4 glass rounded-2xl border border-white/20 text-slate-900 max-w-xs space-y-1">
          <h6 className="font-bold text-xs uppercase tracking-wide text-nature-800">{data.badgeTitle}</h6>
          <p className="text-[10px] text-charcoal-700 leading-relaxed font-medium">
            {data.badgeDesc}
          </p>
        </div>
      </div>
    </div>
  </section>
);

export const LifestyleBlock: React.FC<BlockProps> = ({ data }) => {
  const { setTab } = useApp();
  return (
    <section className="max-w-7xl mx-auto px-6 space-y-12" id="bento-lifestyle">
      <div className="text-center space-y-2 max-w-xl mx-auto">
        <span className="text-xs font-bold uppercase tracking-widest text-earth-800 dark:text-earth-500">
          {data.eyebrow ?? 'Organic Living Spaces'}
        </span>
        <h2 className="font-serif font-bold text-3xl md:text-4xl text-nature-900 dark:text-nature-400">
          {renderSafeLineBreaks(data.title ?? 'Designed for Modern Homes')}
        </h2>
        <p className="text-sm text-charcoal-500 leading-relaxed">
          {data.description}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-24px" id="bento-grid">
        {/* Card 1 */}
        <div className="md:col-span-2 p-8 bg-[#FDFBD4] dark:bg-charcoal-800/40 border border-slate-150 dark:border-white/5 rounded-3xl flex flex-col md:flex-row gap-8 items-center justify-between">
          <div className="space-y-4 max-w-md">
            <span className="bg-nature-100 dark:bg-nature-950 text-nature-800 dark:text-nature-300 text-[9px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">
              {data.card1Badge ?? 'Home Gardening Hub'}
            </span>
            <h3 className="font-serif font-bold text-2xl text-nature-900 dark:text-nature-400">
              {data.card1Title ?? 'Sustainably Grown Vegetables'}
            </h3>
            <p className="text-xs text-charcoal-500 leading-relaxed">
              {data.card1Desc}
            </p>
            <button
              onClick={() => setTab('shop')}
              className="text-xs font-bold text-nature-700 dark:text-nature-450 hover:underline flex items-center gap-0.5 cursor-pointer"
            >
              <span>{data.card1Button}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <img
            src={data.card1Image}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full md:w-48 aspect-square object-cover rounded-2xl border border-slate-100 shadow-sm"
          />
        </div>

        {/* Card 2 */}
        <div className="p-8 bg-earth-50/40 dark:bg-charcoal-800/20 border border-earth-100/30 dark:border-white/5 rounded-3xl flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <span className="bg-earth-100 dark:bg-nature-950 text-earth-800 dark:text-earth-300 text-[9px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">
              {data.card2Badge ?? 'Plastic-Free Promise'}
            </span>
            <h3 className="font-serif font-bold text-xl text-nature-900 dark:text-nature-400">
              {data.card2Title ?? 'Zero Plastic Footprints'}
            </h3>
            <p className="text-xs text-charcoal-500 leading-relaxed">
              {data.card2Desc}
            </p>
          </div>
          {/* The first sample text named a figure nobody measured. */}
          {data.card2Footer && !/50,000\s*kg/i.test(data.card2Footer) && <div className="text-xs font-bold text-earth-800 dark:text-earth-300 border-t border-earth-100 dark:border-white/5 pt-4">
            {data.card2Footer}
          </div>}
        </div>
      </div>
    </section>
  );
};

export const TestimonialsBlock: React.FC<BlockProps & { hideEmpty?: boolean }> = ({ data, hideEmpty }) => {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => AdminService.subscribeToTestimonials((list) => setItems(list.filter((t: any) => t.active !== false))), []);
  if (hideEmpty && !items.length) return null;
  return (
    <section className="bg-[#FDFBD4] dark:bg-charcoal-950 py-24" id="testimonials">
      <div className="max-w-7xl mx-auto px-6 space-y-16">
        <div className="text-center space-y-2 max-w-xl mx-auto">
          <span className="text-xs font-bold uppercase tracking-widest text-earth-800 dark:text-earth-500">
            {data.eyebrow ?? 'The BioCart Circle'}
          </span>
          <h2 className="font-serif font-bold text-3xl md:text-4xl text-nature-900 dark:text-nature-400">
            {data.title ?? 'Endorsed by Eco Advocates'}
          </h2>
          <p className="text-sm text-charcoal-500 leading-relaxed">
            {data.description ?? data.content}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-32px" id="testimonials-grid">
          {items.length > 0 ? (
            items.slice(0, Number(data.limit) || 3).map((t) => (
              <div
                key={t.id}
                className="bg-white dark:bg-charcoal-900 p-8 rounded-3xl border border-slate-150 dark:border-white/5 flex flex-col justify-between space-y-6 shadow-sm hover:shadow-lg transition-shadow"
              >
                <div className="space-y-4">
                  <div className="flex items-center gap-1 text-amber-500">
                    {[...Array(t.rating || 5)].map((_, i) => (
                      <Star key={i} className="w-4 h-4 fill-current" />
                    ))}
                  </div>
                  <p className="text-xs md:text-sm text-charcoal-600 dark:text-slate-300 leading-relaxed italic">
                    "{t.quote}"
                  </p>
                </div>

                <div className="flex items-center gap-3 border-t border-slate-50 dark:border-white/5 pt-4">
                  <img
                    src={t.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'}
                    alt={t.name}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover border border-slate-200"
                  />
                  <div>
                    <h5 className="font-display font-bold text-xs text-charcoal-950 dark:text-white">
                      {t.name}
                    </h5>
                    <p className="text-[10px] text-charcoal-400 font-semibold mt-0.5">
                      {t.role}
                    </p>
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="md:col-span-3 p-12 text-center text-charcoal-500 bg-white/50 dark:bg-charcoal-800/30 rounded-3xl border border-slate-100 dark:border-white/5">
              <Sparkles className="w-8 h-8 mx-auto text-emerald-400 mb-4 opacity-50" />
              <p className="text-sm font-medium">{data.emptyText || 'Community stories will appear here soon.'}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

/** Questions typed on the page itself, else the shared list from Admin → FAQs. */
export const FaqBlock: React.FC<BlockProps> = ({ data }) => {
  const [shared, setShared] = useState<any[]>([]);
  const [activeFaq, setActiveFaq] = useState<string | null>(null);
  const own = Array.isArray(data.items) && data.items.length > 0;
  useEffect(() => (own ? undefined : AdminService.subscribeToFAQs(setShared)), [own]);
  const list: any[] = own
    ? data.items.map((f: any, i: number) => ({ id: `q${i}`, question: f.q || f.question, answer: f.a || f.answer }))
    : shared.slice(0, Number(data.limit) || shared.length);
  if (!list.length) return null;
  return (
    <section className="max-w-4xl mx-auto px-6 space-y-12" id="home-faqs">
      <div className="text-center space-y-2">
        <span className="text-xs font-bold uppercase tracking-widest text-earth-800 dark:text-earth-500">
          {data.eyebrow ?? 'Assistance Desk'}
        </span>
        <h2 className="font-serif font-bold text-3xl text-nature-900 dark:text-nature-400">
          {data.title ?? 'Frequently Asked Questions'}
        </h2>
      </div>

      <div className="space-y-4" id="faq-accordions">
        {list.map((faq) => {
          const isOpen = activeFaq === faq.id;
          return (
            <div
              key={faq.id}
              className="border border-slate-150 dark:border-white/5 rounded-2xl overflow-hidden transition-all bg-white dark:bg-charcoal-900 shadow-sm"
            >
              <button
                onClick={() => setActiveFaq(isOpen ? null : faq.id)}
                className="w-full flex items-center justify-between p-5 text-left font-display font-bold text-sm text-charcoal-950 dark:text-white hover:bg-[#FDFBD4]/50 dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <HelpCircle className="w-4 h-4 text-nature-700 flex-shrink-0" />
                  <span>{faq.question}</span>
                </span>
                <ChevronRight className={`w-4 h-4 text-charcoal-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
              </button>
              {isOpen && (
                <div className="px-5 pb-5 pt-1 text-xs md:text-sm text-charcoal-600 dark:text-slate-300 leading-relaxed bg-[#FDFBD4]/30 dark:bg-charcoal-850/10 border-t border-slate-100 dark:border-white/5">
                  {faq.answer}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

export const NewsletterBlock: React.FC<BlockProps> = ({ data }) => {
  const { addToast } = useApp();
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const handleNewsletterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.trim()) return;
    setBusy(true);
    try {
      await AdminService.subscribeNewsletter(newsletterEmail);
      addToast('Thank you! You are on the BioCart newsletter list.', 'success');
      setNewsletterEmail('');
    } catch {
      addToast('Your email could not be saved. Please check the connection and try again.', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="max-w-5xl mx-auto px-6" id="newsletter">
      <div className="bg-nature-50 dark:bg-charcoal-800/40 border border-nature-100 dark:border-white/5 rounded-3xl p-8 md:p-12 text-center space-y-6 relative overflow-hidden">
        <div className="absolute top-0 right-0 translate-x-1/3 -translate-y-1/3 w-64 h-64 bg-nature-700/10 rounded-full blur-2xl" />
        
        <div className="bg-nature-700 text-white p-3.5 rounded-full w-fit mx-auto mb-2 shadow-md">
          <MessageSquare className="w-5 h-5" />
        </div>

        <div className="space-y-2 max-w-xl mx-auto">
          <h3 className="font-serif font-bold text-2xl md:text-3xl text-nature-900 dark:text-nature-400">
            {data.title ?? 'Join the BioCart Circular'}
          </h3>
          <p className="text-xs md:text-sm text-charcoal-500 dark:text-slate-400 leading-relaxed">
            {data.description ?? data.content}
          </p>
        </div>

        <form onSubmit={handleNewsletterSubmit} className="max-w-md mx-auto flex gap-2" id="newsletter-form">
          <input
            type="email"
            required
            placeholder={data.placeholder || 'Enter email address'}
            value={newsletterEmail}
            onChange={(e) => setNewsletterEmail(e.target.value)}
            className="flex-grow px-4 py-3.5 bg-white dark:bg-charcoal-900 border border-slate-200 dark:border-white/10 rounded-xl focus:border-nature-600 focus:outline-none text-xs text-charcoal-950 dark:text-white"
          />
          <button
            type="submit"
            disabled={busy}
            className="px-6 bg-nature-700 hover:bg-nature-800 text-white rounded-xl text-xs font-semibold shadow-md transition-colors cursor-pointer flex items-center gap-1.5 flex-shrink-0 hover:scale-105 active:scale-95 transition-all duration-300 ease-out shadow-md hover:shadow-nature-700/30"
          >
            <span>{data.buttonText || 'Subscribe'}</span>
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </section>
  );
};
