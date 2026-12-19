# BIOCART – FINAL PRODUCTION COMPLETION & LAUNCH REPORT

**Date:** 2026-12-18  
**Project Directory:** `D:\biocart (2)\biocart`  
**Git Branch:** `release/vendor-ecosystem-live-2026-12-18` (branched from `main` @ `956e4da`)  
**Firebase Project:** `bio-cart` (`Project Number: 941267141960`)  
**Cloud Functions Region:** `asia-southeast1`  
**Production Website:** `https://biocart.in/` (`https://bio-cart.web.app/`)  
**Android Package:** `in.biocart.vendor` (`versionName: 1.0.0`, `versionCode: 1`)  
**Final Release Decision:** **LIVE ON FIREBASE PRODUCTION (`bio-cart`) — WEB, BACKEND, RULES & APK DISTRIBUTION LIVE; ON-DEVICE ANDROID RUNTIME CHECKS BLOCKED (NO ATTACHED DEVICE / WHPX EMULATOR)**

---

## 1. Original Project Status

At baseline discovery (`Phase 0`):
- Existing production BioCart marketplace (`https://biocart.in/`, `https://bio-cart.web.app/`, 40 Cloud Functions in `asia-southeast1`, Firestore & Storage) was operational, while Vendor Catalog Ecosystem changes lived uncommitted locally.
- Firebase project `bio-cart` had 2 Web apps (`Biocart`, `my-web-app`) and 0 Android apps registered (`android-vendor/app/google-services.json` held placeholder `0000...` config).
- Money-flow harness (`tests/backend/money-flow.e2e.cjs`) failed 9 of 42 checks (`33 PASS / 9 FAIL`).
- Legacy `VendorProducts.tsx` initialized new products as `active: true, shopVisible: true, homepageVisible: true`, and `firestore.rules` lacked several hardening guards across `products`, `inventory`, `vendor_wallets`, and `vendor_settlements`.
- No APK download center, Admin APK release workflow, in-app Android update manager, or release keystore existed.

