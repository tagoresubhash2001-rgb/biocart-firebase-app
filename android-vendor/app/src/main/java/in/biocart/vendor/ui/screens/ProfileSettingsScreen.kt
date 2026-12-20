package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.AppUpdateStage
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun ProfileSettingsScreen(
    state: VendorUiState,
    onSavePreferences: (String, String, Boolean, Boolean, Boolean) -> Unit,
    onSaveBank: (String, String, String, String, String, String) -> Unit = { _, _, _, _, _, _ -> },
    onSaveBusiness: (String, String, String, String, String, String) -> Unit = { _, _, _, _, _, _ -> },
    onChangePassword: (String, String, String) -> Unit = { _, _, _ -> },
    onSyncToken: () -> Unit,
    onCheckUpdates: () -> Unit,
    onDownloadUpdate: () -> Unit,
    onCancelUpdate: () -> Unit,
    onInstallDownloadedUpdate: () -> Unit,
    onSignOut: () -> Unit
) {
    val v = state.vendor
    var phone by remember(v?.phone) { mutableStateOf(v?.phone.orEmpty()) }
    var description by remember(v?.description) { mutableStateOf(v?.description.orEmpty()) }
    var notifyOrders by remember(v?.notifyOrders) { mutableStateOf(v?.notifyOrders ?: true) }
    var notifyLowStock by remember(v?.notifyLowStock) { mutableStateOf(v?.notifyLowStock ?: true) }
    var notifySettlements by remember(v?.notifySettlements) { mutableStateOf(v?.notifySettlements ?: true) }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            `in`.biocart.vendor.ui.components.HeroBanner(
                title = v?.storeName.orEmpty().ifBlank { "Your store" },
                subtitle = when (v?.status) {
                    "pending" -> "Waiting for BioCart approval"
                    "active", "approved" -> "Approved · commission ${"%.1f".format(v?.commissionRate ?: 0.0).removeSuffix(".0")}%"
                    else -> v?.status.orEmpty()
                }
            )
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(v?.storeName.orEmpty(), fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text("Owner: ${v?.ownerName.orEmpty()}", fontSize = 13.sp)
                    Text("Email: ${v?.email.orEmpty()}", fontSize = 13.sp, color = BioCartMuted)
                    if (v?.status != "pending") {
                        Text("Commission: ${"%.1f".format(v?.commissionRate ?: 0.0).removeSuffix(".0")}%", fontSize = 13.sp, color = `in`.biocart.vendor.ui.theme.Plum, fontWeight = FontWeight.SemiBold)
                    }
                    if (v?.pickupAddressLine1?.isNotBlank() == true) {
                        Text(
                            "Pickup: ${v.pickupAddressLine1}, ${v.pickupCity}, ${v.pickupState} ${v.pickupPincode}",
                            fontSize = 12.sp,
                            color = BioCartMuted
                        )
                    }
                    if (v?.ekartPickupAlias?.isNotBlank() == true) {
                        Text("EKART Pickup Alias: ${v.ekartPickupAlias}", fontSize = 12.sp, color = BioCartMuted)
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
                    Text("Editable Contact & Alert Preferences", fontWeight = FontWeight.Bold)
                    OutlinedTextField(
                        value = phone,
                        onValueChange = { phone = it },
                        label = { Text("Business Phone") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = description,
                        onValueChange = { description = it },
                        label = { Text("Store Description") },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth()
                    )
                    ToggleRow("Order & Shipment Alerts", notifyOrders) { notifyOrders = it }
                    ToggleRow("Low Stock & Out of Stock Alerts", notifyLowStock) { notifyLowStock = it }
                    ToggleRow("Payment & Settlement Alerts", notifySettlements) { notifySettlements = it }

                    Button(
                        onClick = { onSavePreferences(phone, description, notifyOrders, notifyLowStock, notifySettlements) },
                        enabled = !state.actionBusy,
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Save Settings") }
                }
            }
        }

        item { BusinessDetailsCard(state, onSaveBusiness) }
        item { BankDetailsCard(state, onSaveBank) }
        if (state.signsInWithPassword) {
            item { PasswordCard(state, onChangePassword) }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Push Notifications (FCM)", fontWeight = FontWeight.Bold)
                    Text(state.fcmTokenStatus, fontSize = 12.sp, color = BioCartMuted)
                    OutlinedButton(onClick = onSyncToken) { Text("Refresh Push Token") }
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
                    val upd = state.appUpdate
                    Text("Application Version & Updates", fontWeight = FontWeight.Bold)
                    Text(
                        "Installed: v${upd.installedVersionName} (Build ${upd.installedVersionCode})",
                        fontSize = 12.sp,
                        color = BioCartMuted
                    )
                    upd.latestRelease?.let { rel ->
                        Text(
                            "Latest Published: v${rel.versionName} (Build ${rel.versionCode}) · ${rel.minAndroidVersion}",
                            fontSize = 12.sp,
                            color = if (rel.versionCode > upd.installedVersionCode) Color(0xFF065F46) else BioCartMuted
                        )
                        if (rel.releaseNotes.isNotBlank()) {
                            Text(rel.releaseNotes, fontSize = 12.sp, color = Color(0xFF334155))
                        }
                    }
                    upd.errorMessage?.let { err ->
                        Text(err, fontSize = 12.sp, color = Color(0xFFDC2626))
                    }
                    if (upd.stage == AppUpdateStage.DOWNLOADING) {
                        LinearProgressIndicator(
                            progress = { (upd.downloadPercent / 100f).coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        Text("Downloading update… ${upd.downloadPercent}%", fontSize = 11.sp, color = BioCartMuted)
                    } else if (upd.stage == AppUpdateStage.VERIFYING) {
                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        Text("Verifying package identity & signature…", fontSize = 11.sp, color = BioCartMuted)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = onCheckUpdates,
                            enabled = upd.stage != AppUpdateStage.CHECKING && upd.stage != AppUpdateStage.DOWNLOADING
                        ) {
                            Text(if (upd.stage == AppUpdateStage.CHECKING) "Checking…" else "Check Updates")
                        }
                        when (upd.stage) {
                            AppUpdateStage.DOWNLOADING -> OutlinedButton(onClick = onCancelUpdate) { Text("Cancel") }
                            AppUpdateStage.READY_TO_INSTALL, AppUpdateStage.PERMISSION_REQUIRED ->
                                Button(onClick = onInstallDownloadedUpdate) { Text("Install APK") }
                            AppUpdateStage.UPDATE_AVAILABLE ->
                                Button(onClick = onDownloadUpdate) { Text("Update Now") }
                            AppUpdateStage.FAILED -> if (upd.latestRelease != null && upd.latestRelease.versionCode > upd.installedVersionCode) {
                                Button(onClick = onDownloadUpdate) { Text("Retry Update") }
                            }
                            else -> Unit
                        }
                    }
                }
            }
        }

        item {
            OutlinedButton(
                onClick = onSignOut,
                modifier = Modifier.fillMaxWidth().height(48.dp)
            ) {
                Text("Sign Out", color = Color(0xFFDC2626), fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, fontSize = 13.sp)
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

@Composable
private fun SettingsCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, BioCartBorder),
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, fontWeight = FontWeight.Bold, color = `in`.biocart.vendor.ui.theme.Plum)
            content()
        }
    }
}

