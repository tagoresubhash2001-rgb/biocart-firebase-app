package `in`.biocart.admin.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.admin.BuildConfig
import `in`.biocart.admin.data.*
import `in`.biocart.admin.ui.AdminUiState
import `in`.biocart.admin.ui.AdminViewModel
import `in`.biocart.admin.ui.components.*
import `in`.biocart.admin.ui.theme.*

@Composable
fun DashboardContent(state: AdminUiState, onNavigate: (AdminNavSection) -> Unit) {
    val u = state.user ?: return
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = Plum)) {
                Column(modifier = Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Welcome, ${u.name}", color = Milk, fontSize = 18.sp, fontWeight = FontWeight.ExtraBold)
                    Text(
                        "${u.staffRoleName} · ${u.email}",
                        color = Milk.copy(alpha = 0.8f),
                        fontSize = 12.sp
                    )
                }
            }
        }

        if (state.latestRelease != null && state.latestRelease.versionCode > BuildConfig.VERSION_CODE) {
            item {
                Card(
                    onClick = { onNavigate(AdminNavSection.ADMIN_APK) },
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.cardColors(containerColor = SaffronSoft),
                    border = BorderStroke(1.dp, Saffron)
                ) {
                    Row(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.SystemUpdate, contentDescription = null, tint = Plum)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Admin App Update v${state.latestRelease.versionName}", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = Plum)
                            Text("Tap to download the latest signed release.", fontSize = 11.5.sp, color = TextMuted)
                        }
                    }
                }
            }
        }

        item {
            val pendingVendors = state.vendors.count { it.status == "pending" || it.lifecycleStatus == "PENDING_REVIEW" }
            val pendingCatalog = state.submissions.count { it.status in listOf("PENDING_REVIEW", "UNDER_REVIEW") }
            val openOrders = state.orders.count { it.status !in listOf("delivered", "cancelled", "rejected") }
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    MetricTile("Open Orders", openOrders.toString(), Emerald, Modifier.weight(1f))
                    MetricTile("Pending Vendors", pendingVendors.toString(), Saffron, Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    MetricTile("Catalog Reviews", pendingCatalog.toString(), Sky, Modifier.weight(1f))
                    MetricTile("Total Vendors", state.vendors.size.toString(), Plum, Modifier.weight(1f))
                }
            }
        }

        item {
            AdminSectionCard {
                Text("Quick Actions", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Plum)
                val quick = listOf(
                    AdminNavSection.ORDERS,
                    AdminNavSection.VENDORS,
                    AdminNavSection.APPROVALS,
                    AdminNavSection.PAYMENT_SETTINGS,
                    AdminNavSection.SHIPMENTS,
                    AdminNavSection.PAYOUTS,
                    AdminNavSection.STAFF,
                    AdminNavSection.AUDIT_LOGS
                ).filter { StaffAccess.canOpenSection(it, u.role, u.staffRoleActive, u.permissions) }
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    quick.chunked(2).forEach { pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            pair.forEach { sec ->
                                OutlinedButton(
                                    onClick = { onNavigate(sec) },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(12.dp)
                                ) {
                                    Text(sec.label, fontSize = 11.5.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                                }
                            }
                            if (pair.size == 1) Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun VendorsContent(state: AdminUiState, vm: AdminViewModel) {
    val u = state.user ?: return
    val canEdit = StaffAccess.can(u.role, u.staffRoleActive, u.permissions, "vendors", StaffLevel.EDIT)
    var filter by remember { mutableStateOf("ALL") }
    var approveTarget by remember { mutableStateOf<VendorSummary?>(null) }
    var commInput by remember { mutableStateOf("20") }
    var rejectTarget by remember { mutableStateOf<VendorSummary?>(null) }
    var rejectReason by remember { mutableStateOf("") }

    val filtered = remember(state.vendors, filter) {
        when (filter) {
            "PENDING" -> state.vendors.filter { it.status == "pending" || it.lifecycleStatus == "PENDING_REVIEW" }
            "APPROVED" -> state.vendors.filter { it.status in listOf("active", "approved") }
            "SUSPENDED" -> state.vendors.filter { it.status == "suspended" }
            else -> state.vendors.filter { it.status != "deleted" }
        }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("ALL" to "All", "PENDING" to "Pending", "APPROVED" to "Approved", "SUSPENDED" to "Suspended").forEach { (k, label) ->
                    FilterChip(selected = filter == k, onClick = { filter = k }, label = { Text(label, fontSize = 12.sp) })
                }
            }
        }
        if (filtered.isEmpty()) {
            item { EmptyState("No vendors here", "Try switching the filter tab above.") }
        } else {
            items(filtered, key = { it.id }) { v ->
                AdminSectionCard {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(v.storeName.ifBlank { "Unnamed Store" }, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = TextDark)
                            Text("${v.ownerName.ifBlank { "—" }} · ${v.phone.ifBlank { v.email }}", fontSize = 11.5.sp, color = TextMuted)
                        }
                        StatusPill(
                            v.status.ifBlank { "pending" },
                            bg = when (v.status) {
                                "active", "approved" -> EmeraldSoft
                                "suspended", "rejected" -> BerrySoft
                                else -> SaffronSoft
                            },
                            fg = when (v.status) {
                                "active", "approved" -> EmeraldDark
                                "suspended", "rejected" -> Berry
                                else -> Plum
                            }
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Comm: ${v.commissionPercent?.let { "${it}%" } ?: "—"}", fontSize = 11.5.sp, color = TextMuted)
                        Text("Fee: ${v.onboardingFeeStatus}", fontSize = 11.5.sp, color = TextMuted)
                    }
                    if (canEdit) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (v.status in listOf("pending", "rejected")) {
                                Button(
                                    onClick = { approveTarget = v; commInput = "20" },
                                    colors = ButtonDefaults.buttonColors(containerColor = Emerald),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                ) { Text("Approve", fontSize = 11.5.sp, fontWeight = FontWeight.Bold) }
                                OutlinedButton(
                                    onClick = { rejectTarget = v; rejectReason = "" },
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                ) { Text("Revision", fontSize = 11.5.sp) }
                            } else if (v.status in listOf("active", "approved")) {
                                OutlinedButton(
                                    onClick = { vm.setVendorStatus(v.id, "suspended") },
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                ) { Text("Suspend", fontSize = 11.5.sp, color = Berry) }
                            } else if (v.status == "suspended") {
                                Button(
                                    onClick = { vm.setVendorStatus(v.id, "active") },
                                    colors = ButtonDefaults.buttonColors(containerColor = Emerald),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                ) { Text("Reactivate", fontSize = 11.5.sp) }
                            }
                        }
                    }
                }
            }
        }
    }

    if (approveTarget != null) {
        val target = approveTarget!!
        AlertDialog(
            onDismissRequest = { approveTarget = null },
            title = { Text("Approve ${target.storeName}") },
            text = {
                OutlinedTextField(
                    value = commInput,
                    onValueChange = { commInput = it },
                    label = { Text("Commission %") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true
                )
            },
            confirmButton = {
                Button(onClick = {
                    val pct = commInput.toDoubleOrNull() ?: 20.0
                    vm.approveVendor(target.id, pct.coerceIn(0.0, 60.0))
                    approveTarget = null
                }) { Text("Confirm") }
            },
            dismissButton = { TextButton(onClick = { approveTarget = null }) { Text("Cancel") } }
        )
    }

    if (rejectTarget != null) {
        val target = rejectTarget!!
        AlertDialog(
            onDismissRequest = { rejectTarget = null },
            title = { Text("Request revision from ${target.storeName}") },
            text = {
                OutlinedTextField(
                    value = rejectReason,
                    onValueChange = { rejectReason = it },
                    label = { Text("What should they fix?") },
                    minLines = 2
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (rejectReason.isNotBlank()) {
                            vm.rejectVendor(target.id, rejectReason.trim())
                            rejectTarget = null
                        }
                    }
                ) { Text("Send") }
            },
            dismissButton = { TextButton(onClick = { rejectTarget = null }) { Text("Cancel") } }
        )
    }
}

