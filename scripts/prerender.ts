/**
 * Runs at the end of every website build (vite.config.ts). Writes into the build folder:
 *   app.html            the empty app page, for every address without a file of its own
 *   index.html, shop.html, about-us.html, blogs/… one file per fixed page, with its text in the HTML
 *   sitemap.xml         points to sitemap-pages.xml (this file) and sitemap-products.xml (live, from the server)
 *   llms.txt            a short description of BioCart for AI assistants
 * Product and category pages are made live by functions/src/storefront.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { publicList } from '../functions/src/publicData';
import {
  breadcrumbs, categoryPath, esc, isSearchable, productLinks, renderPage, sitemapXml, SITE_URL, type PageHead, type SitemapEntry,
} from '../functions/src/storefrontHtml';
import { BRAND_FAQS, BRAND_SUMMARY, HOME_DESCRIPTION, HOME_TITLE, ORGANIZATION_SCHEMA, WEBSITE_SCHEMA, faqSchema } from '../src/data/brandFacts';
import { BUSINESS_CONFIG } from '../src/config/businessConfig';
import { MASTER_CATEGORIES } from '../src/data/categoryCatalog';
import { INITIAL_CMS_PAGES } from '../src/data/initialCMSPages';
import { INITIAL_BLOG_POSTS } from '../src/data/initialBlogs';

const out = path.resolve(process.argv[2] || 'dist');
const shell = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
if (!shell.includes('/app/main.js') || !shell.includes('/app/main.css')) throw new Error('The build must keep /app/main.js and /app/main.css: cached product pages use them (vite.config.ts).');

const write = (file: string, text: string) => {
  const full = path.join(out, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
};

/** Live records, or none when the build has no internet: then the built-in pages are used. */
async function live(collection: string, where: Record<string, string | boolean> = {}): Promise<any[]> {
  try {
    return await publicList(collection, where);
  } catch (err) {
    console.warn(`[prerender] ${collection} could not be read, built-in text is used: ${(err as Error).message}`);
    return [];
  }
}

const plainHtml = (html: unknown) =>
  String(html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<(\/?)(h1|h2|h3|h4|p|ul|ol|li|strong|em|table|thead|tbody|tr|td|th|br)\b[^>]*>/gi, '<$1$2>').replace(/<(?!\/?(?:h1|h2|h3|h4|p|ul|ol|li|strong|em|table|thead|tbody|tr|td|th|br)>)[^>]*>/gi, '').replace(/<(\/?)h1>/gi, '<$1h2>');
