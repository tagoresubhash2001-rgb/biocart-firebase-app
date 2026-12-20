# BioCart — Role-Based Acceptance Tests (19 Dec 2026)

Legend: **PASS-auto** = automated test ran and passed on this PC · **PASS-live** = checked on https://biocart.in after deploy · **BUILT** = code done, type-checks, but not clicked through with a real account · **NOT VERIFIED** = could not be checked, reason given.

## Customer

| # | Check | Status |
|---|---|---|
| C1 | Shop/Home/Product page show only approved, active products | PASS-auto (visibility rule mirrors server `isProductApproved`) |
| C2 | Cart prices refresh when admin changes price; removed product leaves cart with a message | BUILT |
| C3 | Order with items from 3 vendors splits into 3 vendor orders, totals correct | PASS-auto (ROUTE-3V-split) |
| C4 | Customer gets order updates (accepted/packed/shipped/out for delivery/delivered/cancelled) in Dashboard, once each | PASS-auto (ROUTE-3V-customer) + BUILT UI |
| C5 | Ratings show "No reviews yet" instead of a fake 4.8 | BUILT |
| C6 | Real payment (Cashfree) end-to-end | NOT VERIFIED — needs a real payment; owner to test |

## Vendor (web + Android)

| # | Check | Status |
|---|---|---|
| V1 | Vendor gets only their own new order (1 notification, 1 push to own devices) | PASS-auto (ROUTE-3V-notify/push/isolation) |
| V2 | Vendor cannot read another vendor's orders/notifications/images | PASS-auto (rules 5/5) |
| V3 | Bulk Upload: 200 products, drafts, per-row errors, CSV import, submit once, retry safe | PASS-auto (functions test 200 batch + retry) / BUILT UI |
| V4 | "Upload Bulk Products" button on Products screen | BUILT |
| V5 | Edits to a live product wait for admin approval; live listing unchanged meanwhile | PASS-auto (BC-ADM-032, SYNC-01) |
| V6 | Menu: Inventory, Returns & Cancellations, Store (Coming Soon), Download App | BUILT |
| V7 | Download App page shows only Download / Latest release date / Update status | BUILT |
| V8 | Android v1.0.1: builds, signed with same key as v1.0.0, unit tests | PASS-auto (5/5, apksigner verified) |
| V9 | Android install/update on a phone, notification permission prompt, tap-to-open order when app closed | NOT VERIFIED — no Android phone/emulator connected to this PC |

## Admin

| # | Check | Status |
|---|---|---|
| A1 | Batch list (vendor, date, count, waiting) and filter by batch | BUILT |
| A2 | Select many → Approve & publish / Approve only / Ask for changes / Reject (reason required) | PASS-auto (198 published + 2 rejected in one test, vendor blocked) |
| A3 | Approve / reject a vendor's edit to a live product | PASS-auto + BUILT buttons |
| A4 | Approving a vendor product makes it visible in shop + homepage | BUILT (was the cause of "approved but not showing") |
| A5 | Publish APK v1.0.1 in App Releases | see final report |

## Finance

| # | Check | Status |
|---|---|---|
| F1 | Commission, courier hold, payout, cancellations — paise exact | PASS-auto (money-flow 65/65, ledger tests) |

## Warehouse / Store Audit

| # | Check | Status |
|---|---|---|
| W1 | Store Audit module | NOT PRESENT — no Store Audit module exists in the code (checked web, functions, Android). Not invented this week; inventory/stock screens exist for vendors and admin. |

## Round 2 — live client issues (20 Dec 2026)

Automated run on this PC against the local Firebase emulators (live data never touched): security rules all PASS, customer → vendor → admin flows **30/30**, round-2 role checks **19/19** (`tests/e2e/round2.cjs`), server tests 31/31, money-flow 65/65, Android unit tests pass.

