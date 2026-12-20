# BioCart — Final Launch Readiness Report (20 Dec 2026)

## Verdict

**Website, rules and core server changes are live on `bio-cart` / https://biocart.in.** Ready for the owner's courier check and launch, with the open items listed in §5. Nothing below is claimed as tested unless a test or live check was actually run.

## 1. What changed (Git)

Branch `release/vendor-ecosystem-live-2026-12-18` (pushed to GitHub `tagoresubhash2001-rgb/biocart-firebase-app`), which already contains everything from GitHub `main` (e855c7c) merged in.

| Commit | What |
|---|---|
| 3c94a8a | Dec 18 live work committed as-is (it had been deployed but never committed) |
| a06f3dd | Merge of 22 newer commits from GitHub `main` (conflicts resolved, nothing dropped) |
| 0eea108 | Sync fixes: approval/visibility, live cart prices, cache headers, live-edit approval |
| b9c78e2 | Targeted routing, shared status labels, customer order notifications, tests |
| f76a636 | Bulk upload 200, CSV import, admin batch review |
| c7fbc31 | Android v1.0.1 (200 limit, Returns, Store screens) |
| 3e611cf | Reports |

## 2. Tests run before deploy

| Suite | Result |
|---|---|
| Web type-check (`tsc --noEmit`) + production build | pass |
| Functions tests (`npm --prefix functions run test`) | **25/25** (incl. 200-product batch, bulk approve 198 + reject 2) |
| Order/money/routing e2e (`node tests/backend/money-flow.e2e.cjs`) | **65/65** (incl. 3-vendor routing, push isolation, edit approval) |
| Firestore/Storage rules (emulator) | **5/5** |
| Android unit tests + signed release build | **5/5**, APK verified with `apksigner` / `aapt2` |

## 3. Deploy record

| Step | Result |
|---|---|
| Backup before deploy | Full JSON copy of all 206 Firestore documents in 27 collections → `D:\biocart (2)\backups\firestore-2026-12-19-2219\` (cloud export not possible: bucket region `us-east1` unsupported by Firestore export; no `gcloud`) |
| Firestore rules + indexes, Storage rules | deployed |
| Cloud Functions | New: `reviewVendorCatalogBatch`, `reviewProductChange`, `notifyCustomerOrderUpdate` created. Google's regional CPU / per-minute quota rejected the bulk update of ~40 existing functions; they kept running their previous version (no outage) and were re-deployed one at a time — see §3a. |
| Hosting | deployed; live checked: new bundle `index-Cv8Zr9Zj.js` served, `index.html` `no-cache`, JS `immutable`, HSTS/X-Frame-Options present, shop loads with no console errors |
| APK v1.0.1 | built & signed (versionCode 2, signer SHA-256 `dcc6e9f2…fbf1`, file SHA-256 `8C83EB22…4DF8`), copy at `D:\biocart (2)\releases\biocart-vendor-1.0.1.apk`. **Published 20 Dec 2026** — see §3b. |

### 3a. Cloud Functions — final state (checked 20 Dec 2026)
* All **57** functions in `asia-southeast1` are `ACTIVE`; each was updated between 19 Dec 22:26 and 20 Dec 01:16 IST.
* A second `firebase deploy --only functions` on 20 Dec reported **57/57 "Skipped (No changes detected)"**, i.e. every deployed function already matches commit `3e611cf`. No failures, nothing created or deleted.

### 3b. Vendor APK v1.0.1 publish (20 Dec 2026)
* Live release: **v1.0.1, Code 2**, optional (not mandatory), set live. Storage path `app_releases/vendor-android/android_v2_1.0.1/biocart-vendor-1.0.1.apk`.
* Verified: the live download was fetched and hashed — SHA-256 `8C83EB22…4DF8`, 15,633,065 bytes, identical to the signed build.
* Incident during publish: a first attempt was saved with the form's default version fields (**v1.0.0 / Code 1**), which overwrote the `android_v1_1.0.0` release record and its Storage file with the 1.0.1 binary. It was then re-published correctly as v1.0.1 / Code 2 (now current). Consequences:
  * The history entry "v1.0.0 / Code 1" (notes "new verssion") now points to the **1.0.1 binary**, so "Rollback / Set v1.0.0 Live" would not restore the real 1.0.0 app.
  * The original 1.0.0 APK (SHA-256 `dfbf75e4…6ad7`) is no longer in Storage and there is no local copy; it can be rebuilt from commit `3c94a8a` if ever needed.
  * Cause: the admin form's controlled fields default to 1.0.0 / 1 and are easy to submit unchanged. Suggested follow-up: default Version Code to (current + 1) and refuse a versionCode that is not higher than the live one.

### 3c. GitHub
* `main` fast-forwarded `e855c7c → 3e611cf` on 20 Dec (owner approved; no force push). `main` = release branch.

## 4. Rollback

* Website: Firebase Console → Hosting → previous release → Rollback.
* Functions: redeploy from commit `3c94a8a` (`firebase deploy --only functions`).
* Rules: redeploy `firestore.rules` from `3c94a8a`.
* Data: JSON backup above (read-only copy; restore by script if ever needed).
* APK: Admin → App Releases → Deactivate v1.0.1. Note: the "v1.0.0" entry now holds the 1.0.1 binary (see §3b), so a true 1.0.0 rollback needs a rebuild from `3c94a8a`.

## 5. Open items (owner decisions / not verified)

1. **"test product"** (`prod-1794048280938`) is live at ₹1 (99% off, Best Seller). Owner chose to leave it unchanged.
2. The 18 original BioCart products carry stored ratings (e.g. 4.8, 224 reviews) that are not from real reviews. Owner chose to leave them unchanged.
3. Android on-device checks (install/update, notification permission prompt, tap-to-open) **not verified** — no phone or emulator connected.
4. Real Cashfree payment and real EKART booking/label **not verified** — owner's courier check.
5. No Store Audit module exists in the code; not built.
6. Main JS bundle still ~760 KB (see Performance report).
7. Merge of the release branch into GitHub `main` — **done** (fast-forward to `3e611cf`, 20 Dec).
8. Mislabelled "v1.0.0" release entry (holds the 1.0.1 binary) — **Deactivated** on 20 Dec at the owner's request; v1.0.1 remains the live release. Original 1.0.0 APK not recoverable from Storage (§3b).
9. In-app update prompt from 1.0.0 → 1.0.1 on a real phone **not verified** (no device).
