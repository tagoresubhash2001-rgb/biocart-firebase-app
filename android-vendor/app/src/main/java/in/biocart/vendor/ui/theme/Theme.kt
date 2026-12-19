package `in`.biocart.vendor.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val BioCartForest = Color(0xFF063F36)
val BioCartEmerald = Color(0xFF08735B)
val BioCartLeaf = Color(0xFF73A85A)
val BioCartSurface = Color(0xFFF6FAF7)
val BioCartCard = Color(0xFFFFFFFF)
val BioCartSlate = Color(0xFF0F172A)
val BioCartMuted = Color(0xFF64748B)
val BioCartBorder = Color(0xFFE2E8F0)

private val LightColors = lightColorScheme(
    primary = BioCartEmerald,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD1FAE5),
    onPrimaryContainer = BioCartForest,
    secondary = BioCartLeaf,
    onSecondary = Color.White,
    background = BioCartSurface,
    onBackground = BioCartSlate,
    surface = BioCartCard,
    onSurface = BioCartSlate,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = BioCartMuted,
    outline = BioCartBorder,
    error = Color(0xFFDC2626)
)

@Composable
fun BioCartVendorTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LightColors,
        content = content
    )
}
