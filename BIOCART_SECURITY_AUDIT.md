# BioCart — Security Audit (launch week, 19 Dec 2026)

Method: read of `firestore.rules`, `storage.rules`, every callable in `functions/src`, plus automated tests. Nothing was weakened to make a test pass.

## Tests run (evidence)

| Suite | Command | Result |
|---|---|---|
| Firestore + Storage rules (emulator) | `firebase emulators:exec --project bio-cart-rules-test --only firestore,storage "node --test tests/security/rules.test.cjs"` | **5/5 pass** |
| Functions unit/integration | `npm --prefix functions run test` | **25/25 pass** |
| Order / money / routing end-to-end (in-process) | `node tests/backend/money-flow.e2e.cjs` | **65/65 pass** |

The rule-test log contains many `PERMISSION_DENIED` lines — those are the attacks the tests try and expect to be blocked.

## Fixed this week

| ID | Problem | Fix |
|---|---|---|
| SEC-W1 | A vendor could change the content/price of an already **approved, live** product directly from the browser — customers saw it instantly without admin review. | Rules: vendors may only update products that are not live (`active == false` and not approved). Server `submitProductChange` puts live edits into `pendingChanges`; only admin `reviewProductChange` applies them. Tested (BC-ADM-032, SYNC-01). |
| SEC-W2 | Vendors could write `reviews` on product docs. | Removed from vendor-editable keys. |
| SEC-W3 | `submitProductChange` accepted suspended admins / did not check vendor team ownership consistently. | Requires active admin; vendor ownership via shared `callerOwnsVendor`. |
| SEC-W4 | Duplicate vendor notifications for one order. | One deterministic notification id per vendor/order/event; push deduped. |
| SEC-W5 | Security headers missing on hosting. | Added `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Strict-Transport-Security`. |
| SEC-W6 | Bulk catalog review. | `reviewVendorCatalogBatch` is admin-only, max 200 ids, reason required to reject/revise; vendor call rejected (tested). |

## Confirmed OK (unchanged)

* Orders, wallets, ledgers, settlements, published products: **no client writes**; functions only.
* Vendor A cannot read vendor B's `vendor_orders`, notifications, push tokens or private catalog images (tests).
* Notifications: only owner reads; client can only flip read flags.
* App releases: anyone signed in reads the active manifest; only functions write; APK SHA-256 verified on server and on device.
* Payment webhooks verified server-side; order totals recomputed on server.

## Open items / risks (honest)

1. `products` collection is **readable by anyone** (`allow read: if true`) — needed for the public shop, but it means hidden/unapproved product docs can be read by someone who knows the id via the API. Display is filtered; no secrets are stored on products. Tightening needs a query change on every shop screen — left for after launch.
2. A product named **"test product"** (`prod-1794048280938`, vendor-created, approved, active) is live on the shop. I did not delete production data — **admin should deactivate it** in Admin → Products.
3. Three unused helper functions in `firestore.rules` (compiler warnings only).
4. One Firestore index exists in the project but not in `firestore.indexes.json` (not deleted; harmless).
5. On-device Android security behaviour (install prompt, notification permission dialog) could not be tested — no phone/emulator attached to this PC.
6. A full cloud-side Firestore export could not be made (the storage bucket is in `us-east1`, which Firestore export does not accept, and `gcloud` is not installed). Instead a **complete JSON copy of all 206 documents** was saved before deploying: `D:\biocart (2)\backups\firestore-2026-12-19-2219\`.
