package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.CatalogValidator
import `in`.biocart.vendor.data.VendorNotification
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartEmerald
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun NotificationsScreen(
    state: VendorUiState,
    onMarkRead: (String) -> Unit,
    onOpenRoute: (String) -> Unit,
    onMarkAllRead: () -> Unit = {}
) {
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) {
                    SectionHeader(
                        title = "Notifications",
                        subtitle = if (state.unreadNotificationsCount == 0) "All read" else "${state.unreadNotificationsCount} unread"
                    )
                }
                if (state.unreadNotificationsCount > 0) {
                    TextButton(onClick = onMarkAllRead) { Text("Mark all read", fontWeight = FontWeight.Bold) }
                }
            }
        }

        if (state.notifications.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder)
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Icon(Icons.Outlined.NotificationsNone, contentDescription = null, tint = BioCartMuted)
                        Spacer(Modifier.height(6.dp))
                        Text("No notifications yet.", color = BioCartMuted)
                    }
                }
            }
        } else {
            items(state.notifications, key = { it.id }) { item: VendorNotification ->
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            if (!item.read) onMarkRead(item.id)
                            val target = CatalogValidator.resolveNotificationRoute(item.type, item.orderId)
                            if (target != "notifications") onOpenRoute(target)
                        },
                    colors = CardDefaults.cardColors(
                        containerColor = if (item.read) Color.White else `in`.biocart.vendor.ui.theme.PlumSoft
                    ),
                    border = BorderStroke(1.dp, if (item.read) BioCartBorder else `in`.biocart.vendor.ui.theme.PlumMid.copy(alpha = 0.3f)),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                notificationTitle(item),
                                fontWeight = FontWeight.Bold,
                                color = if (item.read) Color(0xFF0F172A) else BioCartEmerald
                            )
                            if (!item.read) {
                                Badge(containerColor = BioCartEmerald) { Text("NEW", color = Color.White) }
                            }
                        }
                        Text(item.message, fontSize = 13.sp)
                        Text(friendlyTime(item.createdAt), fontSize = 11.sp, color = BioCartMuted)
                    }
                }
            }
        }
    }
}

/** A clear title even for older alerts that were saved with a generic one ("BioCart Alert", "Update"). */
fun notificationTitle(n: VendorNotification): String {
    val t = n.title.trim()
    val generic = t.isEmpty() || t.equals("BioCart Alert", true) || t.equals("Update", true) || t.equals("Notification", true)
    if (!generic) return t
    val ref = n.orderId?.let { " · $it" }.orEmpty()
    return when {
        n.type == "vendor_new_order" || n.type == "new_order" -> "New order$ref"
        n.type.contains("delivered") -> "Delivered$ref"
        n.type.contains("cancel") -> "Order cancelled$ref"
        n.type.contains("shipment") || n.type.contains("shipped") -> "Shipment update$ref"
        n.type == "vendor_low_stock" -> "Low stock"
        n.type == "vendor_out_of_stock" -> "Out of stock"
        n.type.startsWith("catalog_") -> "Product review update"
        n.type.startsWith("settlement_") || n.type == "payout_disbursed" -> "Payout update"
        n.type.startsWith("vendor_application_") || n.type.startsWith("vendor_store_") -> "Store update"
        else -> "BioCart update$ref"
    }
}

/** "5 min ago", "Yesterday 18:20", or the date. */
fun friendlyTime(iso: String): String {
    val instant = runCatching { java.time.Instant.parse(iso) }.getOrNull()
        ?: return iso.take(16).replace("T", " ")
    val zone = java.time.ZoneId.of("Asia/Kolkata")
    val then = instant.atZone(zone)
    val now = java.time.ZonedDateTime.now(zone)
    val mins = java.time.Duration.between(then, now).toMinutes()
    return when {
        mins < 1 -> "Just now"
        mins < 60 -> "$mins min ago"
        then.toLocalDate() == now.toLocalDate() -> "Today " + then.toLocalTime().withSecond(0).withNano(0)
        then.toLocalDate() == now.toLocalDate().minusDays(1) -> "Yesterday " + then.toLocalTime().withSecond(0).withNano(0)
        else -> then.toLocalDate().toString()
    }
}