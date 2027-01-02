package `in`.biocart.vendor.print

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import androidx.core.content.FileProvider
import `in`.biocart.vendor.data.VendorOrder
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/*
 * Order slips as one PDF, the same as the website's "Print orders" page (src/utils/orderPrint.ts).
 * Owner rule (2 Jan 2027): a slip never shows the seller's mobile number; help and returns go to BioCart.
 */

/** Paper sizes in points (72 per inch). */
enum class PaperSize(val label: String, val w: Float, val h: Float) {
    A2("A2", 1190.55f, 1683.78f),
    A4("A4", 595.28f, 841.89f),
    A5("A5", 419.53f, 595.28f),
    A6("A6", 297.64f, 419.53f),
    LEGAL("Legal", 612f, 1008f),
    LABEL("4×6 inch", 288f, 432f)
}

enum class PrintContent(val label: String) { SLIP("Order slip"), LABEL("Courier label"), BOTH("Both") }

data class SheetGrid(val w: Float, val h: Float, val cols: Int, val rows: Int) { val places: Int get() = cols * rows }

/** How many slips of one size fit on a sheet; the sheet is turned sideways when more fit that way. */
fun sheetGrid(paper: PaperSize, slip: PaperSize): SheetGrid? {
    fun fit(w: Float, h: Float) = SheetGrid(w, h, floor((w + 2f) / slip.w).toInt(), floor((h + 2f) / slip.h).toInt())
    val tall = fit(paper.w, paper.h)
    val wide = fit(paper.h, paper.w)
    val best = if (wide.places > tall.places) wide else tall
    return best.takeIf { it.places > 0 }
}

data class PrintSetup(
    val paper: PaperSize = PaperSize.A4,
    val slip: PaperSize = PaperSize.A6,
    val content: PrintContent = PrintContent.SLIP,
    val start: Int = 0
) {
    /** The same choices, made possible: the slip fits the paper and the place exists. */
    fun valid(): PrintSetup {
        val fitting = if (sheetGrid(paper, slip) == null) copy(slip = paper) else this
        return fitting.copy(start = start.coerceIn(0, sheetGrid(fitting.paper, fitting.slip)!!.places - 1))
    }
}

object PrintSetupStore {
    private fun prefs(context: Context) = context.getSharedPreferences("biocart_print_setup", Context.MODE_PRIVATE)
    fun load(context: Context): PrintSetup = runCatching {
        val p = prefs(context)
        PrintSetup(
            PaperSize.valueOf(p.getString("paper", "A4")!!),
            PaperSize.valueOf(p.getString("slip", "A6")!!),
            PrintContent.valueOf(p.getString("content", "SLIP")!!),
            p.getInt("start", 0)
        ).valid()
    }.getOrDefault(PrintSetup())

    fun save(context: Context, s: PrintSetup) {
        prefs(context).edit().putString("paper", s.paper.name).putString("slip", s.slip.name)
            .putString("content", s.content.name).putInt("start", s.start).apply()
    }
}

/** What to draw for one order: its slip, its courier label (a PDF file), or both. */
class PrintJobItem(val order: VendorOrder?, val label: File?)

data class CareContact(val phone: String = "+91 9494080479", val email: String = "biocart.2025@gmail.com")

private val PHONE = Regex("(?:\\+?91[\\s-]?|\\b0)?\\b[6-9]\\d{4}[\\s-]?\\d{5}\\b")
/** A mobile number typed into a product name would otherwise reach the customer. */
fun withoutPhone(s: String): String = s.replace(PHONE, "").replace(Regex("\\s{2,}"), " ").trim()

object OrderPrint {
    private val GREEN = Color.rgb(0, 69, 66)
    private val INK = Color.rgb(18, 23, 31)
    private val SOFT = Color.rgb(92, 99, 110)
    private const val RETURN_ADDRESS =
        "D.No. 21-4-28, Amarasudha Nilayam, Shiv Jyoti Nagar, near Govinda, Tirupati, Andhra Pradesh - 517507"

