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
    onOpenRoute: (String) -> Unit
) {
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            SectionHeader(
                title = "Notifications",
                subtitle = "${state.unreadNotificationsCount} unread alert(s)"
            )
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
                        containerColor = if (item.read) Color.White else Color(0xFFECFDF5)
                    ),
                    border = BorderStroke(1.dp, if (item.read) BioCartBorder else Color(0xFFA7F3D0)),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                item.title.ifBlank { "BioCart Alert" },
                                fontWeight = FontWeight.Bold,
                                color = if (item.read) Color(0xFF0F172A) else BioCartEmerald
                            )
                            if (!item.read) {
                                Badge(containerColor = BioCartEmerald) { Text("NEW", color = Color.White) }
                            }
                        }
                        Text(item.message, fontSize = 13.sp)
                        Text(item.createdAt.take(19).replace("T", " "), fontSize = 11.sp, color = BioCartMuted)
                    }
                }
            }
        }
    }
}
