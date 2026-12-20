package `in`.biocart.vendor.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// BioCart Vendor brand (owner, 20 Dec 2026): Plum #310A31 + Milk #F4ECD6, colourful accents like the website.
val Plum = Color(0xFF310A31)
val PlumDeep = Color(0xFF1F051F)
val PlumMid = Color(0xFF5A1F5A)
val PlumSoft = Color(0xFFEBDDEB)
val Milk = Color(0xFFF4ECD6)
val MilkLight = Color(0xFFFBF7EC)
val Saffron = Color(0xFFE9A23B)
val Leaf = Color(0xFF2F855A)
val LeafSoft = Color(0xFFDDF3E4)
val Berry = Color(0xFFC2416B)
val Sky = Color(0xFF2B6CB0)
val SkySoft = Color(0xFFDCEBFA)
val SaffronSoft = Color(0xFFFCEFD6)
val BerrySoft = Color(0xFFFBE1E9)

// Older names kept so every screen picks up the new palette.
val BioCartForest = Plum
val BioCartEmerald = PlumMid
val BioCartLeaf = Saffron
val BioCartSurface = Milk
val BioCartCard = Color(0xFFFFFFFF)
val BioCartSlate = Color(0xFF231A23)
val BioCartMuted = Color(0xFF6E6270)
val BioCartBorder = Color(0xFFE6DAC0)

val PlumGradient = Brush.linearGradient(listOf(PlumDeep, Plum, PlumMid))
val SunriseGradient = Brush.linearGradient(listOf(Plum, Berry, Saffron))

private val LightColors = lightColorScheme(
    primary = Plum,
    onPrimary = Milk,
    primaryContainer = PlumSoft,
    onPrimaryContainer = Plum,
    secondary = Saffron,
    onSecondary = PlumDeep,
    secondaryContainer = SaffronSoft,
    onSecondaryContainer = Color(0xFF5C3B00),
    tertiary = Leaf,
    onTertiary = Color.White,
    tertiaryContainer = LeafSoft,
    background = Milk,
    onBackground = BioCartSlate,
    surface = BioCartCard,
    onSurface = BioCartSlate,
    surfaceVariant = MilkLight,
    onSurfaceVariant = BioCartMuted,
    surfaceContainer = MilkLight,
    surfaceContainerHigh = Color(0xFFF6EFDD),
    outline = BioCartBorder,
    outlineVariant = Color(0xFFEFE5CF),
    error = Color(0xFFB42318)
)

private val AppTypography = Typography(
    titleLarge = TextStyle(fontSize = 21.sp, fontWeight = FontWeight.ExtraBold, color = Plum),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold),
    bodyMedium = TextStyle(fontSize = 14.sp),
    bodySmall = TextStyle(fontSize = 12.sp),
    labelSmall = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Medium)
)

@Composable
fun BioCartVendorTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LightColors,
        typography = AppTypography,
        content = content
    )
}
