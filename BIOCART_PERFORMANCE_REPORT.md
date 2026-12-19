# BioCart — Performance Report (19 Dec 2026)

## Measured (production build, `npm run build`)

| File | Live before (bytes) | New build (bytes) | Notes |
|---|---|---|---|
| `index-*.js` (main app) | 759,426 | 762,850 | +3 KB: new live-sync, notifications panel, status labels |
| `firebase-*.js` | 724,253 | 724,302 | same |
| `ui-*.js` | 197,614 | 197,780 | same |
| `VendorConsole-*.js` | lazy | 625,116 | only loaded by vendors |
| `AdminConsole-*.js` | lazy | 538,716 | only loaded by admins |
| CSS | — | 173,810 (25 KB gzip) | |

Gzip sizes for the first page: index ≈ 216 KB, firebase ≈ 178 KB, ui ≈ 57 KB.

Admin, Vendor, Dashboard, Shop, Home, About, Contact, Blogs etc. are already code-split (loaded only when opened).

## Fixed this week (runtime, not bundle)

* **Listener leak / duplication:** Admin product list opened one Firestore listener per screen; now one shared, reference-counted listener that closes 30 s after the last screen leaves.
* **Stale data:** cart and product details now follow live product data instead of old localStorage copies.
* **Cache:** `index.html` was cached for 1 hour (users kept the old app after deploys) → now `no-cache`; hashed JS/CSS cached 1 year (immutable); images 1 day + stale-while-revalidate (were wrongly "immutable for 1 year", so a changed image with the same name never updated).
* **Vendor bulk upload:** photos are compressed in the browser (max 1600 px, WebP/JPEG 85%) before upload — typical phone photo 3–6 MB → a few hundred KB; 200 products are shown 20 per page so the form stays responsive.

## Not done (honest) — recommended next

1. Main bundle (~760 KB raw) still includes the 52 KB sample-product file (Home/Shop/AdminService import it) and all customer modals. Moving those to lazy imports would save roughly 60–100 KB. Not done this week to avoid risk two days before launch.
2. No Lighthouse/real-device timing was recorded (no device; headless measurements of a Firebase-auth app are not representative). Numbers above are file sizes only.
