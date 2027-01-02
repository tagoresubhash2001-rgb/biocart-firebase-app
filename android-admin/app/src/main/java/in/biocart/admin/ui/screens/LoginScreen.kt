package `in`.biocart.admin.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.admin.BuildConfig
import `in`.biocart.admin.R
import `in`.biocart.admin.ui.AdminUiState
import `in`.biocart.admin.ui.AdminViewModel
import `in`.biocart.admin.ui.components.AdminSectionCard
import `in`.biocart.admin.ui.theme.*

@Composable
fun LoginScreen(state: AdminUiState, vm: AdminViewModel) {
    val context = LocalContext.current
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize().background(Milk).systemBarsPadding().imePadding(), contentAlignment = Alignment.Center) {
        Column(
            modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Image(
                painter = painterResource(R.drawable.ic_launcher_icon), contentDescription = "BioCart",
                modifier = Modifier.size(76.dp).clip(RoundedCornerShape(20.dp))
            )
            Spacer(Modifier.height(14.dp))
            Text("BioCart Admin", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Plum)
            Text("For the BioCart owner, admins and staff", fontSize = 14.sp, color = TextMuted, textAlign = TextAlign.Center)
            Spacer(Modifier.height(22.dp))

            AdminSectionCard {
                if (state.needsRetry) {
                    Button(
                        onClick = vm::retrySession, modifier = Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Plum, contentColor = Milk)
                    ) { Text("Try again", fontWeight = FontWeight.Bold) }
                }
                OutlinedButton(
                    onClick = { vm.signInWithGoogle(context) },
                    enabled = !state.busy,
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, BorderColor),
                    colors = ButtonDefaults.outlinedButtonColors(containerColor = Color.White, contentColor = TextDark)
                ) {
                    Text("G", fontWeight = FontWeight.ExtraBold, color = Color(0xFF4285F4), fontSize = 19.sp)
                    Spacer(Modifier.width(10.dp))
                    Text("Continue with Google", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    HorizontalDivider(modifier = Modifier.weight(1f), color = BorderColor)
                    Text("  or use your email  ", fontSize = 12.5.sp, color = TextMuted)
                    HorizontalDivider(modifier = Modifier.weight(1f), color = BorderColor)
                }
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it.trim() },
                    label = { Text("Email") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next)
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Password") },
                    singleLine = true,
                    visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        IconButton(onClick = { showPassword = !showPassword }) {
                            Icon(
                                if (showPassword) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                contentDescription = if (showPassword) "Hide password" else "Show password"
                            )
                        }
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { vm.signIn(email, password) }),
                    modifier = Modifier.fillMaxWidth()
                )
                state.authError?.let { Text(it, color = Berry, fontSize = 13.5.sp) }
                state.authInfo?.let { Text(it, color = EmeraldDark, fontSize = 13.5.sp) }
                Button(
                    onClick = { vm.signIn(email, password) },
                    enabled = !state.busy,
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Plum, contentColor = Milk)
                ) {
                    if (state.busy) CircularProgressIndicator(modifier = Modifier.size(20.dp), color = Milk, strokeWidth = 2.dp)
                    else Text("Sign in", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }
                TextButton(onClick = { vm.sendPasswordReset(email) }, enabled = !state.busy, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text("Forgot password?", fontWeight = FontWeight.SemiBold)
                }
            }
            Spacer(Modifier.height(14.dp))
            Text("Sellers: please use the BioCart Vendor app.", fontSize = 12.5.sp, color = TextMuted)
            Text("Version ${BuildConfig.VERSION_NAME}", fontSize = 12.sp, color = TextMuted)
        }
    }
}
