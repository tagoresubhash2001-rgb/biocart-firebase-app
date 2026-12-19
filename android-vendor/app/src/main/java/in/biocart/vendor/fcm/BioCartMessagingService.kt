package `in`.biocart.vendor.fcm

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import `in`.biocart.vendor.MainActivity
import `in`.biocart.vendor.R
import `in`.biocart.vendor.data.CatalogValidator

class BioCartMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        persistPushToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        val type = data["type"].orEmpty()
        val orderId = data["orderId"]
        val route = data["route"] ?: CatalogValidator.resolveNotificationRoute(type, orderId)
        val title = message.notification?.title ?: data["title"] ?: "BioCart Vendor Update"
        val body = message.notification?.body ?: data["message"] ?: "You have a new vendor update."
        val channelId = CatalogValidator.resolveNotificationChannel(type)

        showLocalNotification(
            notificationId = (data["notificationId"] ?: System.currentTimeMillis().toString()).hashCode(),
            channelId = channelId,
            title = title,
            body = body,
            route = route,
            orderId = orderId
        )
    }

    private fun showLocalNotification(
        notificationId: Int,
        channelId: String,
        title: String,
        body: String,
        route: String,
        orderId: String?
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_ROUTE, route)
            if (!orderId.isNullOrBlank()) {
                putExtra(EXTRA_ORDER_ID, orderId)
            }
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        NotificationManagerCompat.from(this).notify(notificationId, builder.build())
    }

    private fun persistPushToken(token: String) {
        val user = FirebaseAuth.getInstance().currentUser ?: return
        if (!user.isEmailVerified) return
        val docId = token.take(64).replace(Regex("[^a-zA-Z0-9_-]"), "_")
        FirebaseFirestore.getInstance()
            .collection("vendor_push_tokens")
            .document(user.uid)
            .collection("tokens")
            .document(docId)
            .set(
                mapOf(
                    "token" to token,
                    "platform" to "android",
                    "updatedAt" to System.currentTimeMillis()
                )
            )
    }

    companion object {
        const val EXTRA_ROUTE = "biocart_route"
        const val EXTRA_ORDER_ID = "biocart_order_id"
    }
}