@Composable
fun PaymentSettingsContent(state: AdminUiState, vm: AdminViewModel) {
    val cfg = state.onboardingFee
    if (cfg == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = Plum)
        }
        return
    }
    var enabled by remember(cfg) { mutableStateOf(cfg.enabled) }
    var amountText by remember(cfg) { mutableStateOf(cfg.amountRupees.toInt().toString()) }
    var label by remember(cfg) { mutableStateOf(cfg.label) }
    var description by remember(cfg) { mutableStateOf(cfg.description) }
    var coupons by remember(cfg) { mutableStateOf(cfg.coupons) }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = EmeraldSoft), border = BorderStroke(1.dp, Emerald.copy(alpha = 0.4f))) {
                Text(
                    "Applies strictly to vendor onboarding payments. Customer checkout and store coupons are unaffected.",
                    modifier = Modifier.padding(12.dp),
                    fontSize = 12.sp,
                    color = EmeraldDark
                )
            }
        }
        item {
            AdminSectionCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Require Onboarding Payment", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Switch(checked = enabled, onCheckedChange = { enabled = it })
                }
                OutlinedTextField(
                    value = amountText,
                    onValueChange = { amountText = it },
                    label = { Text("Fee Amount (INR)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("0", "2500", "5000").forEach { preset ->
                        FilterChip(selected = amountText == preset, onClick = { amountText = preset }, label = { Text("₹$preset") })
                    }
                }
                OutlinedTextField(value = label, onValueChange = { label = it }, label = { Text("Payment Label") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = description, onValueChange = { description = it }, label = { Text("Description") }, modifier = Modifier.fillMaxWidth())
                Button(
                    onClick = {
                        val amt = (amountText.toDoubleOrNull() ?: 0.0).coerceIn(0.0, 500000.0)
                        vm.saveOnboardingFeeSettings(cfg.copy(enabled = enabled, amountRupees = amt, label = label.trim(), description = description.trim(), coupons = coupons))
                    },
                    enabled = !state.busy,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = EmeraldDark)
                ) {
                    Text("Save Payment Settings", fontWeight = FontWeight.Bold)
                }
            }
        }
        item {
            Text("Onboarding Coupons (${coupons.size})", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Plum)
        }
        items(coupons.indices.toList()) { idx ->
            val c = coupons[idx]
            AdminSectionCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(c.code, fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace, fontSize = 14.sp)
                        val disc = if (c.discountType == "fixed") "₹${c.discountValue.toInt()} off" else "${c.discountValue.toInt()}% off"
                        Text("$disc · Used ${c.usedCount}${c.usageLimit?.let { " / $it" } ?: ""}", fontSize = 11.5.sp, color = TextMuted)
                    }
                    Switch(
                        checked = c.active && !c.expired,
                        onCheckedChange = { checked ->
                            coupons = coupons.mapIndexed { i, item -> if (i == idx) item.copy(active = checked, expired = false) else item }
                        }
                    )
                }
            }
        }
    }
}