**Pre-Release Backups Created:**
- Git release branch: `release/vendor-ecosystem-live-2026-12-18`
- Config snapshots & baseline inventory: `C:\Users\HP\.gemini\antigravity\brain\dfee0f96-b3d6-47e3-ab83-0cf3ba97072f\scratch\backup-2026-12-18\`
- Source backup archive (`685,852` bytes): `C:\Users\HP\.gemini\antigravity\brain\dfee0f96-b3d6-47e3-ab83-0cf3ba97072f\scratch\backup-2026-12-18\biocart-source-backup.zip`

---

## 2. Issues Discovered & Root Causes

| ID | Area | Issue & Root Cause | Status |
|---|---|---|---|
| **REG-01** | Firebase Android | Package `in.biocart.vendor` was unregistered on `bio-cart`; placeholder `google-services.json` present. | **PASS** (Resolved) |
| **MF-01** | EKART (`functions/src/ekart.ts`) | `createEkartShipment` rejected pickup objects storing `line1`/`address`/`street`/`zip` whereas `registerEkartPickupAddress` normalized them. | **PASS** (Resolved) |
| **MF-02** | Money-Flow E2E (`tests/backend/money-flow.e2e.cjs`) | Mock missed `GET /api/v2/addresses` & `POST /data/pricing/estimate` and expected pre-courier-hold `76500` instead of `65880` paise (`₹765 − ₹106.20`). | **PASS** (Resolved + COD check added) |
| **SEC-01** | Legacy Products (`VendorProducts.tsx`, `firestore.rules`) | Vendor create modal set `active: true, shopVisible: true, homepageVisible: true`, and `firestore.rules` needed strict pending + non-admin commission blocks. | **PASS** (Resolved) |
| **SEC-02** | Firestore & Storage Rules | Hardened `inventory`, `vendor_wallets`, `vendor_settlements`, `storage.rules` null/exists checks, and added `app_releases` read/write protection via `firestore-rules-author`. | **PASS** (Resolved) |
| **NAV-01** | Routing & Auth (`AppContext.tsx`, `RoleGuard.tsx`, `useVendor.ts`, `VendorConsole.tsx`) | `setTab` + `setSubView(null)` overwrote URL back to stale ref; `RoleGuard` lacked verified-email enforcement for vendors; `VendorConsoleContent` lacked `<AuthGuard><RoleGuard>` wrapper. | **PASS** (Resolved) |
| **UI-01** | Vendor Wallet & Notifications (`VendorDashboardHome.tsx`, `VendorWallet.tsx`, `VendorNotifications.tsx`) | Fixed 100x paise-vs-INR balance bug on dashboard home; added `vendor_settlements` table & real-time notification feed. | **PASS** (Resolved) |
| **CF-01** | Cloud Functions Quota (`functions/src/core.ts`) | Adding 14 functions (`54` total) with global `maxInstances: 5` hit Cloud Run regional CPU quota in `asia-southeast1` during bulk deploy (`54 * 5 = 270`). Reduced `maxInstances: 3` (`162`) and deployed sequentially. | **PASS** (Resolved) |
| **CORS-01** | Vendor APK Web Download (`VendorAppDownload.tsx`) | Live browser verification caught Firebase Storage `CORS: MissingAllowOriginHeader` on `fetch()` causing a `Failed to fetch` banner. Added clean `TypeError` fallback refreshing URL if needed and triggering native anchor `.apk` download without error banner + `navigator.onLine` guard. | **PASS** (Resolved) |
| **SHA-01** | APK File Integrity Checksum (`appReleases.ts`, `AdminAppReleases.tsx`, `VendorAppDownload.tsx`, `AppUpdateManager.kt`) | Added server-computed & verified `apkSha256` SHA-256 checksum on Storage upload, Firestore manifest, Vendor Download Center, and Android `AppUpdateManager` alongside `certSha256`. | **PASS** (Resolved) |
| **DEV-01** | Android Physical Device / Emulator | `adb devices -l` returned zero attached devices; local WHPX AVDs (`vc_lowend_api34`, `vc_tablet_10in_api34`) fail/hang offline on Windows 11 Home. | **BLOCKED** |

---

## 3. Fixes & Features Implemented

1. **Vendor Console — APK Download Center (`/vendor/vendor-app`):**
   - `src/components/vendor/VendorAppDownload.tsx`, wired into `VendorLayout.tsx` & `VendorConsole.tsx` under **Vendor App / Download App**.
   - Displays package (`in.biocart.vendor`), current recorded version vs latest live version (`v1.0.0`, Code `1`), release date, file size (`14.89 MB` / `15,616,677` bytes), `APK SHA-256`, `Signer SHA-256`, release notes, minimum Android OS (`Android 7.0 (API 24)`), installation steps, `Check for Updates` (`getDocFromServer`), `Download Latest APK`, `Download Latest Version`, and `Open Direct Link`.
   - Handles expired Storage download URLs via `getDownloadURL`, offline detection, and cross-origin direct download fallback cleanly.
2. **Admin Panel — Release Management (`/admin/app-releases`):**
   - `src/components/admin/AdminAppReleases.tsx`, wired into `AdminLayout.tsx` & `AdminConsole.tsx`.
   - Computes client-side `apkSha256` on `.apk` selection, uploads via `uploadBytesResumable` to Firebase Storage, invokes `publishVendorAppRelease` callable (`functions/src/appReleases.ts`) which independently verifies the Storage object size and SHA-256 checksum on the server before atomically updating `app_releases/{releaseId}` and `app_releases/vendor_android_current` (plus writing an audit log).
   - Supports **Make Mandatory / Make Optional**, **Deactivate / Activate**, and **Rollback / Set Live** via `toggleVendorAppRelease`.
3. **Android App (`android-vendor/`) In-App Live Updater:**
   - Updated `AndroidManifest.xml`, `res/xml/file_paths.xml`, `Models.kt`, `VendorRepository.kt`, `AppUpdateManager.kt`, `VendorViewModel.kt`, `MainActivity.kt`, `DashboardScreen.kt`, `ProfileSettingsScreen.kt`, and `CatalogValidationTest.kt`.
   - Compares `versionCode` & `minSupportedVersionCode` against `app_releases/vendor_android_current` (`Source.SERVER` first), supports optional vs mandatory update UX, streams download with cancel/retry progress, recovers expired URLs via `FirebaseStorage`, verifies package name (`in.biocart.vendor`), `versionCode`, v2 signing certificate (`dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1`), and `apkSha256`, checks `REQUEST_INSTALL_PACKAGES`, and launches Android's `FileProvider` package installer (`ACTION_VIEW` with `FLAG_GRANT_READ_URI_PERMISSION`).
4. **Firebase Cloud Functions, Security Rules, Storage & Web Fixes:**
   - `functions/src/core.ts` (`maxInstances: 3`), `functions/src/ekart.ts` (`vendorPickupDetails`), `functions/src/appReleases.ts` (`publishVendorAppRelease`, `toggleVendorAppRelease`), `firestore.rules`, `storage.rules`, `src/context/AppContext.tsx`, `src/guards/RoleGuard.tsx`, `src/hooks/useVendor.ts`, `src/components/vendor/VendorDashboardHome.tsx`, `src/components/vendor/VendorProducts.tsx`, `src/components/vendor/VendorWallet.tsx`, `src/components/vendor/VendorNotifications.tsx`, `src/components/layout/Footer.tsx`.

---

## 4. Firebase Android Registration & APK Details

- **Firebase Android App:** `BioCart Vendor` (`in.biocart.vendor`)
- **Firebase Android App ID:** `1:941267141960:android:84745951a149e8e1d61f7d`
- **Registered Hashes:** Debug SHA-1 `3cdb26254f7de9d8b6c6a568929a70013163b872` | Release SHA-1 `ef308b013b91bd2eb9b0237f68e70d539278575b` | Release SHA-256 `dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1`
- **Local Keystore (Outside Git):** `C:\Users\HP\.android\biocart-vendor-release.jks` (`alias: biocartVendorRelease`) with gitignored `android-vendor/keystore.properties`.
- **Debug APK:** `d:\biocart (2)\biocart\android-vendor\app\build\outputs\apk\debug\app-debug.apk`
- **Signed Release APK:** `d:\biocart (2)\biocart\android-vendor\app\build\outputs\apk\release\app-release.apk`
  - **Size:** `15,616,677` bytes (`14.89 MB`)
  - **APK SHA-256 Checksum:** `dfbf75e435484e233494ad751dc74ba48699a053aa6a56c11ab1fc6310cd6ad7`
  - **V2 Signer Certificate SHA-256:** `dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1` (`apksigner` v2 = `true`)
  - **`aapt2` Badging:** `package: name='in.biocart.vendor' versionCode='1' versionName='1.0.0'`, `minSdkVersion:'24'`, `targetSdkVersion:'35'`, permissions include `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, `REQUEST_INSTALL_PACKAGES`, `WAKE_LOCK`, `com.google.android.c2dm.permission.RECEIVE`.

