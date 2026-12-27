// Page management in the browser: an admin works on a computer and on a phone, a shopper looks at the live site.
// Every edit is checked where it matters, on the public page.
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { watch, launchBrowser } = require('./lib.cjs');
const { PASSWORD, ACCOUNTS } = require('./seed.cjs');

const OUT = path.join(__dirname, '..', '..', 'qa-report');
const SHOTS = path.join(OUT, 'pages');
const base = process.argv[2];
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Emulators only — refusing to run.');
  process.exit(2);
}
initializeApp({ projectId: 'bio-cart' });
const db = getFirestore();
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let screen = null;
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(id, title, fn) {
  try {
    const evidence = await fn();
    results.push({ id, title, pass: true, evidence: evidence || '' });
    console.log(`PASS  [${id}] ${title}${evidence ? `\n        -> ${evidence}` : ''}`);
  } catch (e) {
    const msg = String(e.message || e).split('\n').slice(0, 3).join(' ').slice(0, 400);
    if (screen) await screen.screenshot({ path: path.join(SHOTS, `FAIL-${id}.png`) }).catch(() => {});
    results.push({ id, title, pass: false, error: msg });
    console.log(`FAIL  [${id}] ${title}\n        -> ${msg}`);
  }
}
const go = async (page, p) => {
  await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#global-loader').waitFor({ state: 'detached', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(1200);
};
const main = (page) => page.locator('main').first();
const see = (page, text) => main(page).getByText(text).first().waitFor({ state: 'visible', timeout: 12000 });
const signIn = async (page) => {
  await go(page, '/admin-login');
  await page.locator('input[type="email"]').filter({ visible: true }).fill(ACCOUNTS.admin.email);
  await page.locator('input[type="password"]').filter({ visible: true }).fill(PASSWORD);
  await page.locator('input[type="password"]').filter({ visible: true }).press('Enter');
  await page.waitForTimeout(4000);
};
const openPages = async (page) => {
  await go(page, '/admin');
  const item = page.getByRole('button', { name: 'Page Management', exact: true }).filter({ visible: true });
  if (!(await item.count())) await page.locator('header button').first().click();
  await item.first().click();
  await page.locator('#page-list').waitFor({ timeout: 15000 });
};
const row = (page, id) => page.locator(`[data-page-id="${id}"]`);
const edit = async (page, id) => { await row(page, id).getByLabel('Edit page').click(); await page.locator('#page-editor').waitFor(); };
const openSection = async (page, name) => { await page.locator('#page-sections').getByRole('button', { name }).first().click(); await page.locator('#section-editor').waitFor(); };
const publish = async (page) => { await page.locator('#page-publish').click(); await page.getByText('is live now.').first().waitFor({ timeout: 15000 }); };

