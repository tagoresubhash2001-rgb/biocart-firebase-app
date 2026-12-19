# BioCart — Business Workflow & Architecture

_Updated 19 Dec 2026 (launch-week pass). Describes what the code does today, not plans._

## 1. Systems

| Piece | Tech | Where |
|---|---|---|
| Website (customer, vendor console, admin console) | React 19 + Vite 6 + Tailwind 4, single-page app | Firebase Hosting → https://biocart.in |
| Database | Cloud Firestore (single source of truth) | project `bio-cart` |
| Files | Firebase Storage (public product images; private vendor submissions; APK releases) | `bio-cart.firebasestorage.app` |
| Server logic | Cloud Functions v2, Node 22, region `asia-southeast1` | `functions/src` |
| Payments | Cashfree (webhook → `payment_webhook_events`) | `functions/src/payments*` |
| Courier | EKART (unchanged this week — owner verifies separately) | `functions/src/ekart.ts` |
| Vendor Android app | Kotlin + Compose, package `in.biocart.vendor` | `android-vendor/` |

All money is stored as integer **paise**. Clients never write orders, wallets, ledgers or published products directly — only Cloud Functions do (enforced by `firestore.rules`).

## 2. Order flow (parent order + one sub-order per vendor)

```
Customer checkout ──► createOrder (function)
   orders/{orderId}                      parent: customer, address, totals, status
   orders/{orderId}/vendor_orders/{vendorId}   one per vendor: only that vendor's items + payout split
```

* Every product price/stock/sellability is re-checked on the server (`isProductApproved`, stock reservation) — the client cart is never trusted.
* Payment confirmed (Cashfree webhook or COD) → parent `confirmed`, each vendor order `new`.
* **Routing:** each vendor gets exactly one notification (`notifications/{deterministic id}`) and one push to *their own* device tokens (`vendor_push_tokens/{uid}/tokens`). A vendor can only read their own `vendor_orders` and notifications (rules + tested).
* Vendor moves their sub-order: `new → accepted → processing → packed → shipped → delivered` (or `rejected` / `cancelled`). Shipment status (`pickup_pending → in_transit → out_for_delivery → delivered`, RTO states) is synced from EKART.
* Parent status is **derived** from the sub-orders (`partially_shipped`, `shipped`, `partially_delivered`, `delivered`…). Nobody can force it by hand.
* **Customer updates (new this week):** trigger `notifyCustomerOrderUpdate` writes one notification per real change (accepted, packed, shipped, out for delivery, delivered, rejected, cancelled) — shown live in the customer Dashboard.

One shared status vocabulary lives in `src/constants/orderStatus.ts` (labels for parent, seller and shipment statuses), used by customer Dashboard and Vendor Orders.

## 3. Money flow

Per vendor order: `subtotal − commission (vendor rate, bps) − courier estimate (held)` = vendor payable.
Paid → wallet *pending*; delivered → *ready for Tuesday payout*; cancellations release holds. Ledger entries in `financial_ledger`, company commission in `company_wallet`, payouts in `settlement_cycles` / `vendor_settlements`. Covered by `tests/backend/money-flow.e2e.cjs` (65 checks) and `functions/test/ledger-flow.test.js`.

## 4. Catalog / approval flow (vendors never publish directly)

1. **Single product (vendor Products screen)** → saved hidden, `approvalStatus: pending`.
2. **Bulk Upload (vendor "Bulk Upload" menu, or "Upload Bulk Products" button)** → up to **200 products** per batch, saved as drafts, per-row validation, CSV template/import, photos shrunk in the browser, submit once (retry-safe) → `vendor_catalog_submissions` with status `PENDING_REVIEW`. Images stay private until published.
3. **Admin → Vendor Catalog Approvals**: batch list (vendor, date, count, waiting), filter by batch, select many → *Approve & publish*, *Approve only*, *Ask for changes* (reason), *Reject* (reason), or review one at a time with edits. Function `reviewVendorCatalogBatch` (admin only, 5 in parallel, per-item result).
4. Publish creates `products/vendor_{submissionId}` (approved, visible) + `inventory` record. Vendor sees per-product status and can fix & resubmit.
5. **Edits to a live product (new this week):** vendor edits go into `pendingChanges`; the live listing keeps the approved version until an admin presses **Approve edits** (`reviewProductChange`). Rules block vendors from writing live products directly.

Visibility rule (one function on client `src/utils/productVisibility.ts`, mirrored on server): hidden if inactive/archived/suspended; if `approvalStatus` exists it must be `approved`; vendor-created products without approval are never shown.

## 5. Sync / caching

* Screens use Firestore `onSnapshot` live listeners. Admin product list uses one shared listener (no duplicates).
* Cart items are re-priced from live product data; removed/unapproved items are dropped with a message.
* `index.html` is served `no-cache` so a new deploy is picked up on next load; hashed JS/CSS are cached for a year (safe — names change every build).

## 6. Vendor Android app

Mirrors the web vendor console: Dashboard, Orders, Returns & Cancellations, Bulk Upload (200), Catalog history, Inventory/Stock, Shipping, Notifications, Wallet, Settings, Store (Coming Soon). Notification taps deep-link to the order even when the app was closed. Updates are distributed from **Admin → App Releases** (APK in Storage + manifest `app_releases/vendor_android_current`, SHA-256 checked on server and on device), installed through Android's own installer.
