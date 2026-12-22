package `in`.biocart.vendor.data

import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Play Protect–safe update handoff: checks Firestore release metadata in-app and directs
 * vendors to BioCart's official HTTPS Vendor App portal (`https://biocart.in/vendor/vendor-app`)
 * in the system browser instead of requesting `REQUEST_INSTALL_PACKAGES` or executing raw
 * downloaded APK binaries from inside the application.
 */
object AppUpdateManager {

    const val OFFICIAL_VENDOR_APP_PORTAL_URL = "https://biocart.in/vendor/vendor-app"

    fun resolveOfficialUpdateUrl(release: AppReleaseManifest?): String {
        val candidate = release?.apkDownloadUrl?.trim().orEmpty()
        if (candidate.startsWith("https://")) {
            return OFFICIAL_VENDOR_APP_PORTAL_URL
        }
        return OFFICIAL_VENDOR_APP_PORTAL_URL
    }

    fun buildBrowserUpdateIntent(release: AppReleaseManifest?): Intent {
        return Intent(Intent.ACTION_VIEW, Uri.parse(resolveOfficialUpdateUrl(release))).apply {
            addCategory(Intent.CATEGORY_BROWSABLE)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun openOfficialUpdatePortal(context: Context, release: AppReleaseManifest?): Boolean {
        return runCatching {
            context.startActivity(buildBrowserUpdateIntent(release))
            true
        }.getOrDefault(false)
    }
}

