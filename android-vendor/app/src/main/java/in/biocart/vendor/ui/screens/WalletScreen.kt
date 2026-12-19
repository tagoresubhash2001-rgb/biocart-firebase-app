package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.KpiCard
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.components.formatPaise
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun WalletScreen(state: VendorUiState) {
    val w = state.wallet
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader(
                title = "Earnings & Wallet",
                subtitle = "Tuesday settlement cycles & real-time ledger"
            )
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Available", formatPaise(w.availablePaise), modifier = Modifier.weight(1f))
                KpiCard("Pending", formatPaise(w.pendingPaise), modifier = Modifier.weight(1f))
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Settling", formatPaise(w.settlingPaise), modifier = Modifier.weight(1f))
                KpiCard("Total Paid Out", formatPaise(w.paidOutPaise), modifier = Modifier.weight(1f))
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("On Hold", formatPaise(w.onHoldPaise), modifier = Modifier.weight(1f))
                KpiCard("Lifetime Gross", formatPaise(w.lifetimeGrossPaise), modifier = Modifier.weight(1f))
            }
        }

        item {
            Text("Settlement Batches", fontWeight = FontWeight.Bold, fontSize = 15.sp)
        }

        if (state.settlements.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder)
                ) {
                    Text(
                        "No Tuesday settlement batches yet.",
                        color = BioCartMuted,
                        modifier = Modifier.padding(16.dp),
                        fontSize = 13.sp
                    )
                }
            }
        } else {
            items(state.settlements, key = { it.id }) { s ->
                Card(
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
                            Text(s.cycleId.ifBlank { s.id }, fontWeight = FontWeight.Bold)
                            Text(
                                "${s.orderCount} order(s) · ${s.utr?.let { "UTR $it" } ?: "Scheduled Tuesday"}",
                                fontSize = 12.sp,
                                color = BioCartMuted
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(formatPaise(s.amountPaise), fontWeight = FontWeight.Bold)
                            Spacer(Modifier.height(4.dp))
                            StatusPill(s.status)
                        }
                    }
                }
            }
        }

        item {
            Text("Recent Financial Ledger", fontWeight = FontWeight.Bold, fontSize = 15.sp)
        }

        if (state.ledger.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder)
                ) {
                    Text(
                        "No ledger entries recorded yet.",
                        color = BioCartMuted,
                        modifier = Modifier.padding(16.dp),
                        fontSize = 13.sp
                    )
                }
            }
        } else {
            items(state.ledger, key = { it.id }) { entry ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(entry.entryType.replace("_", " ").uppercase(), fontWeight = FontWeight.Bold, fontSize = 12.sp)
                            Text(entry.description.ifBlank { entry.orderNumber.orEmpty() }, fontSize = 12.sp, color = BioCartMuted, maxLines = 2)
                        }
                        val sign = if (entry.direction == "credit") "+" else "-"
                        Text(
                            "$sign${formatPaise(entry.amountPaise)}",
                            fontWeight = FontWeight.Bold,
                            color = if (entry.direction == "credit") Color(0xFF065F46) else Color(0xFF0F172A)
                        )
                    }
                }
            }
        }
    }
}
