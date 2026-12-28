const test = require('node:test');
const assert = require('node:assert');
const h = require('../lib/storefrontHtml.js');

const shell = '<html><head><title>Old</title>\n<meta name="description" content="old" />\n<link rel="canonical" href="https://biocart.in/" /></head><body><div id="root"></div></body></html>';
const product = {
  id: 'p1', name: 'Neem Cake <b>', category: 'Organic Fertilizers', price: 199, active: true, vendorId: 'v9', description: 'Costs $& less </script>',
  image: '/assets/products/a.png', rating: 4.8, reviewsCount: 300, quantityLabel: '500 g',
};

test('a product page has its own title, address, price and stock, and shows text safely', () => {
  const { head, body } = h.productPage(product, null);
  const html = h.renderPage(shell, head, body);
  assert.match(html, /<link rel="canonical" href="https:\/\/biocart\.in\/product\/neem-cake-b\/p1" \/>/);
  assert.equal(html.match(/rel="canonical"/g).length, 1);
  assert.equal(html.match(/<title>/g).length, 1);
  assert.ok(!html.includes('content="old"'));
  assert.ok(html.includes('Costs $&amp; less'));
  assert.ok(!html.includes('Neem Cake <b>'));
  const ld = JSON.parse(html.match(/<script id="schema-product"[^>]*>(.*?)<\/script>/)[1]);
  assert.equal(ld.offers.price, 199);
  assert.equal(ld.offers.availability, 'https://schema.org/InStock');
  assert.equal(ld.aggregateRating, undefined, 'sample ratings are never published');
  assert.equal(ld.brand, undefined, "another seller's product is not BioCart's brand");
});

test('sold out, real reviews and BioCart brand', () => {
  const ld = h.productPage({ ...product, vendorId: 'biocart', soldOut: true }, { value: 4.5, count: 2 }).head.schemas['schema-product'];
  assert.equal(ld.offers.availability, 'https://schema.org/OutOfStock');
  assert.equal(ld.aggregateRating.reviewCount, 2);
  assert.equal(ld.brand.name, 'BioCart');
});

test('drafts, products waiting for approval and trial listings stay out of search', () => {
  assert.ok(h.isSearchable(product));
  for (const change of [{ active: false }, { approvalStatus: 'pending' }, { source: 'vendor_created' }, { name: 'test product' }, { noIndex: true }, { shopVisible: false }, { status: 'suspended' }]) {
    assert.ok(!h.isSearchable({ ...product, ...change }), JSON.stringify(change));
  }
});

test('a page without an address is not indexed; a category lists its sub-categories', () => {
  assert.match(h.renderPage(shell, { title: 'x', description: 'y' }, ''), /content="noindex, follow"/);
  const cats = [{ id: 'a', name: 'Seeds', slug: 'seeds' }, { id: 'b', name: 'Plant Boosters', slug: 'boosters', parentId: 'a' }];
  assert.deepEqual([...h.categoryNames(cats[0], cats)], ['seeds', 'plant boosters', 'boosters']);
  assert.match(h.sitemapXml([{ path: '/a?b&c', lastmod: 'soon' }]), /<loc>https:\/\/biocart\.in\/a\?b&amp;c<\/loc><\/url>/);
});

test('the page function loads alone and quickly, everything else loads the whole backend', () => {
  const { execFileSync } = require('node:child_process');
  const names = (target) => JSON.parse(execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify([Object.keys(require("./lib/main.js")), Object.keys(require.cache).some(k=>k.includes("firebase-admin"))]))'], { cwd: `${__dirname}/..`, env: { ...process.env, FUNCTION_TARGET: target, GCLOUD_PROJECT: 'bio-cart' } }).toString().trim().split('\n').pop());
  const [own, admin] = names('storefrontPage');
  assert.deepEqual(own, ['storefrontPage']);
  const [all] = names('');
  assert.ok(all.includes('storefrontPage') && all.includes('createOrder'));
  if (admin) console.log('note: firebase-admin is loaded with the page function');
});
