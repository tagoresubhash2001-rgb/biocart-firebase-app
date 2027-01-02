// Runs inside `firebase emulators:exec` (see run.cjs): seed → rules tests → flow tests → optional page crawl.
const { spawn } = require('child_process');
const path = require('path');
const { serveDist } = require('./lib.cjs');
const { seed } = require('./seed.cjs');

const ROOT = path.join(__dirname, '..', '..');
const args = process.argv.slice(2);
const pagesArg = args.find((a) => a.startsWith('--pages'));

(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('Not running inside the Firebase emulators — refusing to continue.'); process.exit(2); }
  await seed();
  console.log('Emulators seeded with test data.');
  const { srv, base } = await serveDist(path.join(ROOT, 'dist-e2e'));
  // async on purpose: this process also serves the site, so it must stay responsive while a test runs
  const node = (file, extra = []) => new Promise((resolve) => spawn(process.execPath, [path.join(__dirname, file), ...extra], { cwd: ROOT, stdio: 'inherit', env: process.env }).on('exit', (code) => resolve(code ?? 1)));
  const summary = [];
  const only = args.find((a) => a.startsWith('--only='))?.split('=')[1]; // e.g. --only=staff-roles.cjs while working on one area
  if (only) { for (const file of only.split(',')) summary.push([file, await node(file, [base])]); } // round2.cjs prints an order that flows.cjs places
  else if (!args.includes('--pages-only')) {
    console.log('\n===== Security rules =====');
    summary.push(['Security rules', await node('rules.cjs')]);
    console.log('\n===== Browser flows (customer → vendor → admin) =====');
    summary.push(['Browser flows', await node('flows.cjs', [base])]);
    console.log('\n===== Round-2 role checks (login, reset, bank, print, quantity/SEO, live sync) =====');
    summary.push(['Round-2 role checks', await node('round2.cjs', [base])]);
    console.log('\n===== RBAC, Portal Routing & New Vendor Onboarding E2E =====');
    summary.push(['RBAC & Vendor Onboarding', await node('rbac-onboarding.cjs', [base])]);
    console.log('\n===== 4-picture product theme =====');
    summary.push(['Product photo theme', await node('photo-theme.cjs', [base])]);
    console.log('\n===== Staff roles, logins and attendance =====');
    summary.push(['Staff roles', await node('staff-roles.cjs', [base])]);
    console.log('\n===== Page management =====');
    summary.push(['Page management', await node('page-editor.cjs', [base])]);
    console.log('\n===== Order items checklist and order slip =====');
    summary.push(['Order items', await node('order-items.cjs', [base])]);
    console.log('\n===== Printing orders =====');
    summary.push(['Vendor print', await node('vendor-print.cjs', [base])]);
    console.log('\n===== Vendor admin and "Desktop site" phone =====');
    summary.push(['Vendor admin', await node('vendor-admin.cjs', [base])]);
    console.log('\n===== First day of a new seller, and customer returns =====');
    summary.push(['First day', await node('first-day.cjs', [base])]);
  }
  if (pagesArg) {
    console.log('\n===== Page × viewport crawl =====');
    const keys = pagesArg.includes('=') ? pagesArg.split('=')[1].split(',') : ['iphone13', 'pixel7', 'ipad-portrait', 'ipad-landscape', 'laptop', 'desktop-chromium', 'desktop-firefox'];
    // a few viewports at a time keeps the whole crawl well under an hour
    const queue = [...keys]; const codes = [];
    await Promise.all([0, 1, 2].map(async () => { while (queue.length) { const k = queue.shift(); codes.push(await node('pages.cjs', [base, k])); } }));
    summary.push(['Page crawl (crash-free)', codes.every((c) => c === 0) ? 0 : 1]);
    summary.push(['Report', await node('report.cjs')]);
  }
  srv.close();
  console.log('\n===== Summary =====');
  for (const [name, code] of summary) console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}`);
  process.exit(summary.some(([, c]) => c !== 0) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
