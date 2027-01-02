package `in`.biocart.vendor.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Eco
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import `in`.biocart.vendor.data.GoogleSignInHelper
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.vendor.ui.VendorUiState
import `in`.biocart.vendor.ui.theme.BioCartEmerald
import `in`.biocart.vendor.ui.theme.BioCartForest
import `in`.biocart.vendor.ui.theme.BioCartLeaf

@Composable
fun LoginScreen(
    state: VendorUiState,
    onSignIn: (String, String) -> Unit,
    onResetPassword: (String) -> Unit,
    onResendVerification: () -> Unit,
    onRefreshSession: () -> Unit,
    onGoogleSignIn: (String) -> Unit = {},
    onGoogleError: (String) -> Unit = {},
    onClearMessages: () -> Unit = {},
    onCreateAccount: (String, String) -> Unit = { _, _ -> },
    onSendOtp: (String) -> Unit = {},
    onVerifyOtp: (String) -> Unit = {},
    onChangeOtpNumber: () -> Unit = {}
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf("") }
    var byMobile by remember { mutableStateOf(false) }
    var forgot by remember { mutableStateOf(false) }

    if (forgot) {
        AlertDialog(
            onDismissRequest = { forgot = false },
            title = { Text("Forgot password") },
            text = { Text("Sign in with an OTP on your store's mobile number, then set a new password in Settings. Or get a reset link by email" + if (email.isBlank()) " (type your email on the sign-in screen first)." else " at ${email.trim()}.") },
            confirmButton = { TextButton(onClick = { forgot = false; byMobile = true; creating = false; onClearMessages() }) { Text("Use mobile OTP") } },
            dismissButton = { TextButton(enabled = email.isNotBlank(), onClick = { forgot = false; onResetPassword(email) }) { Text("Email me a link") } }
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(`in`.biocart.vendor.ui.theme.SunriseGradient)
                .padding(horizontal = 24.dp, vertical = 40.dp)
        ) {
            Column {
                Surface(color = Color.White.copy(alpha = 0.16f), shape = RoundedCornerShape(12.dp)) {
                    Icon(
                        imageVector = Icons.Filled.Eco,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.padding(10.dp).size(28.dp)
                    )
                }
                Spacer(Modifier.height(16.dp))
                Text(
                    text = "BioCart Vendor",
                    color = Color.White,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.ExtraBold
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Sell your organic products on BioCart. Sign in, or create a seller account in a minute — no documents needed.",
                    color = `in`.biocart.vendor.ui.theme.Milk,
                    fontSize = 14.sp
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (!state.authError.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFFFEF2F2)),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Text(
                        text = state.authError,
                        color = Color(0xFF991B1B),
                        fontSize = 13.sp,
                        modifier = Modifier.padding(14.dp)
                    )
                }
            }

            if (!state.statusMessage.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFFECFDF5)),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Text(
                        text = state.statusMessage,
                        color = Color(0xFF065F46),
                        fontSize = 13.sp,
                        modifier = Modifier.padding(14.dp)
                    )
                }
            }

            if (state.needsEmailVerification) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = onResendVerification, modifier = Modifier.weight(1f)) {
                        Text("Resend Link")
                    }
                    Button(onClick = onRefreshSession, modifier = Modifier.weight(1f)) {
                        Text("I Verified")
                    }
                }
            }

            OutlinedButton(
                onClick = {
                    onClearMessages()
                    scope.launch {
                        val result = GoogleSignInHelper.requestIdToken(context)
                        result.onSuccess { token -> if (token != null) onGoogleSignIn(token) }
                            .onFailure { err -> onGoogleError(err.message ?: "Google sign-in could not start.") }
                    }
                },
                enabled = !state.authBusy,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text("G", fontWeight = FontWeight.ExtraBold, color = Color(0xFF4285F4), fontSize = 18.sp)
                Spacer(Modifier.width(10.dp))
                Text("Continue with Google", fontWeight = FontWeight.Bold)
            }

            OutlinedButton(
                onClick = { byMobile = !byMobile; onChangeOtpNumber() },
                enabled = !state.authBusy,
                modifier = Modifier.fillMaxWidth().height(50.dp),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(if (byMobile) Icons.Filled.Email else Icons.Filled.PhoneAndroid, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(10.dp))
                Text(if (byMobile) "Use email and password" else "Sign in with mobile OTP", fontWeight = FontWeight.Bold)
            }

            if (byMobile) {
                MobileOtpForm(state, onSendOtp, onVerifyOtp, onChangeOtpNumber)
                return@Column
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                HorizontalDivider(modifier = Modifier.weight(1f))
                Text(if (creating) "  or create an account with email  " else "  or sign in with email  ", fontSize = 12.sp, color = Color(0xFF64748B))
                HorizontalDivider(modifier = Modifier.weight(1f))
            }

            OutlinedTextField(
                value = email,
                onValueChange = { email = it; if (state.authError != null) onClearMessages() },
                label = { Text("Email") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = password,
                onValueChange = { password = it; if (state.authError != null) onClearMessages() },
                label = { Text("Password") },
                singleLine = true,
                visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { showPassword = !showPassword }) {
                        Icon(
                            imageVector = if (showPassword) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                            contentDescription = "Toggle password"
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth()
            )

            if (creating) {
                OutlinedTextField(
                    value = confirm,
                    onValueChange = { confirm = it },
                    label = { Text("Confirm password") },
                    singleLine = true,
                    visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                    isError = confirm.isNotEmpty() && confirm != password,
                    supportingText = { Text("At least 8 characters.") },
                    modifier = Modifier.fillMaxWidth()
                )
            }

            Button(
                onClick = {
                    if (!creating) onSignIn(email, password)
                    else if (password.length < 8) onGoogleError("Choose a password with at least 8 characters.")
                    else if (password != confirm) onGoogleError("The two passwords do not match.")
                    else onCreateAccount(email, password)
                },
                enabled = !state.authBusy && email.isNotBlank() && password.isNotBlank(),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp),
                shape = RoundedCornerShape(12.dp)
            ) {
                if (state.authBusy) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = Color.White)
                } else {
                    Text(if (creating) "Create seller account" else "Sign in", fontWeight = FontWeight.Bold)
                }
            }

            TextButton(
                onClick = { onClearMessages(); forgot = true },
                enabled = !state.authBusy,
                modifier = Modifier.align(Alignment.End)
            ) {
                Text("Forgot Password?")
            }

            TextButton(
                onClick = { creating = !creating; onClearMessages() },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    if (creating) "Already a seller? Sign in" else "New seller? Create an account",
                    fontWeight = FontWeight.Bold
                )
            }

            Text(
                text = "Use the same Google account or email + password as on biocart.in. After signing up you fill in your store details once; you can add products straight away, and customers see them after BioCart approves your store.",
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF64748B)
            )
        }
    }
}

