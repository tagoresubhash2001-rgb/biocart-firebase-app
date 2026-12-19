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

## CEO dashboard

| # | Check | Status |
|---|---|---|
| E1 | Numbers come from real Firestore data (no hard-coded metrics) | Admin dashboard reads live collections; the only fake number found (4.8 default rating) was removed. |
