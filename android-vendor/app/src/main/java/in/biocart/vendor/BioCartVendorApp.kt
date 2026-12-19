package `in`.biocart.vendor

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.google.firebase.FirebaseApp

class BioCartVendorApp : Application() {
    override fun onCreate() {
        super.onCreate()
        FirebaseApp.initializeApp(this)
        ensureNotificationChannels()
    }

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val channels = listOf(
            NotificationChannel(
                CHANNEL_ORDERS,
                "Orders & Shipments",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "New orders, cancellations, pickups, and delivery updates"
            },
            NotificationChannel(
                CHANNEL_CATALOG,
                "Catalog Approvals",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Catalog approvals, rejections, revision requests, and publishing"
            },
            NotificationChannel(
                CHANNEL_INVENTORY,
                "Stock & Inventory Alerts",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Low stock and out-of-stock notifications"
            },
            NotificationChannel(
                CHANNEL_SETTLEMENTS,
                "Payments & Settlements",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Tuesday settlement batches and bank payout updates"
            }
        )
        manager.createNotificationChannels(channels)
    }

    companion object {
        const val CHANNEL_ORDERS = "biocart_vendor_orders"
        const val CHANNEL_CATALOG = "biocart_vendor_catalog"
        const val CHANNEL_INVENTORY = "biocart_vendor_inventory"
        const val CHANNEL_SETTLEMENTS = "biocart_vendor_settlements"
    }
}
