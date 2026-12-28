/**
 * Page text for search engines, AI assistants and link previews. They read the HTML the server sends and
 * often do not run the app, so each public page is sent with its own title, description, structured data and
 * readable content. The app replaces that content as soon as it starts.
 *
 * No imports: scripts/prerender.ts uses this file too, when the website is built.
 * Addresses are kept in step with src/utils/siteUrls.ts.
 */
export const SITE_URL = 'https://biocart.in';
const LOGO = `${SITE_URL}/assets/biocart_logo_official.png`;

export const esc = (v: unknown) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const slugify = (text: unknown) =>
  String(text || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

export const productPath = (p: any) => `/product/${slugify(p.name) || 'item'}/${encodeURIComponent(p.id)}`;
export const categoryPath = (name: string) => `/category/${slugify(name)}`;
export const absoluteUrl = (u: unknown) => (/^https?:/i.test(String(u || '')) ? String(u) : `${SITE_URL}${String(u || '').startsWith('/') ? '' : '/'}${u || ''}`);

export interface PageHead {
  title: string;
  description: string;
  /** Address on the site, such as "/shop". Leave out when the page has none (then it is not indexed). */
  path?: string;
  image?: string;
  type?: string;
  noIndex?: boolean;
  /** Script element id to structured data. SEOManager.tsx reuses the ids, so nothing appears twice. */
  schemas?: Record<string, object | null | undefined>;
}

const safeJson = (o: object) => JSON.stringify(o).replace(/</g, '\\u003c');

/** Puts a page's own head tags and readable content into the app's empty page. */
export function renderPage(shell: string, head: PageHead, body: string): string {
  const url = head.path === undefined ? '' : `${SITE_URL}${head.path}`;
  const image = head.image ? absoluteUrl(head.image) : LOGO;
  const metas = [
    `<title>${esc(head.title)}</title>`,
    `<meta name="description" content="${esc(head.description)}" />`,
    `<meta name="robots" content="${head.noIndex || !url ? 'noindex, follow' : 'index, follow, max-image-preview:large'}" />`,
    url && `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="${esc(head.type || 'website')}" />`,
    '<meta property="og:site_name" content="BioCart" />',
    `<meta property="og:title" content="${esc(head.title)}" />`,
    `<meta property="og:description" content="${esc(head.description)}" />`,
    url && `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${esc(head.title)}" />`,
    `<meta name="twitter:description" content="${esc(head.description)}" />`,
    `<meta name="twitter:image" content="${esc(image)}" />`,
    ...Object.entries(head.schemas || {}).filter(([, s]) => s).map(([id, s]) => `<script id="${id}" type="application/ld+json">${safeJson(s as object)}</script>`),
  ].filter(Boolean).join('\n    ');
  const clean = shell
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+(?:name="(?:description|robots|twitter:[^"]*)"|property="og:[^"]*")[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
  // Functions as replacements: the text may contain "$".
  return clean
    .replace('</head>', () => `  ${metas}\n  </head>`)
    .replace(/<div id="root">[\s\S]*?<\/div>/, () => `<div id="root">${body ? `${BODY_STYLE}<div class="pre">${NAV}<main>${body}</main></div>` : ''}</div>`);
}

const BODY_STYLE = '<style>.pre{font-family:Poppins,system-ui,sans-serif;color:#1f2937;max-width:960px;margin:0 auto;padding:24px 20px 60px;line-height:1.6}.pre nav{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-bottom:24px}.pre nav img{height:44px;width:auto}.pre a{color:#004643}.pre h1{font-size:28px;line-height:1.25;margin:0 0 12px}.pre h2{font-size:20px;margin:28px 0 8px}.pre .photo{width:100%;max-width:420px;height:auto;border-radius:16px}.pre .price{font-size:22px;font-weight:700}.pre table{border-collapse:collapse}.pre td,.pre th{border:1px solid #d1d5db;padding:6px 10px;text-align:left}</style>';

const NAV = '<nav><a href="/"><img src="/assets/biocart_logo_official.png" alt="BioCart" width="44" height="44" /></a><a href="/">Home</a><a href="/shop">Shop</a><a href="/blogs">Blogs</a><a href="/about-us">About BioCart</a><a href="/contact-us">Contact</a><a href="/vendor-onboarding">Sell on BioCart</a></nav>';

export const breadcrumbs = (items: [name: string, path: string][]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE_URL}${path}` })),
});

const list = (items: unknown) => (Array.isArray(items) && items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
const clip = (s: unknown, max: number) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
};

/** Same rule as src/utils/productVisibility.ts, plus the owner's own trial listings, which stay out of search. */
export function isPublicProduct(p: any): boolean {
  if (!p || p.active !== true || ['archived', 'suspended'].includes(String(p.status || '').toLowerCase())) return false;
  return p.approvalStatus ? String(p.approvalStatus).toLowerCase() === 'approved' : p.source !== 'vendor_created';
}
export const isSearchable = (p: any) => isPublicProduct(p) && p.shopVisible !== false && p.noIndex !== true && !/^\s*test\b/i.test(String(p.name || ''));

/** The categories whose products a category page lists: itself, its other names and its sub-categories. */
export function categoryNames(cat: any, all: any[]): Set<string> {
  const names = (c: any) => [c.name, c.slug, ...(Array.isArray(c.aliases) ? c.aliases : [])].filter(Boolean).map((n) => String(n).trim().toLowerCase());
  return new Set([cat, ...all.filter((c) => c.parentId && c.parentId === cat.id)].flatMap(names));
}

export interface RealRating { value: number; count: number }

export function productPage(p: any, rating: RealRating | null): { head: PageHead; body: string } {
  const path = productPath(p);
  const qty = String(p.quantityLabel || '').trim();
  const name = String(p.name || '').trim();
  const text = String(p.description || p.shortDescription || '').trim();
  const images = (Array.isArray(p.images) && p.images.length ? p.images : [p.image]).filter(Boolean).slice(0, 4).map(absoluteUrl);
  const price = Number(p.price) || 0;
  const inStock = p.inStock !== false && p.soldOut !== true && p.stockStatus !== 'Out of Stock';
  const fullTitle = `${name}${qty && !name.toLowerCase().includes(qty.toLowerCase()) ? ` – ${qty}` : ''} | BioCart`;
  const faqs = Array.isArray(p.faqs) ? p.faqs.filter((f: any) => f?.question && f?.answer) : [];
  const category = String(p.category || '').trim();
  const crumbs: [string, string][] = [['Home', '/'], ['Shop', '/shop']];
  if (category) crumbs.push([category, categoryPath(category)]);
  crumbs.push([name, path]);
  return {
    head: {
      title: p.seoTitle || fullTitle,
      description: p.seoDescription || clip(`Buy ${name}${qty ? ` (${qty})` : ''} online at BioCart. ${p.shortDescription || text}`, 158),
      path,
      image: images[0],
      type: 'product',
      noIndex: !isSearchable(p),
      schemas: {
        'schema-product': {
          '@context': 'https://schema.org',
          '@type': 'Product',
          '@id': `${SITE_URL}${path}#product`,
          name,
          image: images,
          description: text || name,
          sku: p.sku || p.id,
          ...(category ? { category } : {}),
          // Other sellers' goods are not called BioCart's own brand.
          ...((p.vendorId || 'biocart') === 'biocart' ? { brand: { '@type': 'Brand', name: 'BioCart' } } : {}),
          ...(price > 0 ? {
            offers: {
              '@type': 'Offer',
              url: `${SITE_URL}${path}`,
              priceCurrency: 'INR',
              price,
              itemCondition: 'https://schema.org/NewCondition',
              availability: `https://schema.org/${inStock ? 'InStock' : 'OutOfStock'}`,
              seller: { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: 'BioCart', url: `${SITE_URL}/` },
            },
          } : {}),
          ...(rating ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rating.value, reviewCount: rating.count } } : {}),
        },
        'schema-breadcrumbs': breadcrumbs(crumbs),
      },
    },
    body: [
      images[0] && `<img class="photo" src="${esc(images[0])}" alt="${esc(p.imageAltText || name)}" />`,
      `<h1>${esc(name)}</h1>`,
      price > 0 && `<p class="price">₹${esc(price)}${qty ? ` · ${esc(qty)}` : ''}</p>`,
      `<p>${inStock ? 'In stock' : 'Sold out'}${category ? ` · <a href="${categoryPath(category)}">${esc(category)}</a>` : ''}${rating ? ` · ${rating.value} out of 5 from ${rating.count} customer review${rating.count === 1 ? '' : 's'}` : ''}</p>`,
      text && `<p>${esc(text)}</p>`,
      Array.isArray(p.features) && p.features.length && `<h2>Features</h2>${list(p.features)}`,
      Array.isArray(p.benefits) && p.benefits.length && `<h2>Benefits</h2>${list(p.benefits)}`,
      Array.isArray(p.usageInstructions) && p.usageInstructions.length && `<h2>How to use</h2>${list(p.usageInstructions)}`,
      Array.isArray(p.ingredients) && p.ingredients.length && `<h2>Ingredients</h2>${list(p.ingredients)}`,
      faqs.length && `<h2>Questions and answers</h2>${faqs.map((f: any) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join('')}`,
    ].filter(Boolean).join('\n'),
  };
}