    fun folder(context: Context) = File(context.cacheDir, "prints").apply { mkdirs() }

    /** Writes the PDF and returns the number of sheets. */
    fun write(jobs: List<PrintJobItem>, wanted: PrintSetup, care: CareContact, out: File): Int {
        val setup = wanted.valid()
        val doc = PdfDocument()
        try {
            val sheets = Sheets(doc, sheetGrid(setup.paper, setup.slip)!!, setup.start)
            jobs.forEach { job ->
                job.order?.let { Slip(sheets, it, care).draw() }
                job.label?.let { drawLabel(sheets, it) }
            }
            val count = sheets.finish()
            FileOutputStream(out).use { doc.writeTo(it) }
            return count
        } finally {
            doc.close()
        }
    }

    private class Sheets(private val doc: PdfDocument, val grid: SheetGrid, start: Int) {
        val cw = grid.w / grid.cols
        val ch = grid.h / grid.rows
        private var page: PdfDocument.Page? = null
        private var used = start
        private var count = 0
        val canvas: Canvas get() = page!!.canvas

        /** Left and top of the next free place. */
        fun next(): Pair<Float, Float> {
            if (page == null || used >= grid.places) {
                page?.let { doc.finishPage(it); used = 0 }
                count++
                page = doc.startPage(PdfDocument.PageInfo.Builder(ceil(grid.w).toInt(), ceil(grid.h).toInt(), count).create())
                val cut = Paint().apply {
                    style = Paint.Style.STROKE; strokeWidth = 0.5f; color = Color.rgb(184, 189, 196)
                    pathEffect = DashPathEffect(floatArrayOf(4f, 4f), 0f)
                }
                for (c in 1 until grid.cols) canvas.drawLine(c * cw, 0f, c * cw, grid.h, cut)
                for (r in 1 until grid.rows) canvas.drawLine(0f, r * ch, grid.w, r * ch, cut)
            }
            val at = Pair((used % grid.cols) * cw, (used / grid.cols) * ch)
            used++
            return at
        }

        fun finish(): Int {
            page?.let { doc.finishPage(it) }
            page = null
            return count
        }
    }