@Composable
fun OrdersContent(state: AdminUiState) {
    val ctx = LocalContext.current
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("ALL") }
    var openId by remember { mutableStateOf<String?>(null) }
    val closed = listOf("delivered", "cancelled", "rejected", "payment_expired")
    val shown = remember(state.orders, query, filter) {
        val q = query.trim().lowercase()
        state.orders.filter { o ->
            val inTab = when (filter) {
                "OPEN" -> o.status.lowercase() !in closed
                "DELIVERED" -> o.status.equals("delivered", ignoreCase = true)
                "CANCELLED" -> o.status.lowercase() in listOf("cancelled", "rejected")
                else -> true
            }
            inTab && (q.isEmpty() || o.id.lowercase().contains(q) || o.customerName.lowercase().contains(q) || o.phone.contains(q))
        }
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            OutlinedTextField(
                value = query, onValueChange = { query = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                placeholder = { Text("Order number, name or phone") }
            )
        }
        item {
            Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("ALL" to "All", "OPEN" to "Open", "DELIVERED" to "Delivered", "CANCELLED" to "Cancelled").forEach { (k, label) ->
                    FilterChip(selected = filter == k, onClick = { filter = k }, label = { Text(label, fontSize = 12.sp) })
                }
            }
        }
        if (shown.isEmpty()) {
            item {
                if (state.orders.isEmpty()) EmptyState("No orders yet", "New customer orders appear here. Tap refresh to check again.")
                else EmptyState("Nothing found", "Change the search or the filter above.")
            }
        } else {
            items(shown, key = { it.id }) { o ->
                AdminSectionCard {
                    Column(
                        modifier = Modifier.fillMaxWidth().clickable { openId = if (openId == o.id) null else o.id },
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(o.customerName, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                Text(o.id, fontSize = 12.sp, color = TextDark)
                                Text("${o.createdAt} · ${o.itemCount} item(s) · ${o.paymentMethod.uppercase()}", fontSize = 11.sp, color = TextMuted)
                            }
                            Text(formatRupees(o.totalAmount), fontWeight = FontWeight.ExtraBold, fontSize = 15.sp, color = Plum)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            StatusPill(o.status.ifBlank { "new" }, bg = SkySoft, fg = Sky)
                            StatusPill(o.paymentStatus.ifBlank { "pending" }, bg = if (o.paymentStatus == "paid") EmeraldSoft else SaffronSoft, fg = if (o.paymentStatus == "paid") EmeraldDark else Plum)
                            Spacer(Modifier.weight(1f))
                            Icon(if (openId == o.id) Icons.Default.ExpandLess else Icons.Default.ExpandMore, contentDescription = if (openId == o.id) "Hide details" else "Show details", tint = TextMuted)
                        }
                    }
                    if (openId == o.id) {
                        HorizontalDivider(color = BorderColor)
                        o.lines.forEach { Text(it, fontSize = 13.sp) }
                        if (o.address.isNotBlank()) Text(o.address, fontSize = 12.5.sp, color = TextMuted)
                        if (o.phone.isNotBlank()) OutlinedButton(
                            onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${o.phone}"))) } },
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.Call, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Call ${o.phone}", fontSize = 12.5.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ApprovalsContent(state: AdminUiState) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (state.submissions.isEmpty()) {
            item { EmptyState("No catalog submissions", "Vendor product submissions will appear here.") }
        } else {
            item { OpenWebsiteButton("Check photos and approve on the website", "admin/vendor-catalog-approvals") }
            items(state.submissions, key = { it.id }) { s ->
                AdminSectionCard {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(s.productName, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                            Text("${s.vendorName.ifBlank { s.vendorId }} · ${formatRupees(s.price)}", fontSize = 11.5.sp, color = TextMuted)
                        }
                        StatusPill(s.status.ifBlank { "PENDING" })
                    }
                }
            }
        }
    }
}

