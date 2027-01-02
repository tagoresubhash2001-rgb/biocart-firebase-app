package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Print
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.VendorOrder
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.components.formatPaise
import `in`.biocart.vendor.ui.components.formatRupees
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun OrderDetailScreen(
    order: VendorOrder?,
    busy: Boolean,
    onBack: () -> Unit,
    onTransition: (String, String?) -> Unit,
    onAcceptSome: (List<Int>, String) -> Unit,
    onBookEkart: (Int, Int, Int, Int) -> Unit,
    onPrint: () -> Unit,
    onOpenShipping: () -> Unit
) {
    var rejectDialog by remember { mutableStateOf(false) }
    var rejectReason by remember { mutableStateOf("") }
    // New order with several items: which ones the seller can send (all, until unticked)
    val refused = remember(order?.orderNumber, order?.items?.size) { mutableStateListOf<Int>() }
    var ekartDialog by remember { mutableStateOf(false) }
    val defaultWeight = remember(order?.orderNumber, order?.totalWeightGrams, order?.suggestedGrams, order?.courierBillableGrams) {
        val g = maxOf(order?.suggestedGrams ?: 0L, order?.totalWeightGrams ?: 0L).takeIf { it > 0L }
            ?: (order?.courierBillableGrams ?: 0L).takeIf { it > 0L }
            ?: 1000L
        g.toString()
    }
    var weightGrams by remember(order?.orderNumber, defaultWeight) { mutableStateOf(defaultWeight) }
    val box = order?.suggestedBoxCm.orEmpty()
    var lengthCm by remember(order?.orderNumber, box) { mutableStateOf((box.getOrNull(0) ?: 20).toString()) }
    var widthCm by remember(order?.orderNumber, box) { mutableStateOf((box.getOrNull(1) ?: 15).toString()) }
    var heightCm by remember(order?.orderNumber, box) { mutableStateOf((box.getOrNull(2) ?: 10).toString()) }

    if (order == null) {
        Column(modifier = Modifier.fillMaxSize().padding(24.dp)) {
            TextButton(onClick = onBack) { Text("← Back to Orders") }
            Text("Order not found.")
        }
        return
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(order.orderNumber, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text("Payment: ${order.paymentMethod.uppercase()} · ${order.paymentStatus}", fontSize = 12.sp, color = BioCartMuted)
                }
                IconButton(onClick = onPrint) { Icon(Icons.Outlined.Print, contentDescription = "Print this order") }
                StatusPill(order.status)
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Customer & Delivery", fontWeight = FontWeight.Bold)
                    Text(order.fulfilment.name, fontWeight = FontWeight.Medium)
                    Text("${order.fulfilment.address}, ${order.fulfilment.city}, ${order.fulfilment.state} - ${order.fulfilment.zip}", fontSize = 13.sp)
                    Text("Phone: ${order.fulfilment.phone}", fontSize = 13.sp, color = BioCartMuted)
                    if (!order.trackingNumber.isNullOrBlank() || !order.awbNumber.isNullOrBlank()) {
                        Text(
                            "AWB: ${order.trackingNumber ?: order.awbNumber} · Shipment: ${order.shipmentStatus}",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF065F46)
                        )
                    }
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Line Items", fontWeight = FontWeight.Bold)
                    order.items.forEach { it ->
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("${it.name} ×${it.quantity}", fontWeight = FontWeight.Medium, fontSize = 14.sp)
                                if (!it.variant.isNullOrBlank()) {
                                    Text("Variant: ${it.variant}", fontSize = 12.sp, color = BioCartMuted)
                                }
                            }
                            Text(formatRupees(it.total), fontWeight = FontWeight.SemiBold)
                        }
                    }
                    order.rejectedItems.forEach { it ->
                        Text("${it.name} ×${it.quantity}", fontSize = 13.sp, color = Color(0xFFDC2626), textDecoration = TextDecoration.LineThrough)
                    }
                    if (order.rejectedItems.isNotEmpty()) Text("You rejected the crossed-out items.", fontSize = 12.sp, color = BioCartMuted)
                    HorizontalDivider()
                    // Same breakdown as the website (Orders → Payout): Order → Commission → Courier (EKART) → Payout.
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Order", color = BioCartMuted, fontSize = 13.sp)
                        Text(formatRupees(order.subtotal), fontSize = 13.sp)
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        val pct = if (order.commissionPercent > 0) " (${"%.1f".format(order.commissionPercent).removeSuffix(".0")}%)" else ""
                        Text("Commission$pct", color = BioCartMuted, fontSize = 13.sp)
                        Text("-${formatRupees(order.commissionAmount)}", color = Color(0xFFDC2626), fontSize = 13.sp)
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        val kg = if (order.courierBillableGrams > 0) " (${"%.1f".format(order.courierBillableGrams / 1000.0)} kg)" else ""
                        Text("Courier (EKART)$kg", color = BioCartMuted, fontSize = 13.sp)
                        Text("-${formatPaise(order.courierPaise)}", color = Color(0xFFB45309), fontSize = 13.sp)
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Payout", fontWeight = FontWeight.Bold)
                        Text(formatRupees(order.netPayout), fontWeight = FontWeight.Bold, color = Color(0xFF065F46))
                    }
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Order Actions", fontWeight = FontWeight.Bold)
                    when (order.status.lowercase()) {
                        "new" -> if (order.items.size > 1) {
                            Text("Tick the items you can send. The customer gets the money back for the others.", fontSize = 13.sp, color = BioCartMuted)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TextButton(onClick = { refused.clear() }, enabled = !busy) { Text("Accept all") }
                                TextButton(onClick = { refused.clear(); refused.addAll(order.items.indices) }, enabled = !busy) { Text("Reject all", color = Color(0xFFDC2626)) }
                            }
                            order.items.forEachIndexed { i, item ->
                                val accepted = i !in refused
                                Row(
                                    modifier = Modifier.fillMaxWidth().toggleable(value = accepted, enabled = !busy, role = Role.Checkbox) { tick ->
                                        if (tick) refused.remove(i) else refused.add(i)
                                    }.padding(vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Checkbox(checked = accepted, onCheckedChange = null)
                                    Spacer(Modifier.width(10.dp))
                                    Text("${item.name} ×${item.quantity}", modifier = Modifier.weight(1f), fontSize = 14.sp)
                                    Text(if (accepted) "Accept" else "Reject", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = if (accepted) Color(0xFF065F46) else Color(0xFFDC2626))
                                }
                            }
                            Button(
                                onClick = { if (refused.isEmpty()) onTransition("accepted", null) else rejectDialog = true },
                                enabled = !busy,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    when (refused.size) {
                                        0 -> "Accept all ${order.items.size} items"
                                        order.items.size -> "Reject the whole order"
                                        else -> "Accept ${order.items.size - refused.size}, reject ${refused.size}"
                                    }
                                )
                            }
                        } else {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Button(
                                    onClick = { onTransition("accepted", null) },
                                    enabled = !busy,
                                    modifier = Modifier.weight(1f)
                                ) { Text("Accept Order") }
                                OutlinedButton(
                                    onClick = { rejectDialog = true },
                                    enabled = !busy,
                                    modifier = Modifier.weight(1f)
                                ) { Text("Reject", color = Color(0xFFDC2626)) }
                            }
                        }
                        "accepted" -> {
                            Button(
                                onClick = { onTransition("processing", null) },
                                enabled = !busy,
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Start Processing") }
                        }
                        "processing" -> {
                            Button(
                                onClick = { onTransition("packed", null) },
                                enabled = !busy,
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Mark Packed") }
                        }
                        "packed" -> {
                            Button(
                                onClick = { ekartDialog = true },
                                enabled = !busy,
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Dispatch with EKART") }
                        }
                        "shipped" -> {
                            OutlinedButton(
                                onClick = onOpenShipping,
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Open Shipping & Live Tracking") }
                        }
                        else -> {
                            Text(
                                order.rejectionReason?.let { "Reason: $it" } ?: "Status: ${order.status.uppercase()}",
                                color = BioCartMuted,
                                fontSize = 13.sp
                            )
                        }
                    }
                }
            }
        }
    }

    if (rejectDialog) {
        AlertDialog(
            onDismissRequest = { rejectDialog = false },
            title = { Text(if (refused.isEmpty() || refused.size == order.items.size) "Reject Order" else "Reject ${refused.size} item(s)") },
            text = {
                OutlinedTextField(
                    value = rejectReason,
                    onValueChange = { rejectReason = it },
                    label = { Text("Reason (required)") },
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (rejectReason.trim().length >= 3) {
                            rejectDialog = false
                            if (refused.isEmpty() || refused.size == order.items.size) onTransition("rejected", rejectReason)
                            else onAcceptSome(refused.sorted(), rejectReason)
                        }
                    }
                ) { Text("Confirm Reject") }
            },
            dismissButton = {
                TextButton(onClick = { rejectDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (ekartDialog) {
        AlertDialog(
            onDismissRequest = { ekartDialog = false },
            title = { Text("Book EKART Pickup") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = weightGrams, onValueChange = { weightGrams = it }, label = { Text("Weight (grams)") })
                    val recG = (order.totalWeightGrams).takeIf { it > 0L } ?: order.courierBillableGrams
                    if (recG > 0L || order.courierPaise > 0L) {
                        val kgText = "%.2f kg".format(recG / 1000.0)
                        val feeText = if (order.courierPaise > 0L) " · Est. EKART ₹${"%.2f".format(order.courierPaise / 100.0)}" else ""
                        Text("Recorded parcel: $recG g ($kgText)$feeText", fontSize = 11.sp, color = BioCartMuted)
                    }
                    if (box.isNotEmpty()) {
                        Text("Suggested box: ${box.joinToString(" × ")} cm. Change it if your box is different.", fontSize = 11.sp, color = BioCartMuted)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(value = lengthCm, onValueChange = { lengthCm = it }, label = { Text("L (cm)") }, modifier = Modifier.weight(1f))
                        OutlinedTextField(value = widthCm, onValueChange = { widthCm = it }, label = { Text("W (cm)") }, modifier = Modifier.weight(1f))
                        OutlinedTextField(value = heightCm, onValueChange = { heightCm = it }, label = { Text("H (cm)") }, modifier = Modifier.weight(1f))
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val w = weightGrams.toIntOrNull() ?: 0
                        val l = lengthCm.toIntOrNull() ?: 0
                        val wi = widthCm.toIntOrNull() ?: 0
                        val h = heightCm.toIntOrNull() ?: 0
                        if (w > 0 && l > 0 && wi > 0 && h > 0) {
                            ekartDialog = false
                            onBookEkart(w, l, wi, h)
                        }
                    }
                ) { Text("Create Shipment") }
            },
            dismissButton = {
                TextButton(onClick = { ekartDialog = false }) { Text("Cancel") }
            }
        )
    }
}
