import type { CMSPage, PageSection, SectionType } from '../types/cms';
import { INITIAL_CMS_PAGES } from '../data/initialCMSPages';

/** Written on every publish. Home pages saved before it lack the two extra product rows, so those are added back. */
export const SECTIONS_VERSION = 2;

const pick = (...values: any[]) => values.find((v) => v !== undefined && v !== null);

/**
 * Older pages stored the same text under different names (heading / title, body / content), so the editor
 * wrote one field while the site read another. Everything now uses `title` and `content`.
 */
export function normalizeSection(section: PageSection): PageSection {
  const { heading, body, ...data } = section.data || {};
  const showsLabel = ['features_list', 'team_members', 'timeline_milestones', 'faq', 'brand_philosophy', 'partner_inquiry', 'cta_banner'].includes(section.type);
  const title = pick(data.title, heading, showsLabel ? section.title : undefined);
  const content = pick(data.content, body);
  // The editor of these blocks writes `subtitle`; some older pages stored it as `description`.
  const subtitle = ['cta_banner', 'contact_form', 'team_members', 'timeline_milestones'].includes(section.type)
    ? pick(data.subtitle, data.description) : data.subtitle;
  return {
    ...section,
    enabled: section.enabled !== false,
    data: { ...data, ...(title !== undefined ? { title } : {}), ...(content !== undefined ? { content } : {}), ...(subtitle !== undefined ? { subtitle } : {}) },
  };
}

export const normalizeSections = (sections: unknown): PageSection[] =>
  (Array.isArray(sections) ? (sections as PageSection[]) : [])
    .filter((s) => s && s.type)
    .map(normalizeSection)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

export const builtInPage = (idOrSlug: string): CMSPage | undefined =>
  INITIAL_CMS_PAGES.find((p) => p.id === idOrSlug || p.slug === idOrSlug);

export const isBuiltInPage = (id: string) => INITIAL_CMS_PAGES.some((p) => p.id === id);

/** Adds the "Home Gardening" and "Recommended" rows to a home page saved before they could be edited. */
export function withHomeRows(sections: PageSection[], version: number | undefined): PageSection[] {
  if ((version || 1) >= SECTIONS_VERSION) return sections;
  const has = (f: string) => sections.some((s) => s.type === 'product_carousel' && s.data?.filterType === f);
  const extra = (builtInPage('home')?.sections || []).filter((s) => ['featured', 'recommended'].includes(s.data?.filterType) && !has(s.data.filterType));
  if (!extra.length) return sections;
  let at = -1;
  sections.forEach((s, i) => { if (s.type === 'product_carousel') at = i; });
  const next = [...sections];
  next.splice(at < 0 ? next.length : at + 1, 0, ...extra);
  return next.map((s, i) => ({ ...s, order: i + 1 }));
}

/** A stored page on top of its built-in version. A record without sections never empties the page. */
export function mergePage(initial: CMSPage | undefined, stored: Partial<CMSPage> | null | undefined): CMSPage | null {
  if (!initial && !stored) return null;
  const own = normalizeSections(stored?.sections);
  const base = normalizeSections(initial?.sections);
  let sections = own.length ? own : base;
  if ((initial?.id || stored?.id) === 'home') sections = withHomeRows(sections, own.length ? stored?.sectionsVersion : SECTIONS_VERSION);
  return { ...(initial || {}), ...(stored || {}), sections, sectionsVersion: SECTIONS_VERSION } as CMSPage;
}

// ---- Editor preview: the editor hands the unsaved page to the real site in a frame of the same browser. ----
const PREVIEW_KEY = 'biocart_cms_preview';
export const PREVIEW_PARAM = 'cmsPreview';

export function writePreview(page: CMSPage) {
  sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(page));
}

export function readPreview(idOrSlug: string): CMSPage | null {
  if (typeof window === 'undefined' || !new URLSearchParams(window.location.search).has(PREVIEW_PARAM)) return null;
  try {
    const page = JSON.parse(sessionStorage.getItem(PREVIEW_KEY) || 'null');
    return page && (page.id === idOrSlug || page.slug === idOrSlug) ? { ...page, status: 'published', sections: normalizeSections(page.sections) } : null;
  } catch {
    return null;
  }
}

// ---- Page editor ----

