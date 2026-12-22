package `in`.biocart.vendor.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.LiveTrackingResult
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted
import kotlinx.coroutines.launch

@Composable
fun ShippingScreen(
    state: VendorUiState,
    onTrackShipment: suspend (String) -> Result<LiveTrackingResult>,
    onGetLabelUrl: suspend (String) -> Result<String>,
    onCheckPincode: suspend (String) -> Result<Pair<Boolean, String>>
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pincode by remember { mutableStateOf("") }
    var pincodeResult by remember { mutableStateOf<String?>(null) }
    var trackingResult by remember { mutableStateOf<LiveTrackingResult?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader("Shipping & Tracking", "EKART bookings, live carrier scans, and 4×6 shipping labels")
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BioCartBorder),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Check EKART PIN Serviceability", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = pincode,
                            onValueChange = { if (it.length <= 6) pincode = it },
                            label = { Text("6-digit PIN") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        Button(
                            onClick = {
                                scope.launch {
                                    onCheckPincode(pincode)
                                        .onSuccess { (_, msg) -> pincodeResult = msg }
                                        .onFailure { pincodeResult = it.message }
                                }
                            },
                            enabled = pincode.length == 6
                        ) { Text("Check") }
                    }
                    pincodeResult?.let { Text(it, fontSize = 12.sp, color = Color(0xFF065F46)) }
                }
            }
        }

        errorMsg?.let { msg ->
            item {
                Text(msg, color = Color(0xFFDC2626), fontSize = 12.sp)
            }
        }

        if (state.shipments.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder)
                ) {
                    Text(
                        "No EKART shipments booked yet. Pack an order in Orders to dispatch with EKART.",
                        color = BioCartMuted,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        } else {
            items(state.shipments, key = { it.id }) { s ->
                val awb = s.trackingNumber.ifBlank { s.waybill }
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text("Order ${s.orderNumber}", fontWeight = FontWeight.Bold)
                                Text("AWB: $awb", fontSize = 12.sp, color = BioCartMuted)
                            }
                            StatusPill(s.status)
                        }
                        if (s.carrierStatus.isNotBlank()) {
                            Text(s.carrierStatus, fontSize = 12.sp, color = BioCartMuted)
                        }
                        if (s.lastError.isNotBlank() && s.status == "booking_failed") {
                            Text(s.lastError, fontSize = 12.sp, color = Color(0xFFB91C1C))
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        onTrackShipment(awb)
                                            .onSuccess { trackingResult = it; errorMsg = null }
                                            .onFailure { errorMsg = it.message }
                                    }
                                },
                                enabled = awb.isNotBlank()
                            ) { Text("Live Track", fontSize = 12.sp) }
                            Button(
                                onClick = {
                                    scope.launch {
                                        onGetLabelUrl(awb)
                                            .onSuccess { url ->
                                                if (url.isNotBlank()) {
                                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                                                }
                                            }
                                            .onFailure { errorMsg = it.message }
                                    }
                                },
                                enabled = awb.isNotBlank()
                            ) { Text("4×6 Label", fontSize = 12.sp) }
                        }
                    }
                }
            }
        }
    }

    trackingResult?.let { tr ->
        AlertDialog(
            onDismissRequest = { trackingResult = null },
            title = { Text("AWB ${tr.waybill}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Status: ${tr.status} (${tr.carrierStatus})", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    tr.expectedDeliveryDate?.let { Text("Expected: $it", fontSize = 12.sp) }
                    HorizontalDivider()
                    if (tr.scans.isEmpty()) {
                        Text("No scans reported yet.", fontSize = 12.sp, color = BioCartMuted)
                    } else {
                        tr.scans.take(6).forEach { sc ->
                            Text("• ${sc.instructions.ifBlank { sc.status }} (${sc.location})", fontSize = 12.sp)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { trackingResult = null }) { Text("Close") }
            }
        )
    }
}
