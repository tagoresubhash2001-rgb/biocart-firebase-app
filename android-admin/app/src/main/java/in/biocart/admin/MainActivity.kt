package `in`.biocart.admin

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import `in`.biocart.admin.data.AdminNavSection
import `in`.biocart.admin.data.StaffAccess
import `in`.biocart.admin.ui.AdminViewModel
import `in`.biocart.admin.ui.components.ErrorRetryBanner
import `in`.biocart.admin.ui.screens.*
import `in`.biocart.admin.ui.theme.*
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val vm: AdminViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            BioCartAdminTheme {
                BioCartAdminRoot(vm)
            }
        }
    }
}

private fun sectionIcon(sec: AdminNavSection): ImageVector = when (sec) {
    AdminNavSection.DASHBOARD -> Icons.Default.Dashboard
    AdminNavSection.ORDERS -> Icons.Default.ShoppingBag
    AdminNavSection.VENDORS -> Icons.Default.Store
    AdminNavSection.APPROVALS -> Icons.Default.Inventory2
    AdminNavSection.SHIPMENTS -> Icons.Default.LocalShipping
    AdminNavSection.PAYOUTS -> Icons.Default.AccountBalanceWallet
    AdminNavSection.PAYMENT_SETTINGS -> Icons.Default.CreditCard
    AdminNavSection.STAFF -> Icons.Default.Badge
    AdminNavSection.SETTINGS -> Icons.Default.Settings
    AdminNavSection.AUDIT_LOGS -> Icons.Default.Shield
    AdminNavSection.ADMIN_APK -> Icons.Default.Smartphone
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BioCartAdminRoot(vm: AdminViewModel) {
    val state by vm.state.collectAsState()
    val snackbarHostState = remember { SnackbarHostState() }
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()

    LaunchedEffect(state.message) {
        state.message?.let {
            snackbarHostState.showSnackbar(it)
            vm.clearMessage()
        }
    }

    if (state.booting) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = Plum)
        }
        return
    }

    val user = state.user
    if (user == null) {
        LoginScreen(state = state, vm = vm)
        return
    }

    val allowedSections = remember(user) {
        AdminNavSection.entries.filter {
            StaffAccess.canOpenSection(it, user.role, user.staffRoleActive, user.permissions)
        }
    }
    val bottomSections = remember(allowedSections) {
        listOf(
            AdminNavSection.DASHBOARD,
            AdminNavSection.ORDERS,
            AdminNavSection.VENDORS,
            AdminNavSection.APPROVALS
        ).filter { it in allowedSections }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet(drawerContainerColor = CardWhite) {
                Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                Column(modifier = Modifier.padding(20.dp)) {
                    Text("BioCart Admin", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = Plum)
                    Text(user.staffRoleName, fontSize = 12.sp, color = EmeraldDark, fontWeight = FontWeight.SemiBold)
                }
                HorizontalDivider(color = BorderColor)
                allowedSections.forEach { sec ->
                    NavigationDrawerItem(
                        label = { Text(sec.label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) },
                        selected = state.section == sec,
                        onClick = {
                            vm.navigate(sec)
                            scope.launch { drawerState.close() }
                        },
                        icon = { Icon(sectionIcon(sec), contentDescription = null) },
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 2.dp)
                    )
                }
                HorizontalDivider(color = BorderColor, modifier = Modifier.padding(vertical = 8.dp))
                Box(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) { OpenWebsiteButton("Open full admin website", "admin") }
                NavigationDrawerItem(
                    label = { Text("Sign Out", fontSize = 13.sp, color = Berry, fontWeight = FontWeight.Bold) },
                    selected = false,
                    onClick = { vm.signOut() },
                    icon = { Icon(Icons.Default.Logout, contentDescription = null, tint = Berry) },
                    modifier = Modifier.padding(horizontal = 12.dp)
                )
                }
            }
        }
    ) {
        Scaffold(
            containerColor = Milk,
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Plum,
                        titleContentColor = Milk,
                        navigationIconContentColor = Milk,
                        actionIconContentColor = Milk
                    ),
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Default.Menu, contentDescription = "Menu")
                        }
                    },
                    title = { Text(state.section.label, fontWeight = FontWeight.Bold, fontSize = 17.sp) },
                    actions = {
                        IconButton(onClick = { vm.refreshCurrentSection() }) {
                            Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                        }
                    }
                )
            },
            bottomBar = {
                if (bottomSections.size >= 2) {
                    NavigationBar(containerColor = CardWhite) {
                        bottomSections.forEach { sec ->
                            NavigationBarItem(
                                selected = state.section == sec,
                                onClick = { vm.navigate(sec) },
                                icon = { Icon(sectionIcon(sec), contentDescription = sec.label) },
                                label = { Text(sec.label, fontSize = 10.5.sp, maxLines = 1) }
                            )
                        }
                    }
                }
            }
        ) { padding ->
            Column(modifier = Modifier.fillMaxSize().padding(padding)) {
                if (state.busy) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = Emerald)
                }
                if (state.dataError != null) {
                    Box(modifier = Modifier.padding(16.dp)) {
                        ErrorRetryBanner(message = state.dataError!!, onRetry = { vm.refreshCurrentSection() })
                    }
                }
                when (state.section) {
                    AdminNavSection.DASHBOARD -> DashboardContent(state, vm::navigate)
                    AdminNavSection.VENDORS -> VendorsContent(state, vm)
                    AdminNavSection.ORDERS -> OrdersContent(state)
                    AdminNavSection.APPROVALS -> ApprovalsContent(state)
                    AdminNavSection.SHIPMENTS -> ShipmentsContent(state)
                    AdminNavSection.PAYOUTS -> PayoutsContent(state)
                    AdminNavSection.PAYMENT_SETTINGS -> PaymentSettingsContent(state, vm)
                    AdminNavSection.STAFF -> StaffContent(state)
                    AdminNavSection.SETTINGS -> SettingsContent(state)
                    AdminNavSection.AUDIT_LOGS -> AuditLogsContent(state)
                    AdminNavSection.ADMIN_APK -> AdminApkInfoContent(state, vm::signOut)
                }
            }
        }
    }
}