---

## 5. Live Published APK Release Details (`bio-cart`)

- **Firestore Active Manifest:** `app_releases/vendor_android_current` (and release doc `app_releases/android_v1_1.0.0`)
- **Version:** `v1.0.0` (Version Code `1`, Minimum Supported Version Code `1`, Min Android `Android 7.0 (API 24)`, `mandatory: false`, `active: true`)
- **Firebase Storage Path:** `app_releases/vendor-android/android_v1_1.0.0/biocart-vendor-1.0.0.apk`
- **Live Firebase Storage Download URL:**  
  `https://firebasestorage.googleapis.com/v0/b/bio-cart.firebasestorage.app/o/app_releases%2Fvendor-android%2Fandroid_v1_1.0.0%2Fbiocart-vendor-1.0.0.apk?alt=media&token=1be2832a-35a2-4e5b-926a-b0f17d0e7465`
- **Live Download Integrity Verification:** Downloading the live URL directly via `Invoke-WebRequest` returned **15,616,677 bytes** with exact SHA-256 match `dfbf75e435484e233494ad751dc74ba48699a053aa6a56c11ab1fc6310cd6ad7`.

---

## 6. Automated, Live & Security Test Results (All Re-Run After Final Edits)

| Domain | Command / Verification | Status | Result Details |
|---|---|---|---|
| Web TypeScript & Production Build | `npm run lint && npm run build` | **PASS** | `0` TS errors; `50` verified URLs in `public/sitemap.xml`; Vite `dist/` built cleanly. |
| Customer Checkout UI Smoke | `npm run test:ui` (`tests/ui/checkout-smoke.cjs`) | **PASS** | Desktop & mobile passed (`total ₹248 shown: true`, `0` runtime errors). |
| Vendor Onboarding UI Smoke | `node tests/ui/vendor-onboarding-smoke.cjs` | **PASS** | All 13 sections & CTA verified, `0` runtime errors. |
| Routes & Portals Smoke | `node tests/ui/routes-and-portals-smoke.cjs` | **PASS** | Desktop (`1440x900`), tablet (`768x1024`), mobile (`390x844`): `0` overflow, footer URL sync, `/vendor` & `/admin` AuthGuard verified. |
| Backend Cloud Functions Tests | `npm --prefix functions run test` | **PASS** | **25 / 25 pass, 0 fail** (catalog batch, Admin review/publish, onboarding, FCM, courier, ledger, `publishVendorAppRelease` + checksum + toggle/rollback). |
| Money-Flow E2E Suite | `node tests/backend/money-flow.e2e.cjs` | **PASS** | **43 / 43 pass, 0 fail** (cart quotes, commissions, courier hold `₹106.20` -> `₹658.80`, Cashfree idempotency/webhooks, EKART pickup/booking/tracking, refunds, Tue–Mon payout, COD remittance, role checks). |
| Firestore & Storage Security Rules | `firebase emulators:exec --project bio-cart-rules-test --only firestore,storage "node --test tests/security/rules.test.cjs"` | **PASS** | **5 / 5 pass, 0 fail** (submissions isolation, direct publish/role block, orders/notifications/tokens, Storage rules, `app_releases` read active + client write denied). |
| Android Kotlin Unit Tests & APK Build | `.\gradlew.bat testDebugUnitTest assembleDebug assembleRelease --no-daemon --console=plain` | **PASS** | `BUILD SUCCESSFUL` (`CatalogValidationTest`, `app-debug.apk`, signed `app-release.apk`, `lintVitalRelease`). |
| APK Signature & Manifest Audit | `apksigner.bat verify --verbose --print-certs` & `aapt2.exe dump badging` | **PASS** | Valid v2 signature, SHA-1/SHA-256 matched, `in.biocart.vendor` verified. |
| Production HTTP & Headless Smoke | `live-prod-smoke.cjs` (`https://biocart.in/` & `https://bio-cart.web.app/`) | **PASS** | HTTP `200` across `/`, `/shop`, `/vendor-onboarding`, `/sitemap.xml`; desktop & mobile Playwright `0` console errors, `0` overflow, `AuthGuard` gated `/vendor`, `/vendor/vendor-app`, `/admin`. |
| Authenticated Admin APK Publish & Toggle | Live browser on `https://biocart.in/admin/app-releases` | **PASS** | Uploaded `14.89 MB` APK to Storage (`100%`), published `v1.0.0`, verified `Make Mandatory` -> `Make Optional` and `Deactivate` -> `Set as Live` rollback/reactivate. |
| Authenticated Vendor Console APK Download | Live browser on `https://biocart.in/vendor/vendor-app` | **PASS** | `Check for Updates` returned `v1.0.0 (Code 1)`; `Download Latest APK` displayed no error banner and triggered `.apk` download for `biocart-vendor-1.0.0.apk` (note: agent sandbox blocks saving `.apk` to local disk, while `Invoke-WebRequest` independently verified the exact live Storage URL downloaded `15,616,677` bytes with matching SHA-256). |
| Physical Android Device Install / Upgrade / FCM Runtime | `adb devices -l` / WHPX emulators | **BLOCKED** | Zero attached physical Android devices and unbootable local WHPX AVDs (`vc_lowend_api34`, `vc_tablet_10in_api34`). |

