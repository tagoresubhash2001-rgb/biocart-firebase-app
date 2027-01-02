package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Remove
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
import `in`.biocart.vendor.ui.components.*
import `in`.biocart.vendor.ui.theme.*

/**
 * Stock: one record per product (the live inventory count). Low stock = 10 or fewer available.
 * + / − change the count (saved with Save), the Sold out switch hides "Add to cart" for customers
 * without touching the count.
 */
@Composable
fun InventoryScreen(
    state: VendorUiState,
    onUpdateStock: (String, Int) -> Unit,
    onSetSoldOut: (String, Boolean) -> Unit,
    onAddProduct: () -> Unit,
    onLoadPrivateImage: suspend (String) -> ByteArray?
) {
    var typing by remember { mutableStateOf<ProductRecord?>(null) }
    var stockText by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("All") }
    // Unsaved +/- changes: productId -> new stock on hand
    val pending = remember { mutableStateMapOf<String, Int>() }

    val products = state.mergedProducts
    val low = products.count { it.isLowStock }
    val out = products.count { it.soldOut || it.availableQuantity <= 0 }
    val shown = when (filter) {
        "Low" -> products.filter { it.isLowStock }
        "Out" -> products.filter { it.soldOut || it.availableQuantity <= 0 }
        else -> products
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            HeroBanner(
                title = "Stock",
                subtitle = "${products.size} product(s) · low stock = ${ProductRecord.LOW_STOCK_AT} or fewer",
                trailing = {
                    Button(
                        onClick = onAddProduct,
                        colors = ButtonDefaults.buttonColors(containerColor = Milk, contentColor = Plum)
                    ) { Text("+ Add product", fontWeight = FontWeight.Bold) }
                }
            )
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCard("Low stock", "$low", modifier = Modifier.weight(1f), accent = Color(0xFFB45309), tint = SaffronSoft, onClick = { filter = "Low" })
                KpiCard("Out / sold out", "$out", modifier = Modifier.weight(1f), accent = Berry, tint = BerrySoft, onClick = { filter = "Out" })
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("All", "Low", "Out").forEach { f ->
                    FilterChip(selected = filter == f, onClick = { filter = f }, label = { Text(f) })
                }
            }
        }

        if (shown.isEmpty()) {
            item {
                Card(colors = CardDefaults.cardColors(containerColor = Color.White), border = BorderStroke(1.dp, BioCartBorder)) {
                    Text(
                        if (products.isEmpty()) "No products in the shop yet. Your drafts and sent products are in My products; after BioCart approves one it appears here."
                        else "Nothing in this list.",
                        color = BioCartMuted,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        } else {
            items(shown, key = { it.id }) { prod ->
                val target = pending[prod.id]
                val shownStock = target ?: prod.stockQuantity
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, if (prod.isLowStock) Saffron.copy(alpha = 0.6f) else BioCartBorder),
                    shape = RoundedCornerShape(18.dp)
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            RemoteOrPrivateImage(prod.image, onLoadPrivateImage, Modifier.size(60.dp))
                            Column(Modifier.weight(1f)) {
                                Text(prod.name, fontWeight = FontWeight.Bold, maxLines = 2)
                                Text("${prod.category} · ${formatRupees(prod.price)}", fontSize = 12.sp, color = BioCartMuted)
                                Text(
                                    "Available ${prod.availableQuantity}" + if (prod.reservedQuantity > 0) " · ${prod.reservedQuantity} in open orders" else "",
                                    fontSize = 12.sp, fontWeight = FontWeight.SemiBold
                                )
                            }
                            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                StatusPill(prod.liveStatus)
                                if (prod.approvalStatus.lowercase() !in listOf("approved", "published", "live")) {
                                    StatusPill(prod.approvalStatus)
                                }
                            }
                        }
                        if (prod.missing.isNotEmpty()) {
                            Text("To sell better, add: ${prod.missing.joinToString(", ")}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Saffron)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            FilledTonalIconButton(
                                onClick = { pending[prod.id] = (shownStock - 1).coerceAtLeast(0) },
                                enabled = !state.actionBusy && shownStock > 0
                            ) { Icon(Icons.Outlined.Remove, contentDescription = "One less") }
                            TextButton(onClick = { typing = prod; stockText = shownStock.toString() }) {
                                Text("$shownStock", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = Plum)
                            }
                            FilledTonalIconButton(
                                onClick = { pending[prod.id] = shownStock + 1 },
                                enabled = !state.actionBusy
                            ) { Icon(Icons.Outlined.Add, contentDescription = "One more") }
                            Spacer(Modifier.width(8.dp))
                            if (target != null && target != prod.stockQuantity) {
                                Button(
                                    onClick = { onUpdateStock(prod.id, target); pending.remove(prod.id) },
                                    enabled = !state.actionBusy,
                                    contentPadding = PaddingValues(horizontal = 12.dp)
                                ) { Text("Save", fontSize = 12.sp) }
                            }
                            Spacer(Modifier.weight(1f))
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text("Sold out", fontSize = 11.sp, color = BioCartMuted)
                                Switch(
                                    checked = prod.soldOut,
                                    onCheckedChange = { onSetSoldOut(prod.id, it) },
                                    enabled = !state.actionBusy,
                                    colors = SwitchDefaults.colors(checkedTrackColor = Berry)
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    typing?.let { prod ->
        AlertDialog(
            onDismissRequest = { typing = null },
            title = { Text("Stock: ${prod.name}") },
            text = {
                OutlinedTextField(
                    value = stockText,
                    onValueChange = { stockText = it.filter(Char::isDigit).take(7) },
                    label = { Text("Units on hand") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true
                )
            },
            confirmButton = {
                Button(onClick = {
                    stockText.toIntOrNull()?.let { qty ->
                        typing = null
                        pending.remove(prod.id)
                        onUpdateStock(prod.id, qty)
                    }
                }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { typing = null }) { Text("Cancel") } }
        )
    }
}
