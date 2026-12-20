package `in`.biocart.vendor.ui.components

import android.graphics.BitmapFactory
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.ui.theme.BioCartBorder
import `in`.biocart.vendor.ui.theme.BioCartEmerald
import `in`.biocart.vendor.ui.theme.BioCartMuted
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.URL
import java.text.NumberFormat
import java.util.Locale

private val inrFormat: NumberFormat by lazy {
    NumberFormat.getCurrencyInstance(Locale("en", "IN")).apply {
        maximumFractionDigits = 2
    }
}

/**
 * Where an image path points. Website catalogue images are stored as site paths ("/images/x.webp"),
 * so they are loaded from https://biocart.in. Seller uploads still waiting for review are private
 * Storage paths and return null (loaded through the signed-in Storage/Functions route instead).
 */
fun resolveImageUrl(pathOrUrl: String): String? {
    val p = pathOrUrl.trim()
    return when {
        p.startsWith("https://") || p.startsWith("http://") -> p
        p.startsWith("//") -> "https:$p"
        p.startsWith("vendor_catalog_submissions/") || p.startsWith("gs://") -> null
        p.startsWith("/") -> "https://biocart.in$p"
        p.isNotEmpty() -> "https://biocart.in/$p"
        else -> null
    }
}

/** Small in-memory cache so lists scroll smoothly on low-memory phones. */
object ImageCache {
    private val cache = object : android.util.LruCache<String, ImageBitmap>(12 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.width * value.height * 4
    }
    fun get(key: String): ImageBitmap? = if (key.isBlank()) null else cache.get(key)
    fun put(key: String, value: ImageBitmap) { cache.put(key, value) }
}

/** Decode at most ~[maxPx] on the long side, so a 4000px photo never fills the memory. */
fun decodeSampled(bytes: ByteArray, maxPx: Int): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxPx) sample *= 2
    val opts = BitmapFactory.Options().apply {
        inSampleSize = sample
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)?.asImageBitmap()
}

fun formatRupees(amount: Double): String = inrFormat.format(amount)
fun formatPaise(paise: Long): String = inrFormat.format(paise / 100.0)

@Composable
fun StatusPill(status: String, modifier: Modifier = Modifier) {
    val norm = status.uppercase()
    val (bg, fg) = when (norm) {
        "PENDING_REVIEW", "NEW", "RECEIVED", "PENDING", "PENDING_APPROVAL", "IN_REVIEW", "SENT FOR REVIEW", "IN REVIEW" -> Color(0xFFFEF3C7) to Color(0xFF92400E)
        "UNDER_REVIEW", "ACCEPTED", "PROCESSING", "IN_TRANSIT", "PICKED_UP" -> Color(0xFFDBEAFE) to Color(0xFF1E40AF)
        "REVISION_REQUIRED", "PACKED", "LOW STOCK", "LOW_STOCK", "CHANGES NEEDED" -> Color(0xFFFFEDD5) to Color(0xFF9A3412)
        "APPROVED", "DELIVERED", "IN STOCK", "PAID", "ACTIVE", "LIVE" -> Color(0xFFD1FAE5) to Color(0xFF065F46)
        "PUBLISHED", "SHIPPED" -> Color(0xFFEBDDEB) to Color(0xFF310A31)
        "REJECTED", "CANCELLED", "OUT OF STOCK", "OUT_OF_STOCK", "SOLD OUT", "NOT APPROVED" -> Color(0xFFFEE2E2) to Color(0xFF991B1B)
        else -> Color(0xFFF1F5F9) to Color(0xFF334155)
    }
    Surface(
        modifier = modifier,
        color = bg,
        shape = RoundedCornerShape(999.dp)
    ) {
        Text(
            text = norm.replace("_", " "),
            color = fg,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
        )
    }
}

