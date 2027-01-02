package `in`.biocart.vendor.ui.screens

import android.util.Base64
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Print
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.print.*
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.SectionHeader
import `in`.biocart.vendor.ui.components.StatusPill
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartForest
import `in`.biocart.vendor.ui.theme.BioCartMuted
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private const val MAX_ORDERS = 30
private val DONE = setOf("shipped", "delivered", "cancelled", "rejected")

private class ReadyPdf(val file: File, val sheets: Int, val setup: PrintSetup, val skipped: List<String>)

/** Print one order or many; paper, slip size and the place on the sheet are remembered. */
@Composable
fun PrintOrdersScreen(
    state: VendorUiState,
    initialOrder: String?,
    onLoadLabel: suspend (String) -> Result<String>,
    onLoadCare: suspend () -> CareContact
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var picked by remember { mutableStateOf(listOfNotNull(initialOrder)) }
    var setup by remember { mutableStateOf(PrintSetupStore.load(context)) }
    var query by remember { mutableStateOf("") }
    var showOld by remember { mutableStateOf(initialOrder != null) }
    var busy by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    // A finished PDF belongs to the choices it was made from.
    var ready by remember(picked, setup) { mutableStateOf<ReadyPdf?>(null) }

    val shown = remember(state.orders, query, showOld, picked) {
        val q = query.trim().lowercase()
        state.orders.filter { o ->
            if (q.isNotEmpty()) o.orderNumber.lowercase().contains(q) || o.fulfilment.name.lowercase().contains(q)
            else showOld || o.status.lowercase() !in DONE || o.orderNumber in picked
        }
    }
    val allIds = shown.take(MAX_ORDERS).map { it.orderNumber }
    val allPicked = allIds.isNotEmpty() && picked.containsAll(allIds)
    val grid = sheetGrid(setup.paper, setup.slip)!!
    val places = picked.size * if (setup.content == PrintContent.BOTH) 2 else 1

    fun change(next: PrintSetup) {
        setup = next.valid()
        PrintSetupStore.save(context, setup)
    }

    fun makePdf() {
        val wanted = setup
        val list = state.orders.filter { it.orderNumber in picked }.sortedBy { it.createdAtMillis }
        if (list.isEmpty()) return
        busy = "Making the PDF…"; message = ""
        scope.launch {
            try {
                val folder = OrderPrint.folder(context)
                withContext(Dispatchers.IO) { folder.listFiles()?.forEach { it.delete() } }
                val skipped = mutableListOf<String>()
                val jobs = list.mapIndexedNotNull { i, o ->
                    var label: File? = null
                    if (wanted.content != PrintContent.SLIP) {
                        busy = "Getting courier label ${i + 1} of ${list.size}…"
                        val awb = o.trackingNumber?.takeIf { it.isNotBlank() } ?: o.awbNumber?.takeIf { it.isNotBlank() }
                        val pdf = awb?.let { onLoadLabel(it).getOrNull() }?.takeIf { it.isNotBlank() }
                        if (pdf == null) skipped += o.orderNumber
                        else label = withContext(Dispatchers.IO) { File(folder, "label-$i.pdf").apply { writeBytes(Base64.decode(pdf, Base64.DEFAULT)) } }
                    }
                    val slip = o.takeIf { wanted.content != PrintContent.LABEL }
                    if (slip == null && label == null) null else PrintJobItem(slip, label)
                }
                if (jobs.isEmpty()) {
                    message = "These orders have no courier label yet. Book the courier first, or choose Order slip."
                } else {
                    busy = "Making the PDF…"
                    val care = onLoadCare()
                    val name = if (list.size == 1) list[0].orderNumber else "${list.size}-orders"
                    val out = File(folder, "BioCart-$name-${wanted.paper.name}.pdf")
                    val sheets = withContext(Dispatchers.IO) { OrderPrint.write(jobs, wanted, care, out) }
                    ready = ReadyPdf(out, sheets, wanted, skipped)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                message = "The PDF could not be made. Please try again."
            } finally {
                busy = ""
            }
        }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { SectionHeader("Print orders", "Choose one order, or many together. Your phone number is never printed.") }
        item {
            OutlinedTextField(
                value = query, onValueChange = { query = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                placeholder = { Text("Order number or customer name") }
            )
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(enabled = allIds.isNotEmpty() && busy.isEmpty(), onClick = { picked = if (allPicked) emptyList() else allIds }) {
                    Text(if (allPicked) "Clear all" else "Choose all (${allIds.size})")
                }
                FilterChip(selected = showOld, onClick = { showOld = !showOld }, label = { Text("Old orders too") })
            }
        }
        if (shown.isEmpty()) item {
            Text(
                if (state.orders.isEmpty()) "No orders yet." else "No orders waiting to be sent. Tap \"Old orders too\" to print an older one.",
                color = BioCartMuted, modifier = Modifier.padding(vertical = 16.dp)
            )
        }
        items(shown, key = { it.orderNumber }) { o ->
            val on = o.orderNumber in picked
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(if (on) 2.dp else 1.dp, if (on) BioCartForest else BioCartBorder),
                modifier = Modifier.fillMaxWidth().toggleable(value = on, enabled = busy.isEmpty(), role = Role.Checkbox) {
                    when {
                        on -> picked = picked - o.orderNumber
                        picked.size >= MAX_ORDERS -> message = "You can print up to $MAX_ORDERS orders in one PDF."
                        else -> picked = picked + o.orderNumber
                    }
                }
            ) {
                Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = on, onCheckedChange = null)
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(o.orderNumber, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(listOf(o.fulfilment.name, o.fulfilment.city).filter { it.isNotBlank() }.joinToString(", "), fontSize = 13.sp)
                        Text(
                            o.items.joinToString(", ") { "${it.name} ×${it.quantity}" },
                            fontSize = 12.sp, color = BioCartMuted, maxLines = 1, overflow = TextOverflow.Ellipsis
                        )
                    }
                    StatusPill(o.status)
                }
            }
        }
        item {
            Card(colors = CardDefaults.cardColors(containerColor = Color.White), border = BorderStroke(1.dp, BioCartBorder)) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Print setup", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Choice("What to print", PrintContent.entries, setup.content, { it.label }) { change(setup.copy(content = it)) }
                    Choice("Paper in printer", PaperSize.entries, setup.paper, { it.label }) { change(setup.copy(paper = it, start = 0)) }
                    Choice("Size of each slip", PaperSize.entries.filter { sheetGrid(setup.paper, it) != null }, setup.slip, {
                        val n = sheetGrid(setup.paper, it)!!.places
                        if (n > 1) "${it.label} (×$n)" else it.label
                    }) { change(setup.copy(slip = it, start = 0)) }

                    Text(if (grid.places > 1) "Tap the place where printing starts" else "One slip on each sheet", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Column(
                        modifier = Modifier.align(Alignment.CenterHorizontally).width(if (grid.w > grid.h) 240.dp else 180.dp)
                            .aspectRatio(grid.w / grid.h).border(2.dp, BioCartMuted)
                    ) {
                        for (r in 0 until grid.rows) Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
                            for (c in 0 until grid.cols) {
                                val i = r * grid.cols + c
                                val filled = i >= setup.start && i < setup.start + maxOf(1, places)
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier.weight(1f).fillMaxHeight().border(0.5.dp, BioCartMuted)
                                        .background(if (filled) BioCartForest else Color.White)
                                        .clickable(enabled = grid.places > 1 && busy.isEmpty()) { change(setup.copy(start = i)) }
                                        .semantics { contentDescription = "Start at row ${r + 1}, column ${c + 1}" }
                                ) { if (filled) Text("${i - setup.start + 1}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold) }
                            }
                        }
                    }
                    Text(
                        (if (picked.isEmpty()) "Choose orders first." else "${picked.size} order(s) chosen.") + " This setup is saved for next time.",
                        fontSize = 12.sp, color = BioCartMuted
                    )
                    if (message.isNotEmpty()) Text(message, color = MaterialTheme.colorScheme.error, fontSize = 13.sp)

                    val pdf = ready
                    if (pdf == null) {
                        Button(onClick = { makePdf() }, enabled = picked.isNotEmpty() && busy.isEmpty(), modifier = Modifier.fillMaxWidth()) {
                            if (busy.isNotEmpty()) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                            }
                            Text(busy.ifEmpty { "Make PDF" })
                        }
                    } else {
                        Text("PDF is ready: ${pdf.sheets} sheet(s) of ${pdf.setup.paper.label}", fontWeight = FontWeight.Bold)
                        if (pdf.skipped.isNotEmpty()) Text("No courier label for: ${pdf.skipped.joinToString(", ")}", fontSize = 13.sp, color = Color(0xFFB45309))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(modifier = Modifier.weight(1f), onClick = {
                                runCatching { OrderPrint.print(context, pdf.file, pdf.setup, pdf.sheets) }
                                    .onFailure { message = "This phone has no print service. Use Share and send the PDF to your printer app." }
                            }) { Icon(Icons.Outlined.Print, contentDescription = null); Spacer(Modifier.width(6.dp)); Text("Print") }
                            OutlinedButton(modifier = Modifier.weight(1f), onClick = {
                                runCatching { OrderPrint.share(context, pdf.file) }.onFailure { message = "The PDF could not be shared." }
                            }) { Icon(Icons.Outlined.Share, contentDescription = null); Spacer(Modifier.width(6.dp)); Text("Share") }
                        }
                        Text("In the print window you can also choose \"Save as PDF\".", fontSize = 12.sp, color = BioCartMuted)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> Choice(title: String, options: List<T>, selected: T, label: (T) -> String, onPick: (T) -> Unit) {
    Column {
        Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            options.forEach { FilterChip(selected = it == selected, onClick = { onPick(it) }, label = { Text(label(it)) }) }
        }
    }
}