@Composable
fun ShipmentsContent(state: AdminUiState) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (state.shipments.isEmpty()) {
            item { EmptyState("No shipments yet", "EKART shipments will appear here once booked.") }
        } else {
            items(state.shipments, key = { it.id }) { sh ->
                AdminSectionCard {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Order #${sh.orderId.take(12)}", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                            Text("${sh.courier} · AWB: ${sh.awb.ifBlank { "—" }}", fontSize = 11.5.sp, color = TextMuted)
                        }
                        StatusPill(sh.status.ifBlank { "created" }, bg = SkySoft, fg = Sky)
                    }
                }
            }
        }
    }
}

@Composable
fun PayoutsContent(state: AdminUiState) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (state.payouts.isEmpty()) {
            item { EmptyState("No payouts yet", "Vendor settlements will appear here.") }
        } else {
            items(state.payouts, key = { it.id }) { p ->
                AdminSectionCard {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(p.vendorName.ifBlank { p.vendorId }, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                            Text("UTR: ${p.utr.ifBlank { "Pending" }}", fontSize = 11.5.sp, color = TextMuted)
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(formatRupees(p.amount), fontWeight = FontWeight.ExtraBold, color = Plum)
                            StatusPill(p.status.ifBlank { "pending" }, bg = if (p.status == "paid") EmeraldSoft else SaffronSoft, fg = if (p.status == "paid") EmeraldDark else Plum)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun StaffContent(state: AdminUiState) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { Text("Roles (${state.staffRoles.size})", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Plum) }
        if (state.staffRoles.isEmpty()) {
            item { EmptyState("No staff roles", "Create roles from the web Admin Console.") }
        } else {
            items(state.staffRoles, key = { it.id }) { r ->
                AdminSectionCard {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(r.name, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        StatusPill(if (r.active) "Active" else "Off", bg = if (r.active) EmeraldSoft else BerrySoft, fg = if (r.active) EmeraldDark else Berry)
                    }
                    if (r.description.isNotBlank()) Text(r.description, fontSize = 12.sp, color = TextMuted)
                    val summary = r.permissions.entries.filter { it.value != "off" }.joinToString(", ") { "${it.key}:${it.value}" }
                    if (summary.isNotBlank()) Text(summary, fontSize = 11.sp, color = Plum, fontFamily = FontFamily.Monospace)
                }
            }
        }
        item { Spacer(Modifier.height(4.dp)); Text("Staff Members (${state.staffMembers.size})", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Plum) }
        items(state.staffMembers, key = { it.uid }) { m ->
            AdminSectionCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(m.name.ifBlank { m.email }, fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                        Text("${m.email} · ${m.staffRoleName}", fontSize = 11.5.sp, color = TextMuted)
                    }
                    StatusPill(m.status, bg = if (m.status == "active") EmeraldSoft else BerrySoft, fg = if (m.status == "active") EmeraldDark else Berry)
                }
            }
        }
    }
}

