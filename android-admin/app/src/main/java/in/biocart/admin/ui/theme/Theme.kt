package `in`.biocart.admin.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// Matches BioCart website & Vendor App palette: Plum #310A31 + Milk #F4ECD6 + Emerald accents.
val Plum = Color(0xFF310A31)
val PlumDeep = Color(0xFF1F051F)
val PlumMid = Color(0xFF5A1F5A)
val PlumSoft = Color(0xFFEBDDEB)
val Milk = Color(0xFFF4ECD6)
val MilkLight = Color(0xFFFBF7EC)
val Emerald = Color(0xFF059669)
val EmeraldDark = Color(0xFF047857)
val EmeraldSoft = Color(0xFFDDF3E4)
val Saffron = Color(0xFFE9A23B)
val SaffronSoft = Color(0xFFFCEFD6)
val Berry = Color(0xFFC2416B)
val BerrySoft = Color(0xFFFBE1E9)
val Sky = Color(0xFF2B6CB0)
val SkySoft = Color(0xFFDCEBFA)
val CardWhite = Color(0xFFFFFFFF)
val TextDark = Color(0xFF1E293B)
val TextMuted = Color(0xFF64748B)
val BorderColor = Color(0xFFE6DAC0)

val AdminHeaderGradient = Brush.linearGradient(listOf(PlumDeep, Plum, PlumMid))

private val LightColors = lightColorScheme(
    primary = Plum,
    onPrimary = Milk,
    primaryContainer = PlumSoft,
    onPrimaryContainer = Plum,
    secondary = Emerald,
    onSecondary = Color.White,
    secondaryContainer = EmeraldSoft,
    onSecondaryContainer = EmeraldDark,
    tertiary = Saffron,
    onTertiary = PlumDeep,
    tertiaryContainer = SaffronSoft,
    background = Milk,
    onBackground = TextDark,
    surface = CardWhite,
    onSurface = TextDark,
    surfaceVariant = MilkLight,
    onSurfaceVariant = TextMuted,
    outline = BorderColor,
    error = Color(0xFFB42318),
    errorContainer = BerrySoft,
    onErrorContainer = Berry
)

private val AppTypography = Typography(
    titleLarge = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = Plum),
    titleMedium = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold, color = TextDark),
    bodyMedium = TextStyle(fontSize = 13.sp, color = TextDark),
    bodySmall = TextStyle(fontSize = 11.5.sp, color = TextMuted),
    labelSmall = TextStyle(fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold)
)

@Composable
fun BioCartAdminTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LightColors,
        typography = AppTypography,
        content = content
    )
}
