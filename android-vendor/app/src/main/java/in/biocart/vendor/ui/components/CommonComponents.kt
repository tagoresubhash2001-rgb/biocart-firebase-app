package `in`.biocart.vendor.ui.components

import android.graphics.BitmapFactory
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

fun formatRupees(amount: Double): String = inrFormat.format(amount)
fun formatPaise(paise: Long): String = inrFormat.format(paise / 100.0)

@Composable
fun StatusPill(status: String, modifier: Modifier = Modifier) {
    val norm = status.uppercase()
    val (bg, fg) = when (norm) {
        "PENDING_REVIEW", "NEW", "RECEIVED" -> Color(0xFFFEF3C7) to Color(0xFF92400E)
        "UNDER_REVIEW", "ACCEPTED", "PROCESSING", "IN_TRANSIT", "PICKED_UP" -> Color(0xFFDBEAFE) to Color(0xFF1E40AF)
        "REVISION_REQUIRED", "PACKED", "LOW STOCK", "LOW_STOCK" -> Color(0xFFFFEDD5) to Color(0xFF9A3412)
        "APPROVED", "DELIVERED", "IN STOCK", "PAID", "ACTIVE" -> Color(0xFFD1FAE5) to Color(0xFF065F46)
        "PUBLISHED", "SHIPPED" -> Color(0xFFEDE9FE) to Color(0xFF5B21B6)
        "REJECTED", "CANCELLED", "OUT OF STOCK", "OUT_OF_STOCK" -> Color(0xFFFEE2E2) to Color(0xFF991B1B)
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
    modifier: Modifier = Modifier
) {
    Card(
        modifier = modifier,
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, BioCartBorder),
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(text = label, fontSize = 12.sp, color = BioCartMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(6.dp))
            Text(text = value, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))
            if (!subtitle.isNullOrBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(text = subtitle, fontSize = 11.sp, color = BioCartEmerald, fontWeight = FontWeight.Medium)
            }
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
    var bitmap by remember(pathOrUrl) { mutableStateOf<ImageBitmap?>(null) }

    LaunchedEffect(pathOrUrl) {
        bitmap = null
        if (pathOrUrl.isBlank()) return@LaunchedEffect
        val bytes = withContext(Dispatchers.IO) {
            if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
                runCatching { URL(pathOrUrl).openStream().use { it.readBytes() } }.getOrNull()
            } else {
                loadPrivateBytes(pathOrUrl)
            }
        }
        if (bytes != null && bytes.isNotEmpty()) {
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { bmp ->
                bitmap = bmp.asImageBitmap()
            }
        }
    }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color(0xFFF1F5F9)),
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