@Composable
fun SettingsContent(state: AdminUiState) {
    val s = state.storeSettings
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            if (s == null) {
                EmptyState("Loading settings", "Fetching BioCart store configuration…")
            } else {
                AdminSectionCard {
                    Text(s.storeName, fontWeight = FontWeight.ExtraBold, fontSize = 16.sp, color = Plum)
                    HorizontalDivider(color = BorderColor)
                    Text("Cash on Delivery: ${if (s.codEnabled) "Enabled" else "Disabled"}", fontSize = 13.sp)
                    Text("Flat Shipping Fee: ${formatRupees(s.flatShippingFee)}", fontSize = 13.sp)
                    Text("Free Shipping Above: ${formatRupees(s.freeShippingAbove)}", fontSize = 13.sp)
                    Text("Minimum Order Value: ${formatRupees(s.minOrderValue)}", fontSize = 13.sp)
                }
            }
        }
    }
}

@Composable
fun AuditLogsContent(state: AdminUiState) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (state.auditLogs.isEmpty()) {
            item { EmptyState("No audit logs", "Administrative actions appear here automatically.") }
        } else {
            items(state.auditLogs, key = { it.id }) { log ->
                AdminSectionCard {
                    Text(log.action, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = TextDark)
                    Text("${log.actor} · ${log.resourceType}/${log.resourceId}", fontSize = 11.sp, color = TextMuted, fontFamily = FontFamily.Monospace)
                    if (log.createdAt.isNotBlank()) Text(log.createdAt.take(19).replace("T", " "), fontSize = 10.5.sp, color = TextMuted)
                }
            }
        }
    }
}

@Composable
fun AdminApkInfoContent(state: AdminUiState, onSignOut: () -> Unit) {
    val ctx = LocalContext.current
    val rel = state.latestRelease
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            AdminSectionCard {
                Text("BioCart Admin Mobile App", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp, color = Plum)
                Text("Installed: v${BuildConfig.VERSION_NAME} (Code ${BuildConfig.VERSION_CODE})", fontSize = 12.5.sp)
                Text("Source commit: ${BuildConfig.SOURCE_COMMIT}", fontSize = 11.5.sp, color = TextMuted, fontFamily = FontFamily.Monospace)
                if (rel != null) {
                    HorizontalDivider(color = BorderColor)
                    val upToDate = BuildConfig.VERSION_CODE >= rel.versionCode
                    Text(
                        if (upToDate) "You are on the latest published version." else "New version available: v${rel.versionName} (Code ${rel.versionCode})",
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.5.sp,
                        color = if (upToDate) EmeraldDark else Plum
                    )
                    if (rel.apkDownloadUrl.isNotBlank() && !upToDate) {
                        Button(
                            onClick = {
                                runCatching {
                                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(rel.apkDownloadUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Plum, contentColor = Milk),
                            shape = RoundedCornerShape(12.dp)
                        ) { Text("Download Update APK") }
                    }
                }
                HorizontalDivider(color = BorderColor)
                OutlinedButton(
                    onClick = onSignOut,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.Logout, contentDescription = null, modifier = Modifier.size(16.dp), tint = Berry)
                    Spacer(Modifier.width(8.dp))
                    Text("Sign Out", color = Berry, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

/** Work that needs large pictures or long forms is done in the full admin console. */
@Composable
fun OpenWebsiteButton(label: String, path: String) {
    val ctx = LocalContext.current
    OutlinedButton(
        onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://biocart.in/$path"))) } },
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp)
    ) {
        Icon(Icons.Default.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.Bold)
    }
}
