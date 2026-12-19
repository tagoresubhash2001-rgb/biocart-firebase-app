package `in`.biocart.vendor.data

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.google.firebase.storage.FirebaseStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.coroutines.coroutineContext

object AppUpdateManager {

    private fun extractSignersSha256(packageInfo: PackageInfo): List<String> {
        val digests = mutableListOf<String>()
        val md = MessageDigest.getInstance("SHA-256")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = packageInfo.signingInfo
            val sigs = if (signingInfo?.hasMultipleSigners() == true) {
                signingInfo.apkContentsSigners
            } else {
                signingInfo?.signingCertificateHistory
            }
            sigs?.forEach { sig ->
                digests += md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
            }
        } else {
            @Suppress("DEPRECATION")
            packageInfo.signatures?.forEach { sig ->
                digests += md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
            }
        }
        return digests
    }

    @Suppress("DEPRECATION")
    private fun packageArchiveFlags(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }
    }

    private fun computeFileSha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(16 * 1024)
        FileInputStream(file).use { input ->
            while (true) {
                val read = input.read(buffer)
                if (read == -1) break
                md.update(buffer, 0, read)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private suspend fun openHttpConnectionWithUrlRecovery(release: AppReleaseManifest): HttpURLConnection {
        val initialUrl = release.apkDownloadUrl.trim()
        val first = (URL(initialUrl).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20_000
            readTimeout = 30_000
            instanceFollowRedirects = true
            requestMethod = "GET"
        }
        val code = first.responseCode
        if (code in 200..299) return first
        if (code in listOf(401, 403, 404) && release.apkStoragePath.isNotBlank()) {
            first.disconnect()
            val refreshedUrl = runCatching {
                FirebaseStorage.getInstance().reference.child(release.apkStoragePath).downloadUrl.await().toString()
            }.getOrNull()
            if (!refreshedUrl.isNullOrBlank() && refreshedUrl.startsWith("https://")) {
                val retryConn = (URL(refreshedUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20_000
                    readTimeout = 30_000
                    instanceFollowRedirects = true
                    requestMethod = "GET"
                }
                val retryCode = retryConn.responseCode
                if (retryCode in 200..299) return retryConn
                retryConn.disconnect()
                error("Server returned HTTP $retryCode after refreshing APK URL.")
            }
        }
        first.disconnect()
        error("Server returned HTTP $code while downloading update.")
    }

    suspend fun downloadUpdateApk(
        context: Context,
        release: AppReleaseManifest,
        onProgress: (downloadedBytes: Long, totalBytes: Long, percent: Int) -> Unit
    ): File = withContext(Dispatchers.IO) {
        val urlString = release.apkDownloadUrl.trim()
        if (!urlString.startsWith("https://")) {
            error("Update download URL must use HTTPS.")
        }

        val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
        updatesDir.listFiles()?.forEach { old -> old.delete() }
        val targetFile = File(updatesDir, "biocart-vendor-v${release.versionName}.apk")

        var connection: HttpURLConnection? = null
        try {
            connection = openHttpConnectionWithUrlRecovery(release)
            val total = connection.contentLengthLong.takeIf { it > 0 } ?: release.apkSizeBytes
            var downloaded = 0L
            val buffer = ByteArray(16 * 1024)

            connection.inputStream.use { input ->
                FileOutputStream(targetFile).use { output ->
                    while (true) {
                        coroutineContext.ensureActive()
                        val read = input.read(buffer)
                        if (read == -1) break
                        output.write(buffer, 0, read)
                        downloaded += read
                        val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
                        onProgress(downloaded, total, pct)
                    }
                    output.flush()
                }
            }

            if (!targetFile.exists() || targetFile.length() < 100_000L) {
                targetFile.delete()
                error("Downloaded APK file is incomplete. Check network and retry.")
            }
            targetFile
        } catch (t: Throwable) {
            targetFile.delete()
            throw t
        } finally {
            connection?.disconnect()
        }
    }

    fun verifyDownloadedApk(
        context: Context,
        apkFile: File,
        release: AppReleaseManifest
    ): Result<File> = runCatching {
        if (!apkFile.exists()) error("Downloaded APK file is missing.")
        val pm = context.packageManager
        val flags = packageArchiveFlags()

        val archiveInfo = pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
            ?: error("Could not inspect downloaded APK package.")

        if (archiveInfo.packageName != context.packageName) {
            apkFile.delete()
            error("Security block: APK package (${archiveInfo.packageName}) does not match ${context.packageName}.")
        }

        val archiveVersion = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            archiveInfo.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            archiveInfo.versionCode.toLong()
        }
        if (archiveVersion < release.versionCode) {
            apkFile.delete()
            error("Downloaded APK version ($archiveVersion) is older than advertised release (${release.versionCode}).")
        }

        @Suppress("DEPRECATION")
        val installedInfo = pm.getPackageInfo(context.packageName, flags)
        val installedCerts = extractSignersSha256(installedInfo)
        val archiveCerts = extractSignersSha256(archiveInfo)

        if (!AppUpdateEvaluator.doCertificatesMatch(installedCerts, archiveCerts, release.certSha256)) {
            apkFile.delete()
            error("Security block: APK signing certificate does not match BioCart's verified publisher key.")
        }

        if (release.apkSha256.isNotBlank()) {
            val actualChecksum = computeFileSha256(apkFile)
            if (!AppUpdateEvaluator.doApkChecksumsMatch(actualChecksum, release.apkSha256)) {
                apkFile.delete()
                error("Security block: Downloaded APK SHA-256 checksum mismatch.")
            }
        }

        apkFile
    }

    fun canInstallPackages(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun buildInstallPermissionIntent(context: Context): Intent {
        return Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}")
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun buildPackageInstallerIntent(context: Context, apkFile: File): Intent {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile
        )
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }
}
