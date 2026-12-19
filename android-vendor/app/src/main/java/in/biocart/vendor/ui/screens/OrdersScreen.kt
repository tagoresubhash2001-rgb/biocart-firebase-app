package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.components.formatRupees
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun OrdersScreen(
    state: VendorUiState,
    onOpenOrder: (String) -> Unit,
    returnsOnly: Boolean = false
) {
    var query by remember { mutableStateOf("") }
    var statusFilter by remember { mutableStateOf("all") }
    val statuses = if (returnsOnly) listOf("all", "cancelled", "rejected")
        else listOf("all", "new", "accepted", "processing", "packed", "shipped", "delivered", "cancelled", "rejected")
    val returnShipment = setOf("rto", "rto_initiated", "rto_delivered", "returned", "cancelled")
    val source = remember(state.orders, returnsOnly) {
        if (!returnsOnly) state.orders else state.orders.filter { o ->
            o.status.lowercase() in setOf("cancelled", "rejected") || o.shipmentStatus.lowercase() in returnShipment
        }
    }

    val filtered = remember(source, query, statusFilter) {
        source.filter { o ->
            val stOk = statusFilter == "all" || o.status.equals(statusFilter, ignoreCase = true)
            val q = query.trim().lowercase()
            val qOk = q.isEmpty() ||
                o.orderNumber.lowercase().contains(q) ||
                o.items.any { it.name.lowercase().contains(q) } ||
                o.fulfilment.city.lowercase().contains(q)
            stOk && qOk
        }
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            if (returnsOnly) SectionHeader("Returns & Cancellations", "${source.size} cancelled, rejected or returned order(s)")
            else SectionHeader("Orders", "${state.orders.size} vendor order(s) synced in real time")
        }

        item {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                placeholder = { Text("Search order #, product, or city") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
        }

        item {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                statuses.forEach { st ->
                    FilterChip(
                        selected = statusFilter == st,
                        onClick = { statusFilter = st },
                        label = { Text(st.replaceFirstChar { it.uppercase() }) }
                    )
                }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder)
                ) {
                    Text(
                        "No orders match the current filter.",
                        color = BioCartMuted,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        } else {
            items(filtered, key = { it.orderNumber }) { order ->
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpenOrder(order.orderNumber) },
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(order.orderNumber, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            StatusPill(order.status)
                        }
                        Text(
                            order.items.joinToString(", ") { "${it.name} ×${it.quantity}" },
                            fontSize = 13.sp,
                            maxLines = 2
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                "${order.fulfilment.city} ${order.fulfilment.zip} · ${order.fulfilment.paymentMode}",
                                fontSize = 12.sp,
                                color = BioCartMuted
                            )
                            Text(
                                "Net ${formatRupees(order.netPayout)}",
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFF065F46),
                                fontSize = 13.sp
                            )
                        }
                    }
                }
            }
        }
    }
}