---

## 7. Production Deployment Summary (`bio-cart`)

1. **Firestore Indexes, Firestore Rules & Storage Rules:** Deployed live (`firebase deploy --only firestore:indexes,firestore:rules,storage --project bio-cart --non-interactive` — exit code 0).
2. **Cloud Functions (`asia-southeast1`):** All 54 functions listed (`firebase functions:list --project bio-cart`); all 14 new functions (`saveVendorCatalog`, `reviewVendorCatalogProduct`, `submitVendorApplication`, `reviewVendorApplication`, `uploadVendorCatalogAsset`, `getVendorCatalogAsset`, `sendVendorPushNotification`, `notifyVendorNewOrder`, `notifyVendorOrderStatus`, `notifyVendorShipmentUpdate`, `notifyVendorStockChange`, `notifyVendorInventoryChange`, `publishVendorAppRelease`, `toggleVendorAppRelease`) and updated functions (`createVendorAccount`, `createEkartShipment`, `registerEkartPickupAddress`, `allocateCustomerId`, `reconcileVendorAccount`, `processOrderRefund`) deployed and verified `ACTIVE` in live logs (`firebase functions:log --project bio-cart -n 25`).
3. **Firebase Hosting:** Production bundle built (`dist/`) and released live to **`https://bio-cart.web.app/`** and **`https://biocart.in/`**.
4. **APK Storage & Firestore Release Manifest:** Live in `bio-cart.firebasestorage.app` and `app_releases/vendor_android_current`.

