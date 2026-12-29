package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.AppUpdateEvaluator
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.KpiCard
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.components.formatPaise
import `in`.biocart.vendor.ui.components.formatRupees
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartEmerald
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun DashboardScreen(
    state: VendorUiState,
    onNavigate: (String) -> Unit,
    onOpenOrder: (String) -> Unit,
    onTriggerUpdate: () -> Unit = {}
) {
    val vendor = state.vendor
    val context = LocalContext.current
    val pendingOrders = state.orders.count { it.status in listOf("new", "accepted", "processing", "packed") }
    val pendingCatalog = state.submissions.count { it.status in listOf("PENDING_REVIEW", "UNDER_REVIEW", "REVISION_REQUIRED") }
    val lowStock = state.mergedProducts.count { it.isLowStock }
    val outStock = state.mergedProducts.count { it.soldOut || it.availableQuantity <= 0 }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            `in`.biocart.vendor.ui.components.HeroBanner(
                title = "Namaste${vendor?.ownerName?.substringBefore(" ")?.takeIf { it.isNotBlank() }?.let { ", $it" }.orEmpty()} 👋",
                subtitle = vendor?.storeName?.ifBlank { null } ?: "Your BioCart store"
            )
        }

        if (vendor?.onboardingFeeStatus == "due") {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth().clickable {
                        // Open in the phone's browser (not a WebView) so UPI apps can open for payment.
                        runCatching {
                            context.startActivity(
                                android.content.Intent(
                                    android.content.Intent.ACTION_VIEW,
                                    android.net.Uri.parse("https://biocart.in/vendor/onboarding-fee")
                                ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                            )
                        }
                    },
                    colors = CardDefaults.cardColors(containerColor = `in`.biocart.vendor.ui.theme.SaffronSoft),
                    border = BorderStroke(1.dp, `in`.biocart.vendor.ui.theme.Saffron),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                        Text("Pay onboarding fee to go live", fontWeight = FontWeight.Bold, color = `in`.biocart.vendor.ui.theme.Plum, fontSize = 13.sp)
                        Text("Tap to view the current fee, apply any onboarding coupon, and pay securely in your browser.", fontSize = 12.sp, color = BioCartMuted)
                    }
                }
            }
        }

        val drafts = state.submissions.count { it.status == "DRAFT" }
        if (drafts > 0) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth().clickable { onNavigate("catalog_history") },
                    colors = CardDefaults.cardColors(containerColor = `in`.biocart.vendor.ui.theme.SaffronSoft),
                    border = BorderStroke(1.dp, `in`.biocart.vendor.ui.theme.Saffron),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                        Text("$drafts draft product(s) to complete", fontWeight = FontWeight.Bold, color = `in`.biocart.vendor.ui.theme.Plum, fontSize = 14.sp)
                        Text("Tap to fill in price, MRP, quantity and stock, then send for approval.", fontSize = 13.sp, color = BioCartMuted)
                    }
                }
            }
        }

        if (AppUpdateEvaluator.isUpdateAvailable(state.appUpdate.installedVersionCode, state.appUpdate.latestRelease)) {
            val rel = state.appUpdate.latestRelease!!
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = `in`.biocart.vendor.ui.theme.SaffronSoft),
                    border = BorderStroke(1.dp, `in`.biocart.vendor.ui.theme.Saffron),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                "Update Available · v${rel.versionName}",
                                fontWeight = FontWeight.Bold,
                                color = `in`.biocart.vendor.ui.theme.Plum,
                                fontSize = 13.sp
                            )
                            Text(
                                rel.releaseNotes.ifBlank { "Tap Update Now to install the verified BioCart release." },
                                fontSize = 11.sp,
                                color = BioCartMuted,
                                maxLines = 2
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        Button(onClick = onTriggerUpdate) {
                            Text("Update Now")
                        }
                    }
                }
            }
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KpiCard(
                    label = "Available Wallet",
                    value = formatPaise(state.wallet.availablePaise),
                    subtitle = "Pending ${formatPaise(state.wallet.pendingPaise)}",
                    modifier = Modifier.weight(1f),
                    accent = `in`.biocart.vendor.ui.theme.Leaf,
                    tint = `in`.biocart.vendor.ui.theme.LeafSoft,
                    onClick = { onNavigate("wallet") }
                )
                KpiCard(
                    label = "Active Orders",
                    value = pendingOrders.toString(),
                    subtitle = "${state.orders.size} total orders",
                    modifier = Modifier.weight(1f),
                    accent = `in`.biocart.vendor.ui.theme.Plum,
                    tint = `in`.biocart.vendor.ui.theme.PlumSoft,
                    onClick = { onNavigate("orders") }
                )
            }
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KpiCard(
                    label = "Products in review",
                    value = pendingCatalog.toString(),
                    subtitle = "${state.submissions.count { it.status == "PUBLISHED" }} live",
                    modifier = Modifier.weight(1f),
                    accent = `in`.biocart.vendor.ui.theme.Sky,
                    tint = `in`.biocart.vendor.ui.theme.SkySoft,
                    onClick = { onNavigate("catalog_history") }
                )
                KpiCard(
                    label = "Low stock (≤10)",
                    value = lowStock.toString(),
                    subtitle = "$outStock out of stock",
                    modifier = Modifier.weight(1f),
                    accent = Color(0xFFB45309),
                    tint = `in`.biocart.vendor.ui.theme.SaffronSoft,
                    onClick = { onNavigate("inventory") }
                )
            }
        }

        item {
            Text("Quick actions", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            Spacer(Modifier.height(8.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuickChip("Add product", Icons.Outlined.AddCircleOutline, Modifier.weight(1f)) { onNavigate("upload_catalog") }
                QuickChip("My products", Icons.Outlined.History, Modifier.weight(1f)) { onNavigate("catalog_history") }
            }
            Spacer(Modifier.height(8.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuickChip("Shipping", Icons.Outlined.LocalShipping, Modifier.weight(1f)) { onNavigate("shipping") }
                QuickChip("Wallet", Icons.Outlined.AccountBalanceWallet, Modifier.weight(1f)) { onNavigate("wallet") }
            }
            Spacer(Modifier.height(8.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuickChip("Returns", Icons.Outlined.History, Modifier.weight(1f)) { onNavigate("returns") }
                QuickChip("Store (Soon)", Icons.Outlined.Dashboard, Modifier.weight(1f)) { onNavigate("store") }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Recent Orders", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                TextButton(onClick = { onNavigate("orders") }) { Text("View All") }
            }
        }

        if (state.orders.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Text(
                        "No confirmed vendor orders yet. New orders will trigger instant push notifications.",
                        color = BioCartMuted,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(16.dp)
                    )
                }
            }
        } else {
            items(state.orders.take(5), key = { it.orderNumber }) { order ->
              `in`.biocart.vendor.ui.components.AppearIn {
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpenOrder(order.orderNumber) },
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(order.orderNumber, fontWeight = FontWeight.Bold)
                            Text(
                                "${order.items.sumOf { it.quantity }} item(s) · Net ${formatRupees(order.netPayout)}",
                                fontSize = 12.sp,
                                color = BioCartMuted
                            )
                        }
                        StatusPill(order.status)
                    }
                }
              }
            }
        }
    }
}

@Composable
private fun QuickChip(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    modifier: Modifier,
    onClick: () -> Unit
) {
    OutlinedCard(
        modifier = modifier.clickable(onClick = onClick),
        colors = CardDefaults.outlinedCardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, BioCartBorder),
        shape = RoundedCornerShape(12.dp)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(icon, contentDescription = null, tint = BioCartEmerald, modifier = Modifier.size(18.dp))
            Text(label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}