    private fun drawLabel(sheets: Sheets, file: File) {
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
            PdfRenderer(fd).use { pdf ->
                for (i in 0 until pdf.pageCount) {
                    pdf.openPage(i).use { p ->
                        // About 300 dots per inch, so the barcode scans as well as on the courier's own label.
                        val k = min(300f / 72f, 2400f / max(p.width, p.height))
                        val bitmap = Bitmap.createBitmap((p.width * k).toInt(), (p.height * k).toInt(), Bitmap.Config.ARGB_8888)
                        bitmap.eraseColor(Color.WHITE)
                        p.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
                        val (x, y) = sheets.next()
                        val scale = min((sheets.cw - 8f) / p.width, (sheets.ch - 8f) / p.height)
                        val left = x + (sheets.cw - p.width * scale) / 2f
                        val top = y + (sheets.ch - p.height * scale) / 2f
                        sheets.canvas.drawBitmap(
                            bitmap, null, RectF(left, top, left + p.width * scale, top + p.height * scale),
                            Paint(Paint.FILTER_BITMAP_FLAG)
                        )
                        bitmap.recycle()
                    }
                }
            }
        }
    }

    private class Slip(private val sheets: Sheets, private val o: VendorOrder, private val care: CareContact) {
        private val s = max(0.95f, min(sheets.cw / 297f, sheets.ch / 419f).pow(0.75f))
        private val pad = 15f * s
        private val inner = sheets.cw - 2 * pad
        private var left = 0f
        private var right = 0f
        private var y = 0f
        private var bottom = 0f
        private var part = 0

        private fun paint(size: Float, bold: Boolean, ink: Int = INK) = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
            textSize = size * s
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            color = ink
        }

        private fun text(t: String, x: Float, size: Float, bold: Boolean = false, ink: Int = INK, toRight: Boolean = false, up: Float = 0f) {
            val p = paint(size, bold, ink)
            if (toRight) p.textAlign = Paint.Align.RIGHT
            sheets.canvas.drawText(t, x, y - up * s, p)
        }

        private fun wrap(t: String, p: Paint, width: Float): List<String> {
            val out = mutableListOf<String>()
            var line = ""
            for (word in t.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }) {
                var w = word
                val joined = if (line.isEmpty()) w else "$line $w"
                if (p.measureText(joined) <= width) { line = joined; continue }
                if (line.isNotEmpty()) out += line
                while (p.measureText(w) > width && w.length > 1) {
                    val n = p.breakText(w, true, width, null).coerceIn(1, w.length - 1)
                    out += w.substring(0, n); w = w.substring(n)
                }
                line = w
            }
            if (line.isNotEmpty()) out += line
            return out
        }

        private fun block(t: String, size: Float, bold: Boolean = false) {
            wrap(t, paint(size, bold), inner).forEach { text(it, left, size, bold); y += size * 1.22f * s }
        }

        private fun rule() {
            sheets.canvas.drawLine(left, y, right, y, Paint().apply { strokeWidth = 0.7f * s; color = Color.rgb(179, 184, 191) })
            y += 11f * s
        }

        private fun open() {
            val (x, top) = sheets.next()
            part++
            left = x + pad; right = left + inner; y = top + pad + 12f * s; bottom = top + sheets.ch - pad
            text("BioCart", left, 16f, true, GREEN)
            text(o.orderNumber, right, 10.5f, true, toRight = true, up = 2f)
            y += 11f * s
            val date = SimpleDateFormat("dd MMM yyyy", Locale.ENGLISH).format(Date(if (o.createdAtMillis > 0) o.createdAtMillis else System.currentTimeMillis()))
            text("Order slip", left, 7.5f, ink = SOFT)
            text(if (part > 1) "Continued, page $part" else date, right, 7.5f, ink = SOFT, toRight = true)
            y += 7f * s
            rule()
        }

        private val priceRight get() = right - 56f * s
        private val qtyRight get() = priceRight - 54f * s

        private fun head() {
            text("ITEM", left, 7f, true, SOFT)
            text("QTY", qtyRight, 7f, true, SOFT, true)
            text("PRICE", priceRight, 7f, true, SOFT, true)
            text("TOTAL", right, 7f, true, SOFT, true)
            y += 11f * s
        }

        private fun number(n: Double) = String.format(Locale.ENGLISH, "%.2f", n)
        private fun money(n: Double) = "₹${number(n)}"

        fun draw() {
            val f = o.fulfilment
            val paid = o.customerPaidPaise?.let { it / 100.0 } ?: o.subtotal
            val cod = f.codAmountPaise / 100.0
            // COD parcels: the courier collects this seller's items plus, on one parcel, the delivery fee.
            val delivery = if (cod > 0) max(0.0, cod - paid) else 0.0
            val discount = max(0.0, o.subtotal - paid)
            val awb = o.trackingNumber?.takeIf { it.isNotBlank() } ?: o.awbNumber?.takeIf { it.isNotBlank() }

            open()
            y += 2f * s
            text(if (cod > 0) "COD: collect ${money(cod)}" else "PREPAID", left, 11.5f, true)
            awb?.let { text("EKART $it", right, 8f, toRight = true) }
            y += 9f * s
            rule()
            text("DELIVER TO", left, 7f, true, SOFT); y += 13f * s
            block(f.name.ifBlank { "Customer" }, 11.5f, true)
            block(f.address, 9f)
            block(listOf(f.city, f.state).filter { it.isNotBlank() }.joinToString(", ") + if (f.zip.isNotBlank()) " - ${f.zip}" else "", 10f, true)
            if (f.phone.isNotBlank()) block("Phone: ${f.phone}", 9.5f)
            y -= 3f * s
            rule()

            head()
            o.items.forEach { item ->
                val name = withoutPhone(if (item.variant.isNullOrBlank()) item.name else "${item.name} (${item.variant})")
                val lines = wrap(name, paint(8.8f, false), qtyRight - 22f * s - left).take(4).ifEmpty { listOf("") }
                if (y + (lines.size - 1) * 10.5f * s > bottom) { open(); head() }
                text("${item.quantity}", qtyRight, 9.5f, true, toRight = true)
                text(number(item.price), priceRight, 8.8f, toRight = true)
                text(number(item.total), right, 8.8f, true, toRight = true)
                lines.forEach { text(it, left, 8.8f); y += 10.5f * s }
                y += 2.5f * s
            }

            val sums = buildList {
                if (discount > 0.004 || delivery > 0.004) add(Triple("Items", money(o.subtotal), false))
                if (discount > 0.004) add(Triple("Discount", "- ${money(discount)}", false))
                if (delivery > 0.004) add(Triple("Delivery", money(delivery), false))
                add(Triple("Total", money(paid + delivery), true))
            }
            val address = wrap(RETURN_ADDRESS, paint(8f, false), inner).size
            val footer = (56f + sums.size * 11.5f + address * 9.8f + 22.8f) * s
            if (y + footer > bottom + 8f * s) open() else { y -= 4f * s; rule() }
            sums.forEach { (name, value, strong) ->
                val size = if (strong) 10.5f else 8.8f
                text(name, left, size, strong); text(value, right, size, strong, toRight = true)
                y += 11.5f * s
            }
            y -= 3f * s
            rule()
            text("FROM / RETURN TO / HELP", left, 7f, true, SOFT); y += 11.5f * s
            block("BioCart", 9.5f, true)
            block(RETURN_ADDRESS, 8f)
            block("Customer care: ${care.phone}", 8.5f, true)
            block("Email: ${care.email} | Web: biocart.in", 8.5f)
        }
    }

    /** Opens Android's own print window with the right paper already chosen. Needs an Activity context. */
    fun print(activity: Context, file: File, setup: PrintSetup, sheets: Int) {
        val grid = sheetGrid(setup.paper, setup.slip) ?: return
        val media = when (setup.paper) {
            PaperSize.A2 -> PrintAttributes.MediaSize.ISO_A2
            PaperSize.A4 -> PrintAttributes.MediaSize.ISO_A4
            PaperSize.A5 -> PrintAttributes.MediaSize.ISO_A5
            PaperSize.A6 -> PrintAttributes.MediaSize.ISO_A6
            PaperSize.LEGAL -> PrintAttributes.MediaSize.NA_LEGAL
            PaperSize.LABEL -> PrintAttributes.MediaSize("biocart_4x6", "4×6 inch", 4000, 6000)
        }.let { if (grid.w > grid.h) it.asLandscape() else it.asPortrait() }
        val adapter = object : PrintDocumentAdapter() {
            override fun onLayout(old: PrintAttributes?, new: PrintAttributes, cancel: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?) {
                if (cancel.isCanceled) { callback.onLayoutCancelled(); return }
                callback.onLayoutFinished(
                    PrintDocumentInfo.Builder(file.name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(sheets).build(),
                    old != new
                )
            }

            override fun onWrite(pages: Array<out PageRange>, destination: ParcelFileDescriptor, cancel: CancellationSignal, callback: WriteResultCallback) {
                try {
                    file.inputStream().use { from -> FileOutputStream(destination.fileDescriptor).use { from.copyTo(it) } }
                    if (cancel.isCanceled) callback.onWriteCancelled() else callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
                } catch (e: Exception) {
                    callback.onWriteFailed(e.message)
                }
            }
        }
        (activity.getSystemService(Context.PRINT_SERVICE) as PrintManager).print(
            file.nameWithoutExtension, adapter,
            PrintAttributes.Builder().setMediaSize(media).setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()
        )
    }

    fun share(context: Context, file: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = android.content.ClipData.newRawUri(file.name, uri)
        context.startActivity(Intent.createChooser(send, "Share or save the PDF"))
    }
}