| # | Check | Status |
|---|---|---|
| R1 | Root cause of "login fails / reset mail never arrives": the live vendor account was created with Google, so it has **no password** — Firebase accepts the reset request but sends nothing | Found (Auth console); reset mail **does** arrive for password accounts (tested to a real inbox) |
| R2 | Wrong password → clear message that also says "use Continue with Google" | PASS-auto (R2-AUTH-01) |
| R3 | Forgot password on login screen sends a reset mail (email typed in capitals/spaces is normalised) | PASS-auto (R2-AUTH-02) |
| R4 | Vendor Settings → Account & Security shows sign-in methods; "Send reset link" sends | PASS-auto (R2-VEN-01) |
| R5 | Google-only vendor: Settings explains there is no password and can **create one**; then email+password login and reset both work (same account) | PASS-auto (R2-GOO-01…04) — bug found by this test and fixed (create-password used a method Firebase refuses with EMAIL_EXISTS) |
| R6 | Edit business profile saves | PASS-auto (R2-VEN-02) |
| R7 | Vendor saves bank details: full number only in the admin-only private record, masked "•••• 9012" on the vendor record, status "pending" | PASS-auto (R2-VEN-03) |
| R8 | Wrong IFSC refused; another vendor cannot change your bank account; vendor cannot self-verify; admin verifies → "verified" | PASS-auto (R2-VEN-04, R2-ADM-01) |
| R9 | Order Slip prints **only that order**, 1 page on A4, A5, Letter and 4×6 label; no paper size forced; stays "slip only" while a phone's print dialog is open | PASS-auto (R2-PRINT-01, PDFs in qa-report/round2) — 3 print bugs found and fixed (Print button off-screen on tall slips, slip-only mode dropped after 60 s, beige page background printed) |
| R10 | Real thermal / office printer output | NOT VERIFIED — no printer connected; checked with PDFs of each size |
| R11 | Bulk upload asks "Quantity in one pack" + unit (g, kg, ml, L, pcs, pack); server refuses a product without it | PASS-auto (R2-CAT-01/02) |
| R12 | Quantity shows under the price on product card and product page | PASS-auto (R2-CUS-01) |
| R13 | SEO title + description generated automatically when the vendor leaves them blank (≤60 / ≤158 chars, keyword based) | PASS-auto (R2-CAT-02, functions product-text tests) |
| R14 | Admin flags (Best Seller / New Arrival / Featured), promotion ribbons and product promotions change the customer home page live, no reload | PASS-auto (R2-SYNC-01/02) |
| R15 | Android v1.0.2 (code 3): "Continue with Google" button, friendly login errors, quantity field; signed with the same key | PASS-auto (build, unit tests, apksigner: SHA-256 dcc6e9f2…fbf1) |
| R16 | Android Google sign-in and login on a real phone | NOT VERIFIED — no Android phone/emulator on this PC; needs one tap-through on a phone |
| R17 | Go-live (20 Dec 2026, owner approved) | Website released to biocart.in (live build index-cjq3yn_q.js verified); all 59 Cloud Functions ready; APK 1.0.2 code 3 LIVE in Admin (uploaded SHA-256 b9ef4f35…ceaf = local build) |

**Deploy incident, 20 Dec 2026 ~08:40–08:55 UTC:** a full `firebase deploy --only functions` rolled out ~58 new revisions at once and hit Google Cloud's regional CPU quota ("Quota exceeded for total allowable CPU per project per region"). Functions whose rollout failed answered 503, including createOrder / createCashfreeOrder (checkout). Fixed by redeploying checkout first, lowering every function to maxInstances 2 (configured CPU 194 → ~148) and redeploying the rest in batches of 3. No order, checkout session or payment event was created or changed in that window (checked in live Firestore), so nothing got stuck. From now on deploy functions with `scripts/deploy-functions-batched.ps1`, never all at once.

## CEO dashboard

| # | Check | Status |
|---|---|---|
| E1 | Numbers come from real Firestore data (no hard-coded metrics) | Admin dashboard reads live collections; the only fake number found (4.8 default rating) was removed. |
