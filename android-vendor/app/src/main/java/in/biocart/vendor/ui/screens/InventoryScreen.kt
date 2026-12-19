package `in`.biocart.vendor.ui.screens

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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.ProductRecord
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.RemoteOrPrivateImage
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.components.formatRupees
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartMuted

@Composable
fun InventoryScreen(
    state: VendorUiState,
    onUpdateStock: (String, Int) -> Unit,
    onLoadPrivateImage: suspend (String) -> ByteArray?
) {
    var editing by remember { mutableStateOf<ProductRecord?>(null) }
    var stockText by remember { mutableStateOf("") }

    val products = state.mergedProducts

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader("Inventory", "${products.size} live vendor product(s)")
        }

        if (products.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder)
                ) {
                    Text(
                        "No published products yet. Products appear here once Admin approves and publishes them.",
                        color = BioCartMuted,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        } else {
            items(products, key = { it.id }) { prod ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, BioCartBorder),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        RemoteOrPrivateImage(
                            pathOrUrl = prod.image,
                            loadPrivateBytes = onLoadPrivateImage,
                            modifier = Modifier.size(60.dp)
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(prod.name, fontWeight = FontWeight.Bold)
                            Text(
                                "${prod.category} · ${formatRupees(prod.price)} · SKU ${prod.sku}",
                                fontSize = 12.sp,
                                color = BioCartMuted
                            )
                            Text(
                                "Available: ${prod.availableQuantity} · Reserved: ${prod.reservedQuantity}",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            StatusPill(prod.stockStatus)
                            OutlinedButton(
                                onClick = {
                                    editing = prod
                                    stockText = prod.stockQuantity.toString()
                                },
                                enabled = !state.actionBusy
                            ) {
                                Text("Update Stock", fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
        }
    }

    editing?.let { prod ->
        AlertDialog(
            onDismissRequest = { editing = null },
            title = { Text("Update Stock: ${prod.name}") },
            text = {
                OutlinedTextField(
                    value = stockText,
                    onValueChange = { stockText = it },
                    label = { Text("Stock on Hand") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val qty = stockText.toIntOrNull()
                        if (qty != null && qty >= 0) {
                            editing = null
                            onUpdateStock(prod.id, qty)
                        }
                    }
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { editing = null }) { Text("Cancel") }
            }
        )
    }
}
