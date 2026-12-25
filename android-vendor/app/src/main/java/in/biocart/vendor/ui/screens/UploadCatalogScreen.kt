package `in`.biocart.vendor.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.CatalogDraftItem
import `in`.biocart.vendor.data.CatalogValidator
import `in`.biocart.vendor.data.CategoryOption
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.RemoteOrPrivateImage
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartEmerald
import `in`.biocart.vendor.ui.theme.BioCartMuted

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UploadCatalogScreen(
    state: VendorUiState,
    onUpdateDraft: (String, (CatalogDraftItem) -> CatalogDraftItem) -> Unit,
    onAddProduct: () -> Unit,
    onRemoveProduct: (String) -> Unit,
    onUploadMainImage: (Uri, String) -> Unit,
    onUploadAdditionalImage: (Uri, String) -> Unit,
    onValidate: () -> Boolean,
    onSaveOrSubmit: (Boolean) -> Unit,
    onLoadPrivateImage: suspend (String) -> ByteArray?,
    onOpenHistory: () -> Unit
) {
    var activeTargetId by remember { mutableStateOf<String?>(null) }
    var pickingAdditional by remember { mutableStateOf(false) }
    var confirmDialog by remember { mutableStateOf(false) }

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val id = activeTargetId
        if (uri != null && id != null) {
            if (pickingAdditional) {
                onUploadAdditionalImage(uri, id)
            } else {
                onUploadMainImage(uri, id)
            }
        }
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    SectionHeader(
                        title = "Add products",
                        subtitle = "${state.catalogDrafts.size} product(s) in this list"
                    )
                }
                TextButton(onClick = onOpenHistory) { Text("My products") }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = `in`.biocart.vendor.ui.theme.SaffronSoft),
                border = BorderStroke(1.dp, `in`.biocart.vendor.ui.theme.Saffron.copy(alpha = 0.5f)),
                shape = RoundedCornerShape(14.dp)
            ) {
                Text(
                    "New products go to BioCart for review and appear for customers after approval. Later price, stock and weight changes go live straight away.",
                    fontSize = 12.sp,
                    color = `in`.biocart.vendor.ui.theme.Plum,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }

        itemsIndexed(state.catalogDrafts, key = { _, item -> item.id }) { index, item ->
            ProductDraftCard(
                index = index,
                item = item,
                canRemove = state.catalogDrafts.size > 1,
                categories = state.categories,
                errors = state.catalogErrors[item.id].orEmpty(),
                onUpdate = { transform -> onUpdateDraft(item.id, transform) },
                onPickMainImage = {
                    activeTargetId = item.id
                    pickingAdditional = false
                    imagePicker.launch("image/*")
                },
                onPickAdditionalImage = {
                    activeTargetId = item.id
                    pickingAdditional = true
                    imagePicker.launch("image/*")
                },
                onRemove = { onRemoveProduct(item.id) },
                onLoadPrivateImage = onLoadPrivateImage
            )
        }

        item {
            OutlinedButton(
                onClick = onAddProduct,
                enabled = state.catalogDrafts.size < 200 && !state.catalogBusy,
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(Icons.Outlined.Add, contentDescription = null)
                Spacer(Modifier.width(6.dp))
                Text("Add another product to this list")
            }
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = { onSaveOrSubmit(false) },
                    enabled = !state.catalogBusy,
                    modifier = Modifier.weight(1f).height(48.dp)
                ) {
                    Text("Save Draft")
                }
                Button(
                    onClick = {
                        if (onValidate()) confirmDialog = true
                    },
                    enabled = !state.catalogBusy,
                    modifier = Modifier.weight(1f).height(48.dp)
                ) {
                    if (state.catalogBusy) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = Color.White)
                    } else {
                        Text("Send for review")
                    }
                }
            }
        }
    }

    if (confirmDialog) {
        AlertDialog(
            onDismissRequest = { confirmDialog = false },
            title = { Text("Confirm Catalog Submission") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "Batch ${state.batchId.take(10)} · ${state.catalogDrafts.size} product(s) will enter PENDING REVIEW.",
                        fontSize = 13.sp,
                        color = BioCartMuted
                    )
                    state.catalogDrafts.take(6).forEachIndexed { idx, p ->
                        Text(
                            "${idx + 1}. ${p.name} — Original ₹${p.originalPrice} · MRP ₹${p.mrp} · Selling ₹${p.price}",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                    if (state.catalogDrafts.size > 6) {
                        Text("…and ${state.catalogDrafts.size - 6} more product(s)", fontSize = 12.sp, color = BioCartMuted)
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        confirmDialog = false
                        onSaveOrSubmit(true)
                    }
                ) { Text("Confirm & Submit") }
            },
            dismissButton = {
                TextButton(onClick = { confirmDialog = false }) { Text("Back to Edit") }
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProductDraftCard(
    index: Int,
    item: CatalogDraftItem,
    canRemove: Boolean,
    categories: List<CategoryOption>,
    errors: List<String>,
    onUpdate: ((CatalogDraftItem) -> CatalogDraftItem) -> Unit,
    onPickMainImage: () -> Unit,
    onPickAdditionalImage: () -> Unit,
    onRemove: () -> Unit,
    onLoadPrivateImage: suspend (String) -> ByteArray?
) {
    var catExpanded by remember { mutableStateOf(false) }

    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, if (errors.isNotEmpty()) Color(0xFFFCA5A5) else BioCartBorder),
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Product ${index + 1}", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                if (canRemove) {
                    IconButton(onClick = onRemove) {
                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove product", tint = Color(0xFFDC2626))
                    }
                }
            }

            // Main Image Upload
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(
                    modifier = Modifier
                        .size(88.dp)
                        .clickable(onClick = onPickMainImage)
                ) {
                    if (item.imagePath.isNotBlank()) {
                        RemoteOrPrivateImage(
                            pathOrUrl = item.imagePath,
                            loadPrivateBytes = onLoadPrivateImage,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(Color(0xFFF1F5F9), RoundedCornerShape(12.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Outlined.AddPhotoAlternate, contentDescription = "Choose product image", tint = BioCartEmerald)
                        }
                    }
                    if (item.isUploadingImage) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(12.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(24.dp), color = Color.White, strokeWidth = 2.dp)
                        }
                    }
                }

                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Product Image * (JPG, PNG, WebP · max 6 MB)", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onPickMainImage, enabled = !item.isUploadingImage) {
                            Text(if (item.imagePath.isBlank()) "Upload Image" else "Replace", fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = onPickAdditionalImage,
                            enabled = !item.isUploadingImage && item.additionalImagePaths.size < 3
                        ) {
                            Text("+ More photos (${item.additionalImagePaths.size}/3)", fontSize = 12.sp)
                        }
                    }
                }
            }

            if (item.additionalImagePaths.isNotEmpty()) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    itemsIndexed(item.additionalImagePaths) { imgIdx, path ->
                        Box(modifier = Modifier.size(56.dp)) {
                            RemoteOrPrivateImage(
                                pathOrUrl = path,
                                loadPrivateBytes = onLoadPrivateImage,
                                modifier = Modifier.fillMaxSize()
                            )
                            IconButton(
                                onClick = {
                                    onUpdate { cur ->
                                        cur.copy(additionalImagePaths = cur.additionalImagePaths.filterIndexed { i, _ -> i != imgIdx })
                                    }
                                },
                                modifier = Modifier.align(Alignment.TopEnd).size(20.dp)
                            ) {
                                Icon(Icons.Outlined.Close, contentDescription = "Remove extra image", tint = Color.Red)
                            }
                        }
                    }
                }
            }

            OutlinedTextField(
                value = item.name,
                onValueChange = { v -> onUpdate { it.copy(name = v) } },
                label = { Text("Product Name *") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            ExposedDropdownMenuBox(
                expanded = catExpanded,
                onExpandedChange = { catExpanded = !catExpanded }
            ) {
                OutlinedTextField(
                    value = item.category,
                    onValueChange = {},
                    readOnly = true,
                    label = { Text("Product Category *") },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = catExpanded) },
                    modifier = Modifier.menuAnchor(MenuAnchorType.PrimaryNotEditable).fillMaxWidth()
                )
                ExposedDropdownMenu(
                    expanded = catExpanded,
                    onDismissRequest = { catExpanded = false }
                ) {
                    categories.forEach { cat ->
                        DropdownMenuItem(
                            text = { Text(if (cat.parentId != null) "↳ ${cat.name}" else cat.name) },
                            onClick = {
                                onUpdate { it.copy(category = cat.name, categoryId = cat.id) }
                                catExpanded = false
                            }
                        )
                    }
                }
            }

            OutlinedTextField(
                value = item.description,
                onValueChange = { v -> onUpdate { it.copy(description = v) } },
                label = { Text("Product Description (optional)") },
                supportingText = { Text("Leave empty and BioCart writes it, plus the Google search text, automatically.", fontSize = 11.sp) },
                minLines = 3,
                modifier = Modifier.fillMaxWidth()
            )

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = item.originalPrice,
                    onValueChange = { v -> onUpdate { it.copy(originalPrice = v) } },
                    label = { Text("Original Price *") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = item.mrp,
                    onValueChange = { v -> onUpdate { it.copy(mrp = v) } },
                    label = { Text("MRP *") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = item.price,
                    onValueChange = { v -> onUpdate { it.copy(price = v) } },
                    label = { Text("BioCart Selling Price *") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = item.stockQuantity,
                    onValueChange = { v -> onUpdate { it.copy(stockQuantity = v) } },
                    label = { Text("Stock Qty") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
            }

            Text("Quantity in one pack * (shown under the price)", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            OutlinedTextField(
                value = item.weight,
                onValueChange = { v -> onUpdate { it.copy(weight = v) } },
                label = { Text("Quantity, e.g. 500") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            val selectedUnit = CatalogValidator.normalizeUnit(item.unit)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                items(CatalogValidator.QUANTITY_UNITS.size) { i ->
                    val u = CatalogValidator.QUANTITY_UNITS[i]
                    FilterChip(
                        selected = selectedUnit == u,
                        onClick = { onUpdate { it.copy(unit = u) } },
                        label = { Text(u, fontSize = 12.sp) }
                    )
                }
            }
            val qtyNum = item.weight.toDoubleOrNull()
            if (qtyNum != null && qtyNum > 0 && selectedUnit.isNotEmpty()) {
                val shown = if (qtyNum % 1.0 == 0.0) qtyNum.toLong().toString() else qtyNum.toString()
                Text("Customers see: ₹${item.price.ifBlank { "—" }} · $shown $selectedUnit", fontSize = 12.sp, color = BioCartEmerald)
            }

            OutlinedTextField(
                value = item.variants,
                onValueChange = { v -> onUpdate { it.copy(variants = v) } },
                label = { Text("Product Variants (comma-separated)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            if (errors.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFFEF2F2), RoundedCornerShape(10.dp))
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    errors.forEach { e ->
                        Text("• $e", fontSize = 12.sp, color = Color(0xFF991B1B))
                    }
                }
            }
        }
    }
}