@Composable
private fun BusinessDetailsCard(state: VendorUiState, onSave: (String, String, String, String, String, String) -> Unit) {
    val v = state.vendor
    var open by remember { mutableStateOf(false) }
    var line1 by remember(v?.pickupAddressLine1) { mutableStateOf(v?.pickupAddressLine1.orEmpty()) }
    var city by remember(v?.pickupCity) { mutableStateOf(v?.pickupCity.orEmpty()) }
    var st by remember(v?.pickupState) { mutableStateOf(v?.pickupState.orEmpty()) }
    var pin by remember(v?.pickupPincode) { mutableStateOf(v?.pickupPincode.orEmpty()) }
    var gstin by remember(v?.gstin) { mutableStateOf(v?.gstin.orEmpty()) }
    var udyam by remember(v?.udyam) { mutableStateOf(v?.udyam.orEmpty()) }
    SettingsCard("Pickup address & GST") {
        Text(
            listOf(v?.pickupAddressLine1, v?.pickupCity, v?.pickupState, v?.pickupPincode).filterNot { it.isNullOrBlank() }.joinToString(", ").ifBlank { "No pickup address yet" },
            fontSize = 12.sp, color = BioCartMuted
        )
        Text(
            when {
                !v?.gstin.isNullOrBlank() -> "GSTIN ${v?.gstin}"
                !v?.udyam.isNullOrBlank() -> "Udyam ${v?.udyam}"
                else -> "No GSTIN / Udyam saved"
            },
            fontSize = 12.sp, color = BioCartMuted
        )
        if (!open) {
            OutlinedButton(onClick = { open = true }) { Text("Edit") }
        } else {
            OutlinedTextField(line1, { line1 = it }, label = { Text("Address line") }, modifier = Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(city, { city = it }, label = { Text("City") }, singleLine = true, modifier = Modifier.weight(1f))
                OutlinedTextField(st, { st = it }, label = { Text("State") }, singleLine = true, modifier = Modifier.weight(1f))
            }
            OutlinedTextField(pin, { pin = it.filter(Char::isDigit).take(6) }, label = { Text("PIN code") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(gstin, { gstin = it.uppercase().take(15) }, label = { Text("GSTIN (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            if (gstin.isBlank()) {
                OutlinedTextField(udyam, { udyam = it.uppercase().take(25) }, label = { Text("Udyam number") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
            Text("A new pickup address is used for the next EKART bookings. Tell BioCart support if a parcel is already booked.", fontSize = 11.sp, color = BioCartMuted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { onSave(line1, city, st, pin, gstin, udyam); open = false }, enabled = !state.actionBusy) { Text("Save") }
                TextButton(onClick = { open = false }) { Text("Cancel") }
            }
        }
    }
}

@Composable
private fun BankDetailsCard(state: VendorUiState, onSave: (String, String, String, String, String, String) -> Unit) {
    val v = state.vendor
    var open by remember { mutableStateOf(false) }
    var holder by remember { mutableStateOf("") }
    var bank by remember { mutableStateOf("") }
    var account by remember { mutableStateOf("") }
    var account2 by remember { mutableStateOf("") }
    var ifsc by remember { mutableStateOf("") }
    var current by remember { mutableStateOf(true) }
    SettingsCard("Payout bank account") {
        Text(v?.bankMasked?.ifBlank { null } ?: "No bank account saved yet", fontSize = 12.sp, color = BioCartMuted)
        if (!v?.bankStatus.isNullOrBlank()) {
            Text(
                when (v?.bankStatus) {
                    "verified" -> "✓ Checked by BioCart"
                    "pending" -> "Waiting for BioCart to check it"
                    else -> v?.bankStatus.orEmpty()
                },
                fontSize = 12.sp,
                color = if (v?.bankStatus == "verified") `in`.biocart.vendor.ui.theme.Leaf else Color(0xFFB45309)
            )
        }
        if (!open) {
            OutlinedButton(onClick = { open = true }) { Text(if (v?.bankMasked.isNullOrBlank()) "Add bank account" else "Change bank account") }
        } else {
            OutlinedTextField(holder, { holder = it }, label = { Text("Account holder name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(bank, { bank = it }, label = { Text("Bank name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(account, { account = it.filter(Char::isDigit).take(18) }, label = { Text("Account number") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(account2, { account2 = it.filter(Char::isDigit).take(18) }, label = { Text("Re-enter account number") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(ifsc, { ifsc = it.uppercase().take(11) }, label = { Text("IFSC code") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row {
                FilterChip(selected = current, onClick = { current = true }, label = { Text("Current") })
                Spacer(Modifier.width(8.dp))
                FilterChip(selected = !current, onClick = { current = false }, label = { Text("Savings") })
            }
            Text("New bank details are checked by BioCart before the next payout.", fontSize = 11.sp, color = BioCartMuted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        onSave(holder, bank, account, account2, ifsc, if (current) "current" else "savings")
                        open = false; account = ""; account2 = ""
                    },
                    enabled = !state.actionBusy
                ) { Text("Save") }
                TextButton(onClick = { open = false }) { Text("Cancel") }
            }
        }
    }
}

@Composable
private fun PasswordCard(state: VendorUiState, onChange: (String, String, String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var next2 by remember { mutableStateOf("") }
    val hidden = androidx.compose.ui.text.input.PasswordVisualTransformation()
    SettingsCard("Password") {
        if (!open) {
            OutlinedButton(onClick = { open = true }) { Text("Change password") }
        } else {
            OutlinedTextField(current, { current = it }, label = { Text("Current password") }, singleLine = true, visualTransformation = hidden, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(next, { next = it }, label = { Text("New password (8+ characters)") }, singleLine = true, visualTransformation = hidden, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(next2, { next2 = it }, label = { Text("Repeat new password") }, singleLine = true, visualTransformation = hidden, modifier = Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { onChange(current, next, next2); open = false; current = ""; next = ""; next2 = "" },
                    enabled = !state.actionBusy
                ) { Text("Change") }
                TextButton(onClick = { open = false }) { Text("Cancel") }
            }
        }
    }
}