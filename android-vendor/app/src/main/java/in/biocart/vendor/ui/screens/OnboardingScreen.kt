package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.data.OnboardingForm
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.components.HeroBanner
import `in`.biocart.vendor.ui.theme.BerrySoft
import `in`.biocart.vendor.ui.theme.BioCartMuted
import `in`.biocart.vendor.ui.theme.Plum

/**
 * "Register your store" — the seller's details, once (owner rules 20 Dec 2026): firm, owner, phone,
 * pickup address + PIN, GSTIN (or Udyam), payout bank account. No document uploads.
 */
@Composable
fun OnboardingScreen(
    state: VendorUiState,
    email: String,
    onSubmit: (OnboardingForm) -> Unit,
    onSignOut: () -> Unit
) {
    var firm by rememberSaveable { mutableStateOf("") }
    var owner by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var line1 by rememberSaveable { mutableStateOf("") }
    var city by rememberSaveable { mutableStateOf("") }
    var st by rememberSaveable { mutableStateOf("") }
    var pin by rememberSaveable { mutableStateOf("") }
    var gstin by rememberSaveable { mutableStateOf("") }
    var udyam by rememberSaveable { mutableStateOf("") }
    var holder by rememberSaveable { mutableStateOf("") }
    var bank by rememberSaveable { mutableStateOf("") }
    var account by rememberSaveable { mutableStateOf("") }
    var account2 by rememberSaveable { mutableStateOf("") }
    var ifsc by rememberSaveable { mutableStateOf("") }
    var current by rememberSaveable { mutableStateOf(true) }

    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        HeroBanner(
            title = "Register your store",
            subtitle = "Signed in as $email. Fill this in once. You can add products right after; customers see them once BioCart approves your store."
        )

        if (state.onboardingRejection.isNotBlank()) {
            Card(colors = CardDefaults.cardColors(containerColor = BerrySoft), shape = RoundedCornerShape(14.dp)) {
                Text(
                    "Your earlier application was not approved: ${state.onboardingRejection}\nCorrect the details and send again.",
                    color = Color(0xFF8A1538), fontSize = 13.sp, modifier = Modifier.padding(14.dp)
                )
            }
        }
        if (!state.authError.isNullOrBlank()) {
            Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFEF2F2)), shape = RoundedCornerShape(14.dp)) {
                Text(state.authError, color = Color(0xFF991B1B), fontSize = 13.sp, modifier = Modifier.padding(14.dp))
            }
        }

        FormSection("Business") {
            Field("Firm / business name", firm) { firm = it }
            Field("Owner name", owner) { owner = it }
            Field("Mobile number", phone, KeyboardType.Phone) { phone = it }
        }
        FormSection("Pickup address (where EKART collects parcels)") {
            Field("Address line", line1) { line1 = it }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { Field("City", city) { city = it } }
                Box(Modifier.weight(1f)) { Field("State", st) { st = it } }
            }
            Field("PIN code", pin, KeyboardType.Number) { pin = it.filter(Char::isDigit).take(6) }
        }
        FormSection("Tax registration") {
            Field("GSTIN (optional)", gstin, caps = true) { gstin = it.uppercase().take(15) }
            if (gstin.isBlank()) {
                Field("Udyam number (needed without GSTIN)", udyam, caps = true) { udyam = it.uppercase().take(25) }
                Text("Like UDYAM-TS-02-0012345", fontSize = 11.sp, color = BioCartMuted)
            }
        }
        FormSection("Payout bank account") {
            Field("Account holder name", holder) { holder = it }
            Field("Bank name", bank) { bank = it }
            Field("Account number", account, KeyboardType.Number) { account = it.filter(Char::isDigit).take(18) }
            Field("Re-enter account number", account2, KeyboardType.Number) { account2 = it.filter(Char::isDigit).take(18) }
            Field("IFSC code", ifsc, caps = true) { ifsc = it.uppercase().take(11) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                FilterChip(selected = current, onClick = { current = true }, label = { Text("Current") })
                Spacer(Modifier.width(8.dp))
                FilterChip(selected = !current, onClick = { current = false }, label = { Text("Savings") })
            }
            Text("BioCart checks the bank details before the first payout.", fontSize = 11.sp, color = BioCartMuted)
        }

        Button(
            onClick = {
                onSubmit(
                    OnboardingForm(
                        firmName = firm, ownerName = owner, phone = phone, addressLine1 = line1, city = city, state = st,
                        pinCode = pin, gstin = gstin, udyam = udyam, beneficiaryName = holder, bankName = bank,
                        accountNumber = account, confirmAccountNumber = account2, ifscCode = ifsc,
                        accountType = if (current) "current" else "savings"
                    )
                )
            },
            enabled = !state.onboardingBusy,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(14.dp)
        ) {
            if (state.onboardingBusy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = Color.White)
            else Text("Register store", fontWeight = FontWeight.Bold)
        }
        TextButton(onClick = onSignOut, modifier = Modifier.align(Alignment.CenterHorizontally)) {
            Text("Use a different account")
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun FormSection(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(18.dp)
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, fontWeight = FontWeight.Bold, color = Plum)
            content()
        }
    }
}

@Composable
private fun Field(
    label: String,
    value: String,
    keyboard: KeyboardType = KeyboardType.Text,
    caps: Boolean = false,
    onChange: (String) -> Unit
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            keyboardType = keyboard,
            capitalization = if (caps) KeyboardCapitalization.Characters else KeyboardCapitalization.Words
        ),
        modifier = Modifier.fillMaxWidth()
    )
}
