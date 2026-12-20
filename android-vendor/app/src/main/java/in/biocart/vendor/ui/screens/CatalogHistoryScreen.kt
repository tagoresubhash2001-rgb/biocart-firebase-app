package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.CatalogSubmission
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.KpiCard
import `in`.biocart.vendor.ui.components.RemoteOrPrivateImage
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.components.formatRupees
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun CatalogHistoryScreen(
    state: VendorUiState,
    onLoadPrivateImage: suspend (String) -> ByteArray?,
    onEditRevision: (CatalogSubmission) -> Unit
) {
    var statusFilter by remember { mutableStateOf("ALL") }
    var viewing by remember { mutableStateOf<CatalogSubmission?>(null) }

    val submitted = remember(state.submissions) {
        state.submissions.filter { it.status != "DRAFT" }
    }
    val counts = remember(submitted) {
        submitted.groupingBy { it.status }.eachCount()
    }
    val filtered = remember(state.submissions, statusFilter) {
        if (statusFilter == "ALL") state.submissions.filter { it.status != "DRAFT" }
        else state.submissions.filter { it.status == statusFilter }
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            `in`.biocart.vendor.ui.components.HeroBanner("My products", "Every product you sent, with BioCart's review result")
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Sent", submitted.size.toString(), modifier = Modifier.weight(1f), onClick = { statusFilter = "ALL" })
                KpiCard("In review", ((counts["PENDING_REVIEW"] ?: 0) + (counts["UNDER_REVIEW"] ?: 0)).toString(), modifier = Modifier.weight(1f), accent = Color(0xFFB45309), tint = `in`.biocart.vendor.ui.theme.SaffronSoft, onClick = { statusFilter = "PENDING_REVIEW" })
                KpiCard("Live", (counts["PUBLISHED"] ?: 0).toString(), modifier = Modifier.weight(1f), accent = `in`.biocart.vendor.ui.theme.Leaf, tint = `in`.biocart.vendor.ui.theme.LeafSoft, onClick = { statusFilter = "PUBLISHED" })
            }
        }

        item {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf("ALL", "PENDING_REVIEW", "UNDER_REVIEW", "REVISION_REQUIRED", "APPROVED", "REJECTED", "PUBLISHED", "DRAFT").forEach { st ->
                    FilterChip(
                        selected = statusFilter == st,
                        onClick = { statusFilter = st },
                        label = { Text(if (st == "ALL") "All" else submissionLabel(st)) }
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
                    Text("No catalog submissions in this status.", color = BioCartMuted, modifier = Modifier.padding(20.dp))
                }
            }
        } else {
            items(filtered, key = { it.id }) { sub ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            RemoteOrPrivateImage(
                                pathOrUrl = sub.image,
                                loadPrivateBytes = onLoadPrivateImage,
                                modifier = Modifier.size(72.dp)
                            )
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(sub.name.ifBlank { "Untitled draft" }, fontWeight = FontWeight.Bold, maxLines = 2)
                                Row(verticalAlignment = Alignment.Bottom) {
                                    Text(formatRupees(sub.price), fontWeight = FontWeight.ExtraBold, color = `in`.biocart.vendor.ui.theme.Plum)
                                    if (sub.mrp > sub.price && sub.price > 0) {
                                        Text(
                                            "  MRP ${formatRupees(sub.mrp)} · ${(((sub.mrp - sub.price) / sub.mrp) * 100).toInt()}% off",
                                            fontSize = 11.sp, color = BioCartMuted
                                        )
                                    }
                                }
                                Text(
                                    listOfNotNull(
                                        sub.category.ifBlank { null },
                                        sub.weight?.let { w -> "${if (w % 1.0 == 0.0) w.toLong().toString() else w.toString()} ${sub.unit}".trim() },
                                        "${sub.stockQuantity} in stock"
                                    ).joinToString(" · "),
                                    fontSize = 12.sp,
                                    color = BioCartMuted,
                                    maxLines = 1
                                )
                                Text(friendlyTime(sub.updatedAt), fontSize = 11.sp, color = BioCartMuted)
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StatusPill(submissionLabel(sub.status))
                        }

                        if (!sub.adminFeedback.isNullOrBlank()) {
                            Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFFBEB))) {
                                Text(
                                    "BioCart says: ${sub.adminFeedback}",
                                    fontSize = 12.sp,
                                    color = Color(0xFF92400E),
                                    modifier = Modifier.padding(10.dp)
                                )
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { viewing = sub }) {
                                Text("View Details", fontSize = 12.sp)
                            }
                            if (sub.status in listOf("REVISION_REQUIRED", "DRAFT")) {
                                Button(onClick = { onEditRevision(sub) }) {
                                    Text(if (sub.status == "DRAFT") "Resume Draft" else "Edit & Resubmit", fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    viewing?.let { sub ->
        AlertDialog(
            onDismissRequest = { viewing = null },
            title = { Text(sub.name.ifBlank { "Submission" }) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Status: ${submissionLabel(sub.status)}", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    Text("Category: ${sub.category}", fontSize = 13.sp)
                    Text(
                        "Original ${formatRupees(sub.originalPrice)} · MRP ${formatRupees(sub.mrp)} · Selling ${formatRupees(sub.price)}",
                        fontSize = 13.sp
                    )
                    Text("Stock Qty: ${sub.stockQuantity} · Weight: ${sub.weight ?: "-"} ${sub.unit}", fontSize = 13.sp)
                    if (sub.variants.isNotEmpty()) {
                        Text("Variants: ${sub.variants.joinToString(", ")}", fontSize = 13.sp)
                    }
                    Text("Submitted: ${sub.submittedAt ?: "Draft"}", fontSize = 12.sp, color = BioCartMuted)
                    Text("Updated: ${sub.updatedAt}", fontSize = 12.sp, color = BioCartMuted)
                    if (!sub.adminFeedback.isNullOrBlank()) {
                        Text("Admin Feedback: ${sub.adminFeedback}", fontSize = 12.sp, color = Color(0xFF92400E))
                    }
                    Text(sub.description, fontSize = 12.sp)
                }
            },
            confirmButton = {
                TextButton(onClick = { viewing = null }) { Text("Close") }
            }
        )
    }
}

/** Plain words for review states. */
fun submissionLabel(status: String): String = when (status.uppercase()) {
    "PENDING_REVIEW" -> "Sent for review"
    "UNDER_REVIEW" -> "In review"
    "REVISION_REQUIRED" -> "Changes needed"
    "APPROVED" -> "Approved"
    "PUBLISHED" -> "Live"
    "REJECTED" -> "Not approved"
    "DRAFT" -> "Draft"
    else -> status.replace("_", " ").lowercase().replaceFirstChar { it.uppercase() }
}