const noTags = (v: unknown) => String(v || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** The words of a page's sections, in the order they are shown. */
function sectionText(sections: any[]): string {
  return sections.filter((s) => s.enabled !== false).map((s) => {
    const d = s.data || {};
    const items = [...(d.features || []), ...(d.pillars || []), ...(d.items || [])];
    const faqs = d.faqs || items.filter((i: any) => i.question);
    return [
      s.type !== 'hero' && (d.heading || d.title) && `<h2>${esc(noTags(d.heading || d.title))}</h2>`,
      d.subtitle && `<p>${esc(noTags(d.subtitle))}</p>`,
      d.description && `<p>${esc(noTags(d.description))}</p>`,
      d.content && plainHtml(d.content),
      ...items.filter((i: any) => i.title).map((i: any) => `<h3>${esc(noTags(i.title))}</h3><p>${esc(noTags(i.desc || i.description))}</p>`),
      ...faqs.map((f: any) => `<h3>${esc(noTags(f.question))}</h3><p>${esc(noTags(f.answer))}</p>`),
    ].filter(Boolean).join('');
  }).join('\n').replace(/\{delivery\}/g, 'Any delivery charge is shown at checkout before you pay.');
}

const cell = (c: unknown) => esc(noTags(c));
function blogText(blocks: any[]): string {
  return [...blocks].sort((a, b) => a.order - b.order).map(({ type, data: d }) => {
    switch (type) {
      case 'heading': return `<h${d.level === 3 ? 3 : 2}>${cell(d.text)}</h${d.level === 3 ? 3 : 2}>`;
      case 'paragraph': case 'quote': return `<p>${cell(d.text)}</p>`;
      case 'callout': return `<p><strong>${cell(d.title)}</strong> ${cell(d.text)}</p>`;
      case 'list': return `<ul>${(d.items || []).map((i: unknown) => `<li>${cell(i)}</li>`).join('')}</ul>`;
      case 'table': return `<table><tr>${(d.headers || []).map((h: unknown) => `<th>${cell(h)}</th>`).join('')}</tr>${(d.rows || []).map((r: unknown[]) => `<tr>${r.map((c) => `<td>${cell(c)}</td>`).join('')}</tr>`).join('')}</table>`;
      case 'faq': return `<h2>Frequently asked questions</h2>${(d.items || []).map((i: any) => `<h3>${cell(i.question)}</h3><p>${cell(i.answer)}</p>`).join('')}`;
      default: return '';
    }
  }).join('\n');
}

async function main() {
  const base = { 'schema-organization': ORGANIZATION_SCHEMA, 'schema-website': WEBSITE_SCHEMA };
  const entries: SitemapEntry[] = [];
  const page = (file: string, head: PageHead, body: string, lastmod?: string) => {
    write(file, renderPage(shell, { ...head, schemas: { ...base, ...head.schemas } }, body));
    if (!head.noIndex) entries.push({ path: head.path!, lastmod });
  };

  const [liveCategories, products, livePages, liveBlogs] = await Promise.all([live('categories'), live('products', { active: true }), live('pages', { status: 'published' }), live('blogs')]);
  const categories = (liveCategories.length ? liveCategories : MASTER_CATEGORIES).filter((c) => c.active !== false && c.name)
    .sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0));
  const shown = products.filter(isSearchable);
  const categoryLinks = `<ul>${categories.map((c) => `<li><a href="${categoryPath(c.name)}">${esc(c.name)}</a>${c.description ? `: ${esc(c.description)}` : ''}</li>`).join('')}</ul>`;

  write('app.html', shell);

  // Pages the admin changed on the site win over the built-in ones.
  const pages = INITIAL_CMS_PAGES.map((p) => {
    const l = livePages.find((x) => x.id === p.id);
    return l ? { ...p, ...l, slug: l.slug || p.slug, sections: l.sections?.length ? l.sections : p.sections } : p;
  }).concat(livePages.filter((l) => l.slug && !INITIAL_CMS_PAGES.some((p) => p.id === l.id)) as any[]);

  const home: any = pages.find((p) => p.id === 'home');
  const ownHomeTitle = home?.seo?.title && !/Pure Organic & Regenerative Agriculture Inputs$/.test(home.seo.title);
  page('index.html', {
    title: ownHomeTitle ? home.seo.title : HOME_TITLE,
    description: (ownHomeTitle && home.seo.description) || HOME_DESCRIPTION,
    path: '/',
    schemas: { 'schema-faq': faqSchema(BRAND_FAQS) },
  }, `<h1>BioCart – organic gardening and healthy living, online in India</h1><p>${esc(BRAND_SUMMARY)}</p><h2>Shop by category</h2>${categoryLinks}<h2>About BioCart</h2>${BRAND_FAQS.map((f) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join('')}`);

  page('shop.html', {
    title: 'Shop All Products | BioCart',
    description: 'All products on BioCart: organic fertilizers, potting mix, plant care, seeds, gardening accessories and instant foods, delivered across India.',
    path: '/shop',
    schemas: { 'schema-breadcrumbs': breadcrumbs([['Home', '/'], ['Shop', '/shop']]) },
  }, `<h1>Shop BioCart</h1><h2>Categories</h2>${categoryLinks}${shown.length ? `<h2>Products</h2>${productLinks(shown)}` : ''}`);

  page('vendor-onboarding.html', {
    title: 'Sell on BioCart | Register Your Store',
    description: 'Farmers, makers and shops can sell organic and healthy-living products across India on BioCart. Apply online, add your products and open your store.',
    path: '/vendor-onboarding',
    schemas: { 'schema-breadcrumbs': breadcrumbs([['Home', '/'], ['Sell on BioCart', '/vendor-onboarding']]) },
  }, '<h1>Sell on BioCart</h1><p>Farmers, makers and shops can sell organic and healthy-living products across India on BioCart. Apply online, add your products, and sell once your store is approved.</p>');

  for (const p of pages as any[]) {
    const slug = p.slug || p.id;
    if (p.id === 'home' || slug === 'shop' || p.status !== 'published' || !/^[a-z0-9-]+$/.test(slug)) continue;
    const text = sectionText(p.sections || []) || plainHtml(p.content);
    page(`${slug}.html`, {
      title: p.seo?.title || `${p.title} | BioCart`,
      description: p.seo?.description || p.description || HOME_DESCRIPTION,
      path: `/${slug}`,
      image: p.seo?.ogImage,
      schemas: { 'schema-breadcrumbs': breadcrumbs([['Home', '/'], [p.title, `/${slug}`]]) },
    }, `<h1>${esc(p.title)}</h1>${text}`);
  }

  const posts = [...liveBlogs, ...INITIAL_BLOG_POSTS.filter((b) => !liveBlogs.some((l) => l.slug === b.slug || l.id === b.id))]
    .filter((b) => b.status === 'published' && /^[a-z0-9-]+$/.test(b.slug || ''));
  page('blogs.html', {
    title: 'BioCart Green Journal | Organic Farming & Terrace Gardening Guides India',
    description: 'Guides on vermicompost, potting mix, neem oil and organic terrace gardening in India.',
    path: '/blogs',
    schemas: { 'schema-breadcrumbs': breadcrumbs([['Home', '/'], ['Blogs', '/blogs']]) },
  }, `<h1>BioCart Green Journal</h1>${posts.map((b) => `<h2><a href="/blogs/${b.slug}">${esc(b.title)}</a></h2><p>${esc(b.excerpt)}</p>`).join('')}`);
  for (const b of posts) {
    const url = `${SITE_URL}/blogs/${b.slug}`;
    const faqs = (b.blocks || []).find((x: any) => x.type === 'faq' && x.data?.items?.length)?.data.items;
    page(`blogs/${b.slug}.html`, {
      title: b.seo?.title || `${b.title} | BioCart`,
      description: b.seo?.metaDescription || b.excerpt,
      path: `/blogs/${b.slug}`,
      image: b.coverImage,
      type: 'article',
      noIndex: b.seo?.noIndex,
      schemas: {
        'schema-breadcrumbs': breadcrumbs([['Home', '/'], ['Blogs', '/blogs'], [b.title, `/blogs/${b.slug}`]]),
        'schema-article': {
          '@context': 'https://schema.org', '@type': 'BlogPosting', mainEntityOfPage: url, headline: b.title, description: b.excerpt, image: [b.coverImage],
          datePublished: b.publishedAt || b.createdAt, dateModified: b.updatedAt || b.createdAt,
          author: { '@id': ORGANIZATION_SCHEMA['@id'] }, publisher: { '@id': ORGANIZATION_SCHEMA['@id'] },
        },
        'schema-faq': faqs ? faqSchema(faqs) : null,
      },
    }, `<h1>${esc(b.title)}</h1><p>${esc(b.excerpt)}</p>${blogText(b.blocks || [])}`, b.updatedAt || b.publishedAt);
  }

  write('sitemap-pages.xml', sitemapXml(entries));
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap><loc>${SITE_URL}/sitemap-pages.xml</loc></sitemap>\n  <sitemap><loc>${SITE_URL}/sitemap-products.xml</loc></sitemap>\n</sitemapindex>\n`);

  const c = BUSINESS_CONFIG.contact;
  write('llms.txt', `# BioCart

> ${BRAND_SUMMARY}

${BRAND_FAQS.slice(1).map((f) => `- ${f.question} ${f.answer}`).join('\n')}

## Shop
- [All products](${SITE_URL}/shop)
${categories.map((x) => `- [${x.name}](${SITE_URL}${categoryPath(x.name)})${x.description ? `: ${x.description}` : ''}`).join('\n')}

## Guides
${posts.map((b) => `- [${b.title}](${SITE_URL}/blogs/${b.slug}): ${b.excerpt}`).join('\n')}

## Help
- [About BioCart](${SITE_URL}/about-us)
- [Contact](${SITE_URL}/contact-us): ${c.supportPhoneDisplay}, ${c.supportEmail}
- [Shipping policy](${SITE_URL}/shipping-customs)
- [Returns and refunds](${SITE_URL}/returns-refunds)
- [Sell on BioCart](${SITE_URL}/vendor-onboarding)
`);
  console.log(`[prerender] ${entries.length} pages, ${categories.length} categories, ${shown.length} products listed (${liveCategories.length ? 'live data' : 'built-in data'})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