export const productLinks = (products: any[]) =>
  products.length ? `<ul>${products.map((p) => `<li><a href="${productPath(p)}">${esc(p.name)}</a></li>`).join('')}</ul>` : '';

export function categoryPage(cat: any, products: any[]): { head: PageHead; body: string } {
  const path = categoryPath(cat.name);
  const about = clip(cat.description, 110);
  return {
    head: {
      title: `Buy ${cat.name} Online in India | BioCart`,
      description: clip(`${cat.name} on BioCart.${about ? ` ${about}` : ''} Delivered across India.`, 158),
      path,
      image: cat.image || undefined,
      // A page with nothing on it is not worth a search result yet.
      noIndex: products.length === 0,
      schemas: {
        'schema-breadcrumbs': breadcrumbs([['Home', '/'], ['Shop', '/shop'], [cat.name, path]]),
      },
    },
    body: `<h1>${esc(cat.name)}</h1>${cat.description ? `<p>${esc(cat.description)}</p>` : ''}${productLinks(products) || '<p>New products are on the way.</p>'}<p><a href="/shop">See the whole shop</a></p>`,
  };
}

export interface SitemapEntry { path: string; lastmod?: string; image?: string }

export const sitemapXml = (entries: SitemapEntry[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${entries.map((e) =>
    `  <url><loc>${esc(`${SITE_URL}${e.path}`)}</loc>${/^\d{4}-\d{2}-\d{2}/.test(e.lastmod || '') ? `<lastmod>${e.lastmod!.slice(0, 10)}</lastmod>` : ''}${e.image ? `<image:image><image:loc>${esc(absoluteUrl(e.image))}</image:loc></image:image>` : ''}</url>`).join('\n')}\n</urlset>\n`;