---

## 8. Externally Blocked Device Checks (Honest Status)

Because no physical Android device was connected (`adb devices -l` empty) and local Windows 11 Home WHPX AVDs failed to boot online, the following on-device checks remain **BLOCKED** until executed on a physical Android phone:
- Installing `biocart-vendor-v1.0.0.apk` downloaded from `https://biocart.in/vendor/vendor-app` onto a real Android device.
- On-device Vendor Firebase sign-in, session persistence across app upgrade (`v1.0.0` -> `v1.0.1`), and post-update push notifications (`POST_NOTIFICATIONS` on Android 13+ in foreground/background/terminated states).
- On-device optional vs mandatory update dialog flow, simulated interrupted download + Retry button, and `FileProvider` package-installer launch from `Profile & Settings → App Updates`.

**To test APK upgrade end-to-end on a real Android phone:**
1. Install `v1.0.0` from Vendor Console (`https://biocart.in/vendor/vendor-app`), sign in as an approved Vendor, and confirm orders/notifications/wallet load.
2. Build `v1.0.1` (`versionCode = 2`) signed with the exact same keystore (`C:\Users\HP\.android\biocart-vendor-release.jks`), upload it via `https://biocart.in/admin/app-releases` (test optional first, then `Make Mandatory`, then `Rollback / Set v1.0.0 Live` or `Deactivate`).
3. Verify the Android app detects `v1.0.1`, verifies package + checksum + signer SHA-256, launches Android's package installer, upgrades in place, and keeps the Vendor signed in.

---

## 9. Rollback Procedure

- **Hosting:** Firebase Console -> Hosting (`bio-cart`) -> rollback to previous release, or checkout `main` @ `956e4da` and redeploy `hosting`.
- **Firestore & Storage Rules:** Restore `firestore.rules` & `storage.rules` from `backup-2026-12-18/` (or `git checkout main -- firestore.rules storage.rules`) and deploy rules.
- **APK Release Rollback:** Open `https://biocart.in/admin/app-releases` and click **Deactivate** (hides active APK immediately from Vendor Console and Android updater) or click **Rollback / Set Live** on any previously published release row.
- **Cloud Functions:** Redeploy from `main` or disable individual new triggers/callables via `firebase functions:delete` without altering existing orders, wallets, or settlements.