@Composable
private fun MobileOtpForm(
    state: VendorUiState,
    onSendOtp: (String) -> Unit,
    onVerifyOtp: (String) -> Unit,
    onChangeOtpNumber: () -> Unit
) {
    var mobile by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var wait by remember { mutableIntStateOf(0) }
    LaunchedEffect(state.otpSent) { if (state.otpSent) { code = ""; wait = 45 } }
    LaunchedEffect(wait) { if (wait > 0) { delay(1000); wait-- } }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        OutlinedTextField(
            value = mobile,
            onValueChange = { mobile = it.filter(Char::isDigit).takeLast(10) },
            label = { Text("Mobile number") },
            prefix = { Text("+91 ") },
            singleLine = true,
            enabled = !state.otpSent && !state.authBusy,
            supportingText = { Text("The number you gave for your store.") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
            modifier = Modifier.fillMaxWidth()
        )
        if (state.otpSent) {
            OutlinedTextField(
                value = code,
                onValueChange = { code = it.filter(Char::isDigit).take(6) },
                label = { Text("6-digit OTP") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                modifier = Modifier.fillMaxWidth()
            )
        }
        Button(
            onClick = { if (state.otpSent) onVerifyOtp(code) else onSendOtp(mobile) },
            enabled = !state.authBusy && if (state.otpSent) code.length == 6 else mobile.length == 10,
            modifier = Modifier.fillMaxWidth().height(50.dp),
            shape = RoundedCornerShape(12.dp)
        ) {
            if (state.authBusy) CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = Color.White)
            else Text(if (state.otpSent) "Sign in" else "Send OTP", fontWeight = FontWeight.Bold)
        }
        if (state.otpSent) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(onClick = onChangeOtpNumber, enabled = !state.authBusy) { Text("Change number") }
                TextButton(onClick = { wait = 45; onSendOtp(mobile) }, enabled = wait == 0 && !state.authBusy) {
                    Text(if (wait > 0) "Send again in ${wait}s" else "Send again")
                }
            }
        }
        Text(
            "Google may open a short check page in your browser before it sends the SMS. Come back to this app after it.",
            style = MaterialTheme.typography.bodySmall,
            color = Color(0xFF64748B)
        )
    }
}