export const BLOCK_TYPES: { type: SectionType; label: string }[] = [
  { type: 'hero', label: 'Banner (hero)' },
  { type: 'rich_text', label: 'Text and picture' },
  { type: 'features_list', label: 'Feature cards' },
  { type: 'product_carousel', label: 'Product row' },
  { type: 'category_grid', label: 'Category circles' },
  { type: 'cta_banner', label: 'Call to action' },
  { type: 'faq', label: 'Questions and answers' },
  { type: 'contact_form', label: 'Contact form' },
  { type: 'promotional_ribbon', label: 'Promotional ribbon' },
  { type: 'stats', label: 'Trust numbers' },
  { type: 'brand_philosophy', label: 'Brand philosophy' },
  { type: 'lifestyle_bento', label: 'Modern homes cards' },
  { type: 'testimonials', label: 'Testimonials' },
  { type: 'team_members', label: 'Team members' },
  { type: 'timeline_milestones', label: 'Timeline' },
  { type: 'partner_inquiry', label: 'Partner invitation' },
  { type: 'newsletter', label: 'Newsletter' },
];

export const blockLabel = (type: string) => BLOCK_TYPES.find((b) => b.type === type)?.label || type.replace(/_/g, ' ');

/** A new block with text to start from, so it shows something as soon as it is added. */
export function newSection(type: SectionType, order: number, pageTitle: string): PageSection {
  const starters: Partial<Record<SectionType, Record<string, any>>> = {
    hero: { titleLine1: pageTitle, subtitle: '', primaryButtonText: 'Shop now', primaryButtonUrl: '#shop' },
    rich_text: { title: 'New heading', content: '<p>Write your text here.</p>' },
    faq: { title: 'Frequently Asked Questions', items: [{ q: 'Your question', a: 'Your answer' }] },
    features_list: { title: 'Why choose us', features: [{ title: 'New feature', desc: 'Describe it here.' }] },
    cta_banner: { title: 'Ready to start?', subtitle: '', buttonText: 'Shop now', buttonUrl: '#shop' },
    contact_form: { title: 'Send us a message', subtitle: '' },
    team_members: { title: 'Our team', members: [] },
    timeline_milestones: { title: 'Our journey', milestones: [] },
    partner_inquiry: { title: 'Partner with us', description: '', pillars: [], ctaText: 'Contact us' },
    testimonials: { title: 'What our customers say', limit: 3 },
  };
  const homeExample = builtInPage('home')?.sections.find((s) => s.type === type)?.data;
  return normalizeSection({
    id: `${type}-${Date.now()}`,
    type,
    title: blockLabel(type),
    enabled: true,
    order,
    data: JSON.parse(JSON.stringify(starters[type] || homeExample || {})),
  });
}

/** Addresses that belong to screens of the site and can't be used by a new page. */
const RESERVED_SLUGS = [
  'home', 'shop', 'about', 'about-us', 'contact', 'contact-us', 'blogs', 'blog', 'admin', 'vendor', 'dashboard', 'dealer-portal',
  'distributor-portal', 'product-details', 'vendor-onboarding', 'vendor-login', 'admin-login', 'customer-login', '404', 'assets', 'app', 'product', 'category',
  'organic-fertilizers', 'coir-potting-mix', 'potting-mix', 'plant-care-solutions', 'plant-care', 'organic-seeds', 'seeds',
  'gardening-gear', 'gardening-accessories', 'healthy-living',
];

export const cleanSlug = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

/** Why this address can't be used, or '' when it can. */
export function slugProblem(slug: string, pages: { id: string; slug: string }[]): string {
  if (!slug) return 'Type a web address in English letters or numbers, such as farming-guide.';
  if (RESERVED_SLUGS.includes(slug) || slug.startsWith('cat-')) return `"/${slug}" is already used by the site. Choose another address.`;
  if (pages.some((p) => p.slug === slug || p.id === slug)) return `Another page already uses "/${slug}". Choose another address.`;
  return '';
}

export function freeSlug(base: string, pages: { id: string; slug: string }[]): string {
  let slug = base;
  for (let n = 2; slugProblem(slug, pages); n += 1) slug = `${base}-${n}`;
  return slug;
}

/** Built-in pages with their own design; the sections below take its place once an admin publishes them. */
export const DESIGNED_PAGES: Record<string, string> = {
  'about-us': 'The site shows the original About design until you publish here. After that, these sections are the About page.',
  'contact-us': 'The site shows the original Contact design until you publish here. After that, these sections are the Contact page.',
  'shop-catalog': 'The banner here is the top of the Shop page. The product list always stays, and other sections you add appear below it.',
  'dealer-portal': 'The first text section is the heading of the Dealer page. The price calculator always stays, and other sections you add appear below it.',
};
