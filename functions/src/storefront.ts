/**
 * storefrontPage: sends product and category pages, and the product sitemap, with their live content in the
 * HTML (Firebase Hosting rewrites in firebase.json). Fixed pages are made at build time by scripts/prerender.ts.
 *
 * It must never keep a shopper from the shop: when the data can't be read, the plain app page is sent and the
 * app loads the product itself. Keep this file free of the Admin SDK (see main.ts).
 */
import { onRequest } from 'firebase-functions/v2/https';
import {
  categoryNames, categoryPage, categoryPath, isPublicProduct, isSearchable, productPage, productPath, renderPage, sitemapXml, slugify, SITE_URL,
} from './storefrontHtml';
import { publicDoc, publicList } from './publicData';

// app.html is the empty app page. Its script and style addresses never change between releases (vite.config.ts).
const SHELL_URL = () => process.env.STOREFRONT_SHELL_URL || `${SITE_URL}/app.html`;
const FALLBACK_SHELL = '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>BioCart</title><link rel="icon" href="/favicon.ico" /><script defer src="https://sdk.cashfree.com/js/v3/cashfree.js"></script><script type="module" crossorigin src="/app/main.js"></script><link rel="stylesheet" crossorigin href="/app/main.css"></head><body><div id="root"></div></body></html>';
let shell = { html: '', at: 0 };

async function appShell(): Promise<string> {
  if (shell.html && Date.now() - shell.at < 5 * 60_000) return shell.html;
  try {
    const res = await fetch(SHELL_URL(), { signal: AbortSignal.timeout(4000) });
    const html = res.ok ? await res.text() : '';
    if (html.includes('<div id="root">') && html.includes('</head>')) shell = { html, at: Date.now() };
  } catch (err) {
    console.warn('App page could not be read:', (err as Error).message);
  }
  return shell.html || FALLBACK_SHELL;
}

/** The app page with no content of its own, not to be indexed. */
const notFound = async () => renderPage(await appShell(), { title: 'Page not found | BioCart', description: 'This page is not on BioCart. Visit the shop at biocart.in.' }, '');

/** Only ratings counted from real reviews (reviews.ts sets ratingUpdatedAt). Older sample numbers are never shown. */
const realRating = (p: any) => (p.ratingUpdatedAt && p.rating > 0 && p.reviewsCount > 0 ? { value: p.rating, count: p.reviewsCount } : null);

export const storefrontPage = onRequest({ region: 'asia-southeast1', maxInstances: 2, memory: '256MiB', invoker: 'public' }, async (req, res) => {
  const fresh = 'public, max-age=0, s-maxage=600';
  const parts = req.path.split('/').filter(Boolean);
  const send = (status: number, html: string, cache = fresh) => { res.status(status).set('Cache-Control', cache).type('html').send(html); };
  try {
    if (parts[0] === 'sitemap-products.xml') {
      const [products, categories] = await Promise.all([publicList('products', { active: true }), publicList('categories')]);
      const shown = products.filter(isSearchable);
      const cats = categories.filter((c) => c.active !== false && c.name).filter((c) => {
        const names = categoryNames(c, categories);
        return shown.some((p) => names.has(String(p.category || '').trim().toLowerCase()));
      });
      res.set('Cache-Control', 'public, max-age=600, s-maxage=3600').type('application/xml').send(sitemapXml([
        ...cats.map((c) => ({ path: categoryPath(c.name) })),
        ...shown.map((p) => ({ path: productPath(p), lastmod: String(p.updatedAt || p.createdAt || ''), image: p.image })),
      ]));
      return;
    }

    if (parts[0] === 'product' || parts[0] === 'product-details') {
      let id = '';
      try { id = parts[0] === 'product' ? decodeURIComponent(parts[parts.length - 1] || '') : String(req.query.product || ''); } catch { /* broken address */ }
      if (parts[0] === 'product' && parts.length < 2) id = '';
      // The app also uses /product-details without an id, for the product that is open.
      if (!id && parts[0] === 'product-details') { send(200, await notFound(), 'no-store'); return; }
      if (!/^[\w.-]{1,200}$/.test(id) || /^\.+$/.test(id)) { send(404, await notFound()); return; }
      const product = await publicDoc('products', id);
      if (!product || !isPublicProduct(product)) { send(404, await notFound(), 'public, max-age=0, s-maxage=60'); return; }
      const path = productPath(product);
      // One address per product: old links and renamed products go to the current one.
      if (req.path.replace(/\/$/, '') !== path) { res.set('Cache-Control', fresh).redirect(301, path); return; }
      const page = productPage(product, realRating(product));
      send(200, renderPage(await appShell(), page.head, page.body));
      return;
    }

    if (parts[0] === 'category' && parts[1]) {
      const categories = (await publicList('categories')).filter((c) => c.active !== false && c.name);
      const slug = parts[1].toLowerCase();
      const cat = categories.find((c) => slugify(c.name) === slug) || categories.find((c) => c.slug === slug);
      if (!cat) { send(404, await notFound(), 'public, max-age=0, s-maxage=60'); return; }
      if (req.path.replace(/\/$/, '') !== categoryPath(cat.name)) { res.set('Cache-Control', fresh).redirect(301, categoryPath(cat.name)); return; }
      const names = categoryNames(cat, categories);
      const products = (await publicList('products', { active: true })).filter((p) => isSearchable(p) && names.has(String(p.category || '').trim().toLowerCase()));
      const page = categoryPage(cat, products);
      send(200, renderPage(await appShell(), page.head, page.body));
      return;
    }
    send(404, await notFound());
  } catch (err) {
    console.error('storefrontPage', req.path, (err as Error).message);
    if (parts[0] === 'sitemap-products.xml') { res.status(503).set('Cache-Control', 'no-store').send('Try again later'); return; }
    // No title of its own and no "noindex": a short outage must not remove the page from search.
    send(200, await appShell(), 'no-store');
  }
});
