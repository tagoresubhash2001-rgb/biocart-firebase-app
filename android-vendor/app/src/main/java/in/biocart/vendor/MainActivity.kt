package `in`.biocart.vendor

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import `in`.biocart.vendor.data.AppUpdateEvaluator
import `in`.biocart.vendor.data.AppUpdateStage
import `in`.biocart.vendor.fcm.BioCartMessagingService
import `in`.biocart.vendor.ui.VendorViewModel
import `in`.biocart.vendor.ui.screens.*
import `in`.biocart.vendor.ui.theme.BioCartEmerald
import `in`.biocart.vendor.ui.theme.BioCartForest
import `in`.biocart.vendor.ui.theme.BioCartVendorTheme

class MainActivity : ComponentActivity() {
    private val viewModel: VendorViewModel by viewModels()
    private val pendingRoute = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleNotificationIntent(intent)
        setContent {
            BioCartVendorTheme {
                BioCartVendorAppRoot(
                    viewModel = viewModel,
                    pendingRoute = pendingRoute.value,
                    onConsumedPendingRoute = { pendingRoute.value = null }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationIntent(intent)
    }

    private fun handleNotificationIntent(intent: Intent?) {
        // Foreground taps carry our own extras; when the app was in the background or closed, Android shows
        // the FCM notification itself and the tap delivers the FCM data keys ("route", "orderId") instead.
        val allowed = setOf("order_details", "orders", "notifications", "catalog_history", "inventory", "wallet")
        val route = (intent?.getStringExtra(BioCartMessagingService.EXTRA_ROUTE)
            ?: intent?.getStringExtra("route"))?.takeIf { it in allowed }
        val orderId = (intent?.getStringExtra(BioCartMessagingService.EXTRA_ORDER_ID)
            ?: intent?.getStringExtra("orderId"))?.takeIf { it.matches(Regex("^[A-Za-z0-9_-]{1,80}$")) }
        if (!route.isNullOrBlank()) {
            pendingRoute.value = if (route == "order_details" && !orderId.isNullOrBlank()) {
                "order_details/$orderId"
            } else {
                route
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BioCartVendorAppRoot(
    viewModel: VendorViewModel,
    pendingRoute: String?,
    onConsumedPendingRoute: () -> Unit
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current
    val snackbarHostState = remember { SnackbarHostState() }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) viewModel.syncFcmToken()
    }

    LaunchedEffect(state.isAuthenticated) {
        if (state.isAuthenticated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    LaunchedEffect(state.statusMessage) {
        state.statusMessage?.let { msg ->
            snackbarHostState.showSnackbar(msg)
            viewModel.clearMessages()
        }
    }

    val upd = state.appUpdate
    val showUpdateDialog = AppUpdateEvaluator.isUpdateAvailable(upd.installedVersionCode, upd.latestRelease) &&
        (!upd.dismissedOptional || upd.isMandatory || upd.stage in listOf(
            AppUpdateStage.DOWNLOADING,
            AppUpdateStage.VERIFYING,
            AppUpdateStage.READY_TO_INSTALL,
            AppUpdateStage.PERMISSION_REQUIRED
        ))
    if (showUpdateDialog && upd.latestRelease != null) {
        val rel = upd.latestRelease
        AlertDialog(
            onDismissRequest = { if (!upd.isMandatory) viewModel.dismissOptionalUpdate() },
            title = {
                Text(
                    if (upd.isMandatory) "Mandatory Update Required" else "New App Update Available",
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Installed: v${upd.installedVersionName} · Latest: v${rel.versionName} (Build ${rel.versionCode})")
                    if (rel.releaseNotes.isNotBlank()) {
                        Text(rel.releaseNotes, style = MaterialTheme.typography.bodySmall)
                    }
                    when (upd.stage) {
                        AppUpdateStage.DOWNLOADING -> {
                            LinearProgressIndicator(
                                progress = { (upd.downloadPercent / 100f).coerceIn(0f, 1f) },
                                modifier = Modifier.fillMaxWidth()
                            )
                            Text("Downloading signed APK… ${upd.downloadPercent}%")
                        }
                        AppUpdateStage.VERIFYING -> {
                            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                            Text("Verifying package identity & signing certificate…")
                        }
                        AppUpdateStage.PERMISSION_REQUIRED -> {
                            Text(
                                "Allow 'Install unknown apps' for BioCart Vendor to complete installation, then tap Install APK.",
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        AppUpdateStage.FAILED -> {
                            Text(upd.errorMessage ?: "Update failed.", color = MaterialTheme.colorScheme.error)
                        }
                        else -> Unit
                    }
                }
            },
            confirmButton = {
                when (upd.stage) {
                    AppUpdateStage.DOWNLOADING -> Button(onClick = { viewModel.cancelAppUpdateDownload() }) { Text("Cancel") }
                    AppUpdateStage.VERIFYING -> Unit
                    AppUpdateStage.READY_TO_INSTALL, AppUpdateStage.PERMISSION_REQUIRED ->
                        Button(onClick = { viewModel.launchVerifiedInstaller(context) }) { Text("Install APK") }
                    AppUpdateStage.FAILED ->
                        Button(onClick = { viewModel.startAppUpdateDownload(context) }) { Text("Retry Update") }
                    else ->
                        Button(onClick = { viewModel.startAppUpdateDownload(context) }) { Text("Update Now") }
                }
            },
            dismissButton = if (!upd.isMandatory && upd.stage != AppUpdateStage.DOWNLOADING) {
                {
                    TextButton(onClick = { viewModel.dismissOptionalUpdate() }) { Text("Later") }
                }
            } else null
        )
    }

    if (state.isCheckingSession) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = BioCartEmerald)
        }
        return
    }

    if (!state.isAuthenticated && state.needsOnboarding) {
        Scaffold(snackbarHost = { SnackbarHost(snackbarHostState) }) { padding ->
            Box(modifier = Modifier.padding(padding)) {
                OnboardingScreen(
                    state = state,
                    email = com.google.firebase.auth.FirebaseAuth.getInstance().currentUser?.email.orEmpty(),
                    onSubmit = viewModel::registerStore,
                    onSignOut = viewModel::signOut
                )
            }
        }
        return
    }

    if (!state.isAuthenticated) {
        Scaffold(snackbarHost = { SnackbarHost(snackbarHostState) }) { padding ->
            Box(modifier = Modifier.padding(padding)) {
                LoginScreen(
                    state = state,
                    onSignIn = viewModel::signIn,
                    onResetPassword = viewModel::sendPasswordReset,
                    onResendVerification = viewModel::resendVerificationEmail,
                    onRefreshSession = viewModel::restoreSession,
                    onGoogleSignIn = viewModel::signInWithGoogle,
                    onGoogleError = viewModel::showAuthError,
                    onClearMessages = viewModel::clearMessages,
                    onCreateAccount = viewModel::createAccount
                )
            }
        }
        return
    }

    val navController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route.orEmpty()
    // Main screens: always go back to Home underneath, never restore an old stack. (Saving/restoring
    // state here made Home reopen Notifications after Home → Notifications → Home.)
    val goTo: (String) -> Unit = { route ->
        if (route != currentRoute) {
            navController.navigate(route) {
                popUpTo("dashboard") { inclusive = route == "dashboard" }
                launchSingleTop = true
            }
        }
    }

    LaunchedEffect(pendingRoute) {
        if (!pendingRoute.isNullOrBlank()) {
            navController.navigate(pendingRoute) { launchSingleTop = true }
            onConsumedPendingRoute()
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
          Column {
            TopAppBar(
                title = {
                    Column {
                        Text("BioCart Vendor", fontWeight = FontWeight.Bold)
                        state.vendor?.storeName?.takeIf { it.isNotBlank() }?.let {
                            Text(it, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = BioCartForest,
                    titleContentColor = `in`.biocart.vendor.ui.theme.Milk,
                    actionIconContentColor = `in`.biocart.vendor.ui.theme.Milk
                ),
                actions = {
                    IconButton(onClick = { goTo("notifications") }) {
                        BadgedBox(
                            badge = {
                                if (state.unreadNotificationsCount > 0) {
                                    Badge { Text(state.unreadNotificationsCount.toString()) }
                                }
                            }
                        ) {
                            Icon(Icons.Outlined.Notifications, contentDescription = "Notifications")
                        }
                    }
                    IconButton(onClick = { goTo("profile") }) {
                        Icon(Icons.Outlined.Person, contentDescription = "Profile & Settings")
                    }
                }
            )
            if (state.vendor?.status == "pending") {
                Surface(color = `in`.biocart.vendor.ui.theme.SaffronSoft) {
                    Text(
                        "Your store is waiting for BioCart approval. You can set up products and stock now; customers see them after approval.",
                        fontSize = 12.sp,
                        color = `in`.biocart.vendor.ui.theme.Plum,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp)
                    )
                }
            }
          }
        },
        bottomBar = {
            NavigationBar(containerColor = androidx.compose.ui.graphics.Color.White, tonalElevation = 0.dp) {
                val items = listOf(
                    Triple("dashboard", "Home", Icons.Outlined.Dashboard),
                    Triple("orders", "Orders", Icons.Outlined.ShoppingBag),
                    Triple("upload_catalog", "Catalog", Icons.Outlined.CloudUpload),
                    Triple("inventory", "Stock", Icons.Outlined.Inventory2),
                    Triple("wallet", "Wallet", Icons.Outlined.AccountBalanceWallet)
                )
                items.forEach { (route, label, icon) ->
                    NavigationBarItem(
                        selected = currentRoute == route || (route == "upload_catalog" && currentRoute == "catalog_history") || (route == "orders" && currentRoute.startsWith("order_details")),
                        onClick = { goTo(route) },
                        icon = { Icon(icon, contentDescription = label) },
                        label = { Text(label) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = `in`.biocart.vendor.ui.theme.Plum,
                            selectedTextColor = `in`.biocart.vendor.ui.theme.Plum,
                            indicatorColor = `in`.biocart.vendor.ui.theme.SaffronSoft
                        )
                    )
                }
            }
        }
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = "dashboard",
            modifier = Modifier.padding(padding),
            enterTransition = { fadeIn(tween(180, delayMillis = 60)) + slideInVertically(tween(220)) { it / 24 } },
            exitTransition = { fadeOut(tween(60)) },
            popEnterTransition = { fadeIn(tween(180, delayMillis = 60)) },
            popExitTransition = { fadeOut(tween(60)) }
        ) {
            composable("dashboard") {
                DashboardScreen(
                    state = state,
                    onNavigate = goTo,
                    onOpenOrder = { orderId -> navController.navigate("order_details/$orderId") },
                    onTriggerUpdate = { viewModel.startAppUpdateDownload(context) }
                )
            }
            composable("orders") {
                OrdersScreen(
                    state = state,
                    onOpenOrder = { orderId -> navController.navigate("order_details/$orderId") }
                )
            }
            composable("returns") {
                OrdersScreen(
                    state = state,
                    onOpenOrder = { orderId -> navController.navigate("order_details/$orderId") },
                    returnsOnly = true
                )
            }
            composable("store") {
                StoreComingSoonScreen()
            }
            composable("order_details/{orderId}") { entry ->
                val orderId = entry.arguments?.getString("orderId").orEmpty()
                val order = state.orders.firstOrNull { it.orderNumber == orderId }
                OrderDetailScreen(
                    order = order,
                    busy = state.actionBusy,
                    onBack = { navController.popBackStack() },
                    onTransition = { next, reason -> viewModel.transitionOrder(orderId, next, reason) },
                    onBookEkart = { w, l, wi, h -> viewModel.dispatchEkart(orderId, w, l, wi, h) },
                    onOpenShipping = { navController.navigate("shipping") { launchSingleTop = true } }
                )
            }
            composable("upload_catalog") {
                UploadCatalogScreen(
                    state = state,
                    onUpdateDraft = viewModel::updateDraft,
                    onAddProduct = viewModel::addDraftProduct,
                    onRemoveProduct = viewModel::removeDraftProduct,
                    onUploadMainImage = viewModel::uploadDraftMainImage,
                    onUploadAdditionalImage = viewModel::uploadDraftAdditionalImage,
                    onValidate = viewModel::validateCatalogDrafts,
                    onSaveOrSubmit = { submit ->
                        viewModel.submitOrSaveCatalog(submit) {
                            navController.navigate("catalog_history") { launchSingleTop = true }
                        }
                    },
                    onLoadPrivateImage = viewModel::loadPrivateImageBytes,
                    onOpenHistory = { navController.navigate("catalog_history") { launchSingleTop = true } }
                )
            }
            composable("catalog_history") {
                CatalogHistoryScreen(
                    state = state,
                    onLoadPrivateImage = viewModel::loadPrivateImageBytes,
                    onEditRevision = { sub ->
                        viewModel.loadSubmissionForRevision(sub)
                        navController.navigate("upload_catalog") { launchSingleTop = true }
                    }
                )
            }
            composable("inventory") {
                InventoryScreen(
                    state = state,
                    onUpdateStock = viewModel::updateProductStock,
                    onSetSoldOut = viewModel::setSoldOut,
                    onAddProduct = { goTo("upload_catalog") },
                    onLoadPrivateImage = viewModel::loadPrivateImageBytes
                )
            }
            composable("shipping") {
                ShippingScreen(
                    state = state,
                    onTrackShipment = viewModel::trackShipment,
                    onGetLabelUrl = viewModel::getLabelUrl,
                    onCheckPincode = viewModel::checkPincode
                )
            }
            composable("notifications") {
                NotificationsScreen(
                    state = state,
                    onMarkRead = viewModel::markNotificationRead,
                    onMarkAllRead = viewModel::markAllNotificationsRead,
                    onOpenRoute = { route ->
                        if (route.startsWith("order_details/")) navController.navigate(route) { launchSingleTop = true } else goTo(route)
                    }
                )
            }
            composable("wallet") {
                WalletScreen(state = state)
            }
            composable("profile") {
                ProfileSettingsScreen(
                    state = state,
                    onSavePreferences = viewModel::updateVendorSettings,
                    onSaveBank = viewModel::saveBankDetails,
                    onSaveBusiness = viewModel::saveBusinessDetails,
                    onChangePassword = viewModel::changePassword,
                    onSyncToken = viewModel::syncFcmToken,
                    onCheckUpdates = { viewModel.checkForAppUpdates(userInitiated = true) },
                    onDownloadUpdate = { viewModel.startAppUpdateDownload(context) },
                    onCancelUpdate = viewModel::cancelAppUpdateDownload,
                    onInstallDownloadedUpdate = { viewModel.launchVerifiedInstaller(context) },
                    onSignOut = viewModel::signOut
                )
            }
        }
    }
}
