package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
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
    val context = LocalContext.current
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            `in`.biocart.vendor.ui.components.HeroBanner(
                title = "Earnings",
                subtitle = "Ready for payout: ${formatPaise(w.availablePaise)} · paid every Tuesday"
            )
        }

        if (w.pendingPaise < 0 || w.adjustmentDuePaise > 0) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = `in`.biocart.vendor.ui.theme.SaffronSoft),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Why is a number below zero?", fontWeight = FontWeight.Bold, color = `in`.biocart.vendor.ui.theme.Plum)
                        Text(
                            "Each order adds your share to Pending, and its EKART courier charge is taken from Pending. " +
                                "When a courier charge (for example for a cancelled, returned or test order) is bigger than the order money still pending, " +
                                "Pending shows a minus amount until that order is delivered or closed. " +
                                "Anything still owed (Adjustment due: ${formatPaise(w.adjustmentDuePaise)}) is taken from a later Tuesday payout — you never pay BioCart separately.",
                            fontSize = 12.sp
                        )
                    }
                }
            }
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Available", formatPaise(w.availablePaise), "Delivered, paid next Tuesday", modifier = Modifier.weight(1f), accent = `in`.biocart.vendor.ui.theme.Leaf, tint = `in`.biocart.vendor.ui.theme.LeafSoft)
                KpiCard("Pending", formatPaise(w.pendingPaise), "Orders not delivered yet", modifier = Modifier.weight(1f), accent = Color(0xFFB45309), tint = `in`.biocart.vendor.ui.theme.SaffronSoft)
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Settling", formatPaise(w.settlingPaise), "In this week's payout", modifier = Modifier.weight(1f), accent = `in`.biocart.vendor.ui.theme.Sky, tint = `in`.biocart.vendor.ui.theme.SkySoft)
                KpiCard("Total Paid Out", formatPaise(w.paidOutPaise), modifier = Modifier.weight(1f))
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Adjustment due", formatPaise(w.adjustmentDuePaise), "Taken from a later payout", modifier = Modifier.weight(1f), accent = `in`.biocart.vendor.ui.theme.Berry, tint = `in`.biocart.vendor.ui.theme.BerrySoft)
                KpiCard("Total sales", formatPaise(w.lifetimeGrossPaise), modifier = Modifier.weight(1f))
            }
        }

        item {
            Card(
                modifier = Modifier.fillMaxWidth().clickable {
                    // The report is made on the website; the phone's browser saves the PDF or Excel file.
                    runCatching {
                        context.startActivity(
                            android.content.Intent(
                                android.content.Intent.ACTION_VIEW,
                                android.net.Uri.parse("https://biocart.in/vendor/wallet")
                            ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                        )
                    }
                },
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.fillMaxWidth().padding(14.dp)) {
                    Text("Download weekly billing report", fontWeight = FontWeight.Bold)
                    Text("Orders shipped, commission, courier and what you get. Opens biocart.in.", fontSize = 12.sp, color = BioCartMuted)
                }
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
                            Text(ledgerLabel(entry.entryType), fontWeight = FontWeight.Bold, fontSize = 12.sp)
                            Text(entry.description.ifBlank { entry.orderNumber.orEmpty() }, fontSize = 12.sp, color = BioCartMuted, maxLines = 2)
                        }
                        val sign = when (entry.direction) { "credit" -> "+"; "debit" -> "-"; else -> "" }
                        Text(
                            "$sign${formatPaise(kotlin.math.abs(entry.amountPaise))}",
                            fontWeight = FontWeight.Bold,
                            color = if (entry.direction == "credit") `in`.biocart.vendor.ui.theme.Leaf else `in`.biocart.vendor.ui.theme.Berry
                        )
                    }
                }
            }
        }
    }
}

/** Plain names for ledger lines. */
fun ledgerLabel(type: String): String = when (type) {
    "vendor_sale_credit" -> "Order money (your share)"
    "pending_earnings_cleared" -> "Delivered → ready for payout"
    "courier_charge", "courier_charge_held", "courier_charge_adjusted" -> "EKART courier charge"
    "courier_charge_released" -> "Courier charge returned"
    "courier_rto_charge" -> "EKART return (RTO) charge"
    "vendor_payout", "settlement_payout", "vendor_payout_disbursed" -> "Tuesday payout"
    "vendor_payout_returned" -> "Payout returned by bank"
    else -> type.replace("_", " ").replaceFirstChar { it.uppercase() }
}