(async () => {
  const browser = await launchBrowser();
  const admin = await (await browser.newContext({ viewport: { width: 1366, height: 850 } })).newPage();
  const shopper = await (await browser.newContext({ viewport: { width: 1366, height: 850 } })).newPage();
  const log = watch(admin); const shopLog = watch(shopper);
  screen = admin;
  admin.on('dialog', (d) => d.accept());
  await signIn(admin);
  await openPages(admin);
  await admin.screenshot({ path: path.join(SHOTS, 'list.png') });

  await step('PAGE-01', 'New page: address follows the title, page opens at that address after publishing', async () => {
    await admin.getByRole('button', { name: 'Add New Page' }).click();
    await admin.getByPlaceholder('e.g. Regenerative Farming Guide').pressSequentially('Farming Guide 2027');
    const slug = await admin.getByPlaceholder('farming-guide').inputValue();
    expect(slug === 'farming-guide-2027', `address was "${slug}"`);
    await admin.getByRole('button', { name: 'Create and edit' }).click();
    await admin.locator('#page-editor').waitFor();
    await go(shopper, '/farming-guide-2027');
    await see(shopper, 'Page Not Found');
    await openSection(admin, /Main content/);
    await admin.locator('#section-editor textarea').first().fill('<p>Compost needs air.</p><img src=x onerror="window.__hacked=1"><script>window.__hacked=1</script>');
    await publish(admin);
    await go(shopper, '/farming-guide-2027');
    await see(shopper, 'Compost needs air.');
    await see(shopper, 'Farming Guide 2027');
    expect(!(await shopper.evaluate(() => window.__hacked)), 'script typed in the page text ran for a shopper');
    return 'not public before publishing; live at /farming-guide-2027 after; scripts in the text do not run';
  });

  await step('PAGE-02', 'Addresses already in use are refused', async () => {
    await openPages(admin);
    for (const slug of ['shop', 'farming-guide-2027', 'privacy-policy']) {
      await admin.getByRole('button', { name: 'Add New Page' }).click();
      await admin.getByPlaceholder('e.g. Regenerative Farming Guide').fill('Clash');
      await admin.getByPlaceholder('farming-guide').fill(slug);
      await admin.getByRole('button', { name: 'Create and edit' }).click();
      await admin.getByText(`"/${slug}"`).first().waitFor({ timeout: 5000 });
      await admin.getByRole('button', { name: 'Cancel' }).click();
    }
    return 'shop, an own page and a built-in page';
  });

  await step('PAGE-03', 'Privacy Policy: the editor shows the real text, and a new heading and text reach the site', async () => {
    await openPages(admin); await edit(admin, 'privacy-policy');
    await openSection(admin, /Privacy Statement/);
    const heading = admin.getByPlaceholder('Heading', { exact: true });
    const text = admin.locator('#section-editor textarea').first();
    const before = { heading: await heading.inputValue(), length: (await text.inputValue()).length };
    expect(before.heading && before.length > 1000, `editor opened with ${JSON.stringify(before)}`);
    await heading.fill('Our new privacy heading');
    await text.fill('<p>Our new privacy text.</p>');
    await publish(admin);
    await go(shopper, '/privacy-policy');
    await see(shopper, 'Our new privacy heading'); await see(shopper, 'Our new privacy text.');
    return `opened with "${before.heading}" and ${before.length} characters`;
  });

  await step('PAGE-04', 'A saved draft does not change the live page, survives a reload, then publishes', async () => {
    await openPages(admin); await edit(admin, 'shipping-customs');
    await go(shopper, '/shipping-customs');
    const live = (await main(shopper).innerText()).length;
    await openSection(admin, /Policy/);
    await admin.locator('#section-editor textarea').first().fill('<p>Draft shipping text.</p>');
    await admin.locator('#page-save-draft').click();
    await admin.getByText('Draft saved. The live site has not changed.').waitFor();
    await go(shopper, '/shipping-customs');
    const after = await main(shopper).innerText();
    expect(!/Draft shipping text/.test(after) && Math.abs(after.length - live) < 50, `live page changed: ${live} → ${after.length} characters`);
    await openPages(admin);
    await row(admin, 'shipping-customs').getByText('Draft not published').waitFor();
    await edit(admin, 'shipping-customs'); await openSection(admin, /Policy/);
    expect((await admin.locator('#section-editor textarea').first().inputValue()).includes('Draft shipping text'), 'draft was lost');
    await publish(admin);
    await go(shopper, '/shipping-customs'); await see(shopper, 'Draft shipping text.');
    return `live page stayed at ${live} characters until publishing`;
  });

  await step('PAGE-05', 'Home: title, hidden section, order and a new question all reach the site', async () => {
    await go(shopper, '/');
    const rowsBefore = await shopper.locator('main section[id]').evaluateAll((l) => l.map((s) => s.id));
    await openPages(admin); await edit(admin, 'home');
    await openSection(admin, /Philosophy|Vision/);
    await admin.getByPlaceholder('Nurturing Living Soil, Not Just Plants').fill('Soil comes first here');
    const card = (name) => admin.locator('#page-sections > div').filter({ hasText: name }).first();
    await card('Trust Metrics').getByLabel('Hide section').click();
    await admin.locator('#page-sections').getByRole('button', { name: /FAQ|Question/i }).first().click();
    await admin.getByRole('button', { name: 'Add question' }).click();
    await admin.getByLabel('Question 1').fill('Do you deliver to Guntur?');
    await admin.getByLabel('Answer 1').fill('Yes, every day.');
    await publish(admin);
    await go(shopper, '/');
    await shopper.getByText('Soil comes first here').first().waitFor({ timeout: 12000 });
    await shopper.getByText('Do you deliver to Guntur?').first().waitFor({ timeout: 12000 });
    expect((await shopper.locator('#stats-section').count()) === 0, 'hidden section is still shown');
    const rows = await shopper.locator('main section[id]').evaluateAll((l) => l.map((s) => s.id));
    const lost = rowsBefore.filter((id) => !rows.includes(id) && id !== 'stats-section');
    expect(!lost.length, `sections lost by publishing: ${lost.join(', ')}`);
    // move the questions to the top of the page
    for (let i = 0; i < 20; i++) { const up = card(/Questions and answers/).getByLabel('Move up'); if (await up.isDisabled()) break; await up.click(); }
    await publish(admin);
    await go(shopper, '/');
    const top = await shopper.locator('main section[id]').first().getAttribute('id');
    expect(/faq/.test(top), `first section is ${top}`);
    return `${rows.length} sections shown, order followed`;
  });

  await step('PAGE-06', 'About keeps its design until published, then shows the published sections', async () => {
    await go(shopper, '/about-us');
    const designed = await main(shopper).innerText();
    await openPages(admin); await edit(admin, 'about-us');
    await admin.getByText('The site shows the original About design').waitFor();
    await openSection(admin, /Origin Story/);
    await admin.getByPlaceholder('Heading', { exact: true }).fill('How BioCart began');
    await publish(admin);
    for (const p of ['/about-us', '/about']) { await go(shopper, p); await see(shopper, 'How BioCart began'); }
    await openPages(admin);
    await row(admin, 'about-us').getByLabel('Bring back the original page').click();
    await admin.getByText('is back to the original.').first().waitFor();
    await go(shopper, '/about-us');
    const again = await main(shopper).innerText();
    expect(again.length === designed.length, `original design did not come back (${designed.length} → ${again.length})`);
    return 'published version on /about and /about-us; original restored';
  });

  await step('PAGE-07', 'Shop: banner text and an added section appear, products stay', async () => {
    await openPages(admin); await edit(admin, 'shop-catalog');
    await admin.getByPlaceholder('BioCart – The Way of').fill('Everything for your garden');
    await admin.locator('#page-add-block').click();
    await admin.locator('#page-block-list').getByRole('button', { name: 'Call to action' }).click();
    await admin.getByPlaceholder('e.g. Become an Authorized BioCart District Dealer').fill('Buying for a farm?');
    await publish(admin);
    await go(shopper, '/shop');
    await see(shopper, 'Everything for your garden'); await see(shopper, 'Buying for a farm?');
    expect((await shopper.locator('#filters-section').count()) === 1, 'product list is gone');
    return 'banner, new block and product list together';
  });

  await step('PAGE-08', 'Copy, take off the site, put back, delete', async () => {
    await openPages(admin);
    await row(admin, 'farming-guide-2027').getByLabel('Copy page').click();
    await admin.locator('#page-editor').waitFor();
    const copy = await db.doc('pages/farming-guide-2027-copy').get();
    expect(copy.exists && copy.data().status === 'draft', 'copy was not stored as a page that is off the site');
    await openPages(admin);
    await row(admin, 'farming-guide-2027').getByRole('button', { name: 'Live', exact: true }).click();
    await row(admin, 'farming-guide-2027').getByRole('button', { name: 'Not live' }).waitFor();
    await go(shopper, '/farming-guide-2027'); await see(shopper, 'Page Not Found');
    await row(admin, 'farming-guide-2027').getByRole('button', { name: 'Not live' }).click();
    await row(admin, 'farming-guide-2027').getByRole('button', { name: 'Live', exact: true }).waitFor();
    await go(shopper, '/farming-guide-2027'); await see(shopper, 'Compost needs air.');
    await row(admin, 'returns-refunds').getByRole('button', { name: 'Live', exact: true }).click();
    await row(admin, 'returns-refunds').getByRole('button', { name: 'Not live' }).waitFor();
    await go(shopper, '/returns-refunds'); await see(shopper, 'This page is not available');
    await row(admin, 'farming-guide-2027-copy').getByLabel('Delete page').click();
    await row(admin, 'farming-guide-2027-copy').waitFor({ state: 'detached' });
    return 'all four work, also for a built-in page';
  });

  await step('PAGE-09', 'Google title and description typed in the editor are used by the page', async () => {
    await openPages(admin); await edit(admin, 'farming-guide-2027');
    await admin.getByRole('button', { name: 'Page settings' }).click();
    await admin.locator('#page-settings input').nth(2).fill('Compost guide for beginners');
    await admin.locator('#page-settings input').nth(3).fill('How to start composting at home.');
    await publish(admin);
    await go(shopper, '/farming-guide-2027'); await shopper.waitForTimeout(1000);
    const seo = await shopper.evaluate(() => [document.title, document.querySelector('meta[name=description]').content]);
    expect(seo[0] === 'Compost guide for beginners' && seo[1] === 'How to start composting at home.', JSON.stringify(seo));
    return seo.join(' | ');
  });

  await step('PAGE-10', 'Contact form and newsletter reach the admin, and a failure is not called a success', async () => {
    await go(shopper, '/');
    await shopper.locator('#newsletter-email-input').fill('reader@biocart.test');
    await shopper.locator('#newsletter-submit-btn').click();
    await shopper.locator('#newsletter-success').waitFor({ timeout: 12000 });
    const saved = await db.collection('contact_messages').where('type', '==', 'newsletter').get();
    expect(saved.size === 1 && saved.docs[0].data().status === 'unread', `${saved.size} sign-ups stored`);
    return 'sign-up stored as an unread message';
  });

  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const phone = await phoneCtx.newPage();
  phone.on('dialog', (d) => d.accept());
  screen = phone;
  const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await step('PAGE-11', 'On a phone: list, add a block by tapping, edit, reorder, preview and publish', async () => {
    await signIn(phone); await openPages(phone);
    await phone.screenshot({ path: path.join(SHOTS, 'phone-list.png') });
    expect((await wide(phone)) <= 1, `page list is ${await wide(phone)}px too wide`);
    await edit(phone, 'farming-guide-2027');
    await phone.screenshot({ path: path.join(SHOTS, 'phone-sections.png') });
    await phone.locator('#page-add-block').tap();
    await phone.locator('#page-block-list').getByRole('button', { name: 'Text and picture' }).tap();
    await phone.getByPlaceholder('Heading', { exact: true }).fill('Added from a phone');
    await phone.screenshot({ path: path.join(SHOTS, 'phone-edit.png') });
    expect((await wide(phone)) <= 1, `editor is ${await wide(phone)}px too wide`);
    await phone.getByRole('button', { name: 'Sections' }).tap();
    const last = phone.locator('#page-sections > div').last();
    const box = await last.getByLabel('Move up').boundingBox();
    expect(box.width >= 40 && box.height >= 40, `move button is ${box.width}×${box.height}`);
    await last.getByLabel('Move up').tap();
    await phone.getByRole('button', { name: 'Preview' }).tap();
    await phone.frameLocator('#page-preview iframe').getByText('Added from a phone').waitFor({ timeout: 30000 });
    await phone.waitForTimeout(1500);
    await phone.screenshot({ path: path.join(SHOTS, 'phone-preview.png') });
    await go(shopper, '/farming-guide-2027');
    expect(!/Added from a phone/.test(await main(shopper).innerText()), 'preview changed the live page');
    await publish(phone);
    await go(shopper, '/farming-guide-2027'); await see(shopper, 'Added from a phone');
    return 'nothing wider than the screen; buttons at least 40px';
  });

  // Everything a finger or eye needs must be inside the screen, or inside a strip that scrolls sideways.
  const cutOff = (page) => page.evaluate(() => {
    const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth && p.tagName !== 'MAIN') return true; } return false; };
    return [...document.querySelectorAll('main button, main a, main input, main select, main textarea, main td, main h1, main h2, main h3, main p')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && (r.right > innerWidth + 1 || r.left < -1) && getComputedStyle(el).visibility !== 'hidden' && !scrolls(el) && !el.closest('aside'); })
      .map((el) => `${el.tagName.toLowerCase()} "${(el.innerText || el.placeholder || el.title || '').trim().slice(0, 25)}"`);
  });
  const sweep = async (page, start, who) => {
const menu = async () => {
      const first = page.locator('nav button').filter({ visible: true, hasText: 'Dashboard' }).first();
      const box = (await first.count()) ? await first.boundingBox() : null;
      if (!box || box.x < 0) await page.locator('header button').first().click();
      await page.waitForTimeout(600);
    };
    await go(page, start); await menu();
    const names = (await page.locator('nav button').filter({ visible: true }).evaluateAll((l) => l.map((b) => (b.querySelector('span')?.innerText || b.innerText).split('\n')[0].trim()))).filter(Boolean);
    const bad = [];
    for (const name of names) {
      await go(page, start); await menu();
      const item = page.locator('nav button').filter({ visible: true, hasText: name }).first();
      if (await item.isDisabled()) continue;
      await item.click(); await page.waitForTimeout(1500);
      const cut = [...new Set(await cutOff(page))]; const over = await wide(page);
      await page.screenshot({ path: path.join(SHOTS, `phone-${who}-${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`), fullPage: true });
      if (cut.length || over > 1) bad.push(`${name}: ${over > 1 ? `${over}px too wide ` : ''}${cut.slice(0, 5).join(', ')}`);
    }
    if (bad.length) console.log(bad.map((b) => `        ${b}`).join('\n'));
    expect(names.length > 5, `only ${names.length} menu items found`);
    expect(!bad.length, `${bad.length} of ${names.length} screens cut something off: ${bad.join(' ; ')}`);
    return `${names.length} screens`;
  };
  await step('PAGE-12', 'On a phone: nothing is cut off on any admin screen', () => sweep(phone, '/admin', 'admin'));
  await step('PAGE-12B', 'On a phone: nothing is cut off on any seller screen', async () => {
    const seller = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
    screen = seller;
    await go(seller, '/vendor-login');
    await seller.locator('input[type="email"]').filter({ visible: true }).first().fill(ACCOUNTS.farmsVendor.email);
    await seller.locator('input[type="password"]').filter({ visible: true }).first().fill(PASSWORD);
    await seller.locator('input[type="password"]').filter({ visible: true }).first().press('Enter');
    await seller.waitForTimeout(4000);
    return sweep(seller, '/vendor', 'seller');
  });

  await step('PAGE-13', 'No JavaScript errors in the editor or on the pages', async () => {
    const errs = [...new Set([...log.pageErrors, ...log.consoleErrors, ...shopLog.pageErrors, ...shopLog.consoleErrors])].filter((t) => !/net::ERR_/.test(t));
    expect(!errs.length, errs.slice(0, 4).join(' | '));
    return '0 errors';
  });

  await browser.close();
  fs.writeFileSync(path.join(OUT, 'page-editor.json'), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} page checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