@Composable
fun KpiCard(
    label: String,
    value: String,
    subtitle: String? = null,
    modifier: Modifier = Modifier,
    accent: Color = `in`.biocart.vendor.ui.theme.Plum,
    tint: Color = `in`.biocart.vendor.ui.theme.PlumSoft,
    onClick: (() -> Unit)? = null
) {
    Card(
        modifier = if (onClick != null) modifier.clickable(onClick = onClick) else modifier,
        colors = CardDefaults.cardColors(containerColor = tint),
        border = BorderStroke(1.dp, accent.copy(alpha = 0.18f)),
        shape = RoundedCornerShape(18.dp)
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(
                Modifier
                    .width(5.dp)
                    .fillMaxHeight()
                    .background(accent)
            )
            Column(modifier = Modifier.padding(14.dp)) {
                Text(text = label, fontSize = 12.sp, color = BioCartMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(6.dp))
                AnimatedContent(targetState = value, label = "kpi") { v ->
                    Text(text = v, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = accent)
                }
                if (!subtitle.isNullOrBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Text(text = subtitle, fontSize = 11.sp, color = BioCartMuted, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

/** Fades and lifts content in once, when it first appears (cheap: one graphicsLayer animation). */
@Composable
fun AppearIn(index: Int = 0, content: @Composable () -> Unit) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { shown = true }
    val alpha by animateFloatAsState(
        targetValue = if (shown) 1f else 0f,
        animationSpec = tween(durationMillis = 260, delayMillis = (index.coerceAtMost(6)) * 40),
        label = "appearAlpha"
    )
    Box(Modifier.graphicsLayer {
        this.alpha = alpha
        translationY = (1f - alpha) * 24f
    }) { content() }
}

/** The Plum banner used at the top of the main screens. */
@Composable
fun HeroBanner(title: String, subtitle: String, modifier: Modifier = Modifier, trailing: @Composable (() -> Unit)? = null) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(`in`.biocart.vendor.ui.theme.SunriseGradient)
            .padding(18.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, color = `in`.biocart.vendor.ui.theme.Milk, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
                Spacer(Modifier.height(4.dp))
                Text(subtitle, color = `in`.biocart.vendor.ui.theme.Milk.copy(alpha = 0.85f), fontSize = 12.sp)
            }
            trailing?.invoke()
        }
    }
}

@Composable
fun SectionHeader(title: String, subtitle: String? = null) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        if (!subtitle.isNullOrBlank()) {
            Spacer(Modifier.height(2.dp))
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = BioCartMuted)
        }
    }
}

@Composable
fun RemoteOrPrivateImage(
    pathOrUrl: String,
    loadPrivateBytes: suspend (String) -> ByteArray?,
    modifier: Modifier = Modifier
) {
    var bitmap by remember(pathOrUrl) { mutableStateOf(ImageCache.get(pathOrUrl)) }

    LaunchedEffect(pathOrUrl) {
        if (pathOrUrl.isBlank() || bitmap != null) return@LaunchedEffect
        val decoded = withContext(Dispatchers.IO) {
            val bytes = when (val url = resolveImageUrl(pathOrUrl)) {
                null -> loadPrivateBytes(pathOrUrl)
                else -> runCatching {
                    (URL(url).openConnection() as java.net.HttpURLConnection).run {
                        connectTimeout = 10_000
                        readTimeout = 15_000
                        inputStream.use { it.readBytes() }
                    }
                }.getOrNull()
            }
            if (bytes == null || bytes.isEmpty()) null else decodeSampled(bytes, 480)
        }
        if (decoded != null) {
            ImageCache.put(pathOrUrl, decoded)
            bitmap = decoded
        }
    }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color(0xFFF3EBDD)),
        contentAlignment = Alignment.Center
    ) {
        val loaded = bitmap
        if (loaded != null) {
            Image(
                bitmap = loaded,
                contentDescription = "Product image",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        } else {
            Icon(Icons.Outlined.Image, contentDescription = null, tint = BioCartMuted)
        }
    }
}
