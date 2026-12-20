package `in`.biocart.vendor.ui

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.firestore.ListenerRegistration
import `in`.biocart.vendor.BuildConfig
import `in`.biocart.vendor.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

data class VendorUiState(
    val isCheckingSession: Boolean = true,
    val isAuthenticated: Boolean = false,
    val needsEmailVerification: Boolean = false,
    val needsOnboarding: Boolean = false,
    val onboardingRejection: String = "",
    val onboardingBusy: Boolean = false,
    val signsInWithPassword: Boolean = false,
    val authBusy: Boolean = false,
    val authError: String? = null,
    val statusMessage: String? = null,
    val vendor: VendorProfile? = null,
    val orders: List<VendorOrder> = emptyList(),
    val shipments: List<ShipmentRecord> = emptyList(),
    val products: List<ProductRecord> = emptyList(),
    val inventoryMap: Map<String, Pair<Int, Int>> = emptyMap(),
    val submissions: List<CatalogSubmission> = emptyList(),
    val notifications: List<VendorNotification> = emptyList(),
    val wallet: WalletSummary = WalletSummary(),
    val settlements: List<SettlementRecord> = emptyList(),
    val ledger: List<LedgerEntry> = emptyList(),
    val categories: List<CategoryOption> = DefaultCategories.items,
    val batchId: String = newId(),
    val catalogDrafts: List<CatalogDraftItem> = listOf(CatalogDraftItem(id = newId())),
    val catalogErrors: Map<String, List<String>> = emptyMap(),
    val catalogBusy: Boolean = false,
    val fcmTokenStatus: String = "Syncing notification token…",
    val actionBusy: Boolean = false,
    val appUpdate: AppUpdateState = AppUpdateState(
        installedVersionName = BuildConfig.VERSION_NAME,
        installedVersionCode = BuildConfig.VERSION_CODE.toLong()
    )
) {
    val unreadNotificationsCount: Int get() = notifications.count { !it.read }
    val mergedProducts: List<ProductRecord>
        get() = products.map { p ->
            val inv = inventoryMap[p.id]
            if (inv != null) p.copy(availableQuantity = inv.first, reservedQuantity = inv.second) else p
        }
}

private fun newId() = UUID.randomUUID().toString().replace("-", "")

class VendorViewModel(application: Application) : AndroidViewModel(application) {
    private val repo = VendorRepository()
    private val prefs = application.getSharedPreferences("biocart_vendor_drafts", Context.MODE_PRIVATE)
    private val listeners = mutableListOf<ListenerRegistration>()
    private var updateDownloadJob: Job? = null

    private val _state = MutableStateFlow(VendorUiState())
    val state: StateFlow<VendorUiState> = _state.asStateFlow()

    private val authStateListener = com.google.firebase.auth.FirebaseAuth.AuthStateListener { firebaseAuth ->
        if (firebaseAuth.currentUser == null && _state.value.isAuthenticated) {
            stopListeners()
            _state.value = VendorUiState(
                isCheckingSession = false,
                isAuthenticated = false,
                statusMessage = "Session signed out or expired. Please sign in again."
            )
        }
    }

    init {
        repo.addAuthStateListener(authStateListener)
        restoreSession()
        checkForAppUpdates(userInitiated = false)
    }

    fun clearMessages() {
        _state.update { it.copy(authError = null, statusMessage = null) }
    }

    fun restoreSession() {
        viewModelScope.launch {
            _state.update { it.copy(isCheckingSession = true, authError = null) }
            val user = repo.currentUser()
            if (user == null) {
                _state.update { it.copy(isCheckingSession = false, isAuthenticated = false, vendor = null) }
                return@launch
            }
            val res = repo.resolveVendorIdentity()
            res.onSuccess { profile ->
                loadLocalDrafts(user.uid)
                startRealtimeSync(profile, user.uid)
                syncFcmToken()
                _state.update {
                    it.copy(
                        isCheckingSession = false,
                        isAuthenticated = true,
                        needsEmailVerification = false,
                        needsOnboarding = false,
                        signsInWithPassword = repo.signsInWithPassword(),
                        vendor = profile
                    )
                }
            }.onFailure { err ->
                if (err is NeedsOnboardingException) {
                    _state.update {
                        it.copy(
                            isCheckingSession = false,
                            isAuthenticated = false,
                            needsEmailVerification = false,
                            needsOnboarding = true,
                            onboardingRejection = err.rejectionReason
                        )
                    }
                    return@onFailure
                }
                val current = repo.currentUser()
                val needsVerify = current != null && !current.isEmailVerified
                if (current != null && !needsVerify) {
                    repo.signOut()
                }
                _state.update {
                    it.copy(
                        isCheckingSession = false,
                        isAuthenticated = false,
                        needsEmailVerification = needsVerify,
                        authError = friendlyAuthError(err)
                    )
                }
            }
        }
    }

    fun signIn(email: String, password: String) {
        viewModelScope.launch {
            _state.update { it.copy(authBusy = true, authError = null) }
            runCatching { repo.signIn(email, password) }
                .onSuccess {
                    _state.update { it.copy(authBusy = false) }
                    restoreSession()
                }
                .onFailure { err ->
                    _state.update { it.copy(authBusy = false, authError = friendlyAuthError(err)) }
                }
        }
    }

    fun signInWithGoogle(idToken: String) {
        viewModelScope.launch {
            _state.update { it.copy(authBusy = true, authError = null, statusMessage = null) }
            runCatching { repo.signInWithGoogle(idToken) }
                .onSuccess {
                    _state.update { it.copy(authBusy = false) }
                    restoreSession()
                }
                .onFailure { err ->
                    _state.update { it.copy(authBusy = false, authError = friendlyAuthError(err)) }
                }
        }
    }

    fun createAccount(email: String, password: String) {
        viewModelScope.launch {
            _state.update { it.copy(authBusy = true, authError = null, statusMessage = null) }
            runCatching { repo.createAccount(email, password) }
                .onSuccess {
                    _state.update {
                        it.copy(
                            authBusy = false,
                            needsEmailVerification = true,
                            statusMessage = "Account created. We sent a verification link to ${email.trim()} — tap it, then tap I have verified."
                        )
                    }
                }
                .onFailure { err -> _state.update { it.copy(authBusy = false, authError = friendlyAuthError(err)) } }
        }
    }

    fun registerStore(form: OnboardingForm) {
        val problems = form.problems()
        if (problems.isNotEmpty()) {
            _state.update { it.copy(authError = problems.first()) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(onboardingBusy = true, authError = null) }
            runCatching { repo.registerVendorStore(form) }
                .onSuccess {
                    _state.update { it.copy(onboardingBusy = false, needsOnboarding = false, statusMessage = "Store registered. You can add products now — BioCart will approve your store soon.") }
                    restoreSession()
                }
                .onFailure { err -> _state.update { it.copy(onboardingBusy = false, authError = friendlyAuthError(err)) } }
        }
    }

    fun showAuthError(message: String) {
        _state.update { it.copy(authError = message, statusMessage = null) }
    }

    fun sendPasswordReset(email: String) {
        viewModelScope.launch {
            _state.update { it.copy(authBusy = true, authError = null, statusMessage = null) }
            runCatching { repo.sendPasswordReset(email) }
                .onSuccess {
                    _state.update {
                        it.copy(
                            authBusy = false,
                            statusMessage = "If ${email.trim()} has a BioCart password, a reset link is on its way from noreply@bio-cart.firebaseapp.com — check Spam too. " +
                                "If you joined with Google, there is no password: tap Continue with Google."
                        )
                    }
                }
                .onFailure { err ->
                    _state.update { it.copy(authBusy = false, authError = friendlyAuthError(err)) }
                }
        }
    }

    fun resendVerificationEmail() {
        viewModelScope.launch {
            runCatching { repo.sendEmailVerification() }
                .onSuccess { _state.update { it.copy(statusMessage = "Verification link sent. Check your inbox and tap Verify.") } }
                .onFailure { err -> _state.update { it.copy(authError = friendlyAuthError(err)) } }
        }
    }

    fun syncFcmToken() {
        viewModelScope.launch {
            repo.syncFcmToken()
                .onSuccess { token ->
                    _state.update { it.copy(fcmTokenStatus = "Connected (${token.take(10)}…)") }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(fcmTokenStatus = "Pending Firebase Android app config (${err.message?.take(48) ?: "unavailable"})")
                    }
                }
        }
    }

    fun signOut() {
        viewModelScope.launch {
            stopListeners()
            repo.signOutAndCleanupToken()
            _state.value = VendorUiState(isCheckingSession = false, isAuthenticated = false)
        }
    }

    private fun startRealtimeSync(profile: VendorProfile, uid: String) {
        stopListeners()
        listeners += repo.observeOrders(
            vendorId = profile.id,
            onUpdate = { list -> _state.update { it.copy(orders = list) } },
            onError = { msg -> _state.update { it.copy(statusMessage = msg) } }
        )
        listeners += repo.observeShipments(profile.id) { list -> _state.update { it.copy(shipments = list) } }
        listeners += repo.observeProducts(profile.id) { list -> _state.update { it.copy(products = list) } }
        listeners += repo.observeInventory(profile.id) { map -> _state.update { it.copy(inventoryMap = map) } }
        listeners += repo.observeCatalogSubmissions(profile.id, uid) { list -> _state.update { it.copy(submissions = list) } }
        listeners += repo.observeNotifications(uid) { list -> _state.update { it.copy(notifications = list) } }
        listeners += repo.observeWallet(profile.id) { w -> _state.update { it.copy(wallet = w) } }
        listeners += repo.observeSettlements(profile.id) { s -> _state.update { it.copy(settlements = s) } }
        listeners += repo.observeLedger(profile.id) { l -> _state.update { it.copy(ledger = l) } }
        listeners += repo.observeCategories { c -> _state.update { it.copy(categories = c) } }
    }

    private fun stopListeners() {
        listeners.forEach { it.remove() }
        listeners.clear()
    }

    override fun onCleared() {
        super.onCleared()
        repo.removeAuthStateListener(authStateListener)
        stopListeners()
    }

    // ---------------- Orders & Shipping ----------------
    fun transitionOrder(orderNumber: String, nextStatus: String, rejectionReason: String? = null) {
        val vendorId = _state.value.vendor?.id ?: return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.updateOrderStatus(orderNumber, vendorId, nextStatus, rejectionReason) }
                .onSuccess {
                    _state.update {
                        it.copy(actionBusy = false, statusMessage = "Order $orderNumber updated to ${nextStatus.uppercase()}.")
                    }
                }
                .onFailure { err ->
                    _state.update { it.copy(actionBusy = false, statusMessage = err.message ?: "Order update failed") }
                }
        }
    }

    fun dispatchEkart(orderNumber: String, weightGrams: Int, lengthCm: Int, widthCm: Int, heightCm: Int) {
        val vendorId = _state.value.vendor?.id ?: return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.createEkartShipment(orderNumber, vendorId, weightGrams, lengthCm, widthCm, heightCm) }
                .onSuccess { waybill ->
                    _state.update {
                        it.copy(actionBusy = false, statusMessage = "EKART shipment booked! Waybill: $waybill")
                    }
                }
                .onFailure { err ->
                    _state.update { it.copy(actionBusy = false, statusMessage = err.message ?: "EKART booking failed") }
                }
        }
    }

    suspend fun trackShipment(waybill: String): Result<LiveTrackingResult> = runCatching {
        repo.trackEkartShipment(waybill)
    }

    suspend fun getLabelUrl(waybill: String): Result<String> = runCatching {
        repo.getEkartLabelUrl(waybill)
    }

    suspend fun checkPincode(pincode: String): Result<Pair<Boolean, String>> = runCatching {
        repo.checkPincode(pincode)
    }

    // ---------------- Inventory ----------------
    fun updateProductStock(productId: String, stockOnHand: Int) {
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.setProductStock(productId, stockOnHand) }
                .onSuccess {
                    _state.update { it.copy(actionBusy = false, statusMessage = "Stock updated to $stockOnHand units.") }
                }
                .onFailure { err ->
                    _state.update { it.copy(actionBusy = false, statusMessage = err.message ?: "Stock update failed") }
                }
        }
    }

    fun setSoldOut(productId: String, soldOut: Boolean) {
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.setProductSoldOut(productId, soldOut) }
                .onSuccess {
                    _state.update {
                        it.copy(
                            actionBusy = false,
                            statusMessage = if (soldOut) "Marked Sold out. Customers see Sold out; your stock count is kept." else "Back on sale."
                        )
                    }
                }
                .onFailure { err -> _state.update { it.copy(actionBusy = false, statusMessage = err.message ?: "Could not change Sold out") } }
        }
    }

    // ---------------- Notifications ----------------
    fun markNotificationRead(id: String) {
        viewModelScope.launch {
            runCatching { repo.markNotificationRead(id) }
        }
    }

    fun markAllNotificationsRead() {
        val ids = _state.value.notifications.filter { !it.read }.map { it.id }
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatching { repo.markAllNotificationsRead(ids) }
                .onSuccess { _state.update { it.copy(statusMessage = "All notifications marked as read.") } }
                .onFailure { err -> _state.update { it.copy(statusMessage = err.message ?: "Could not mark all as read") } }
        }
    }

    // ---------------- Bank, business details, password ----------------
    fun saveBankDetails(holder: String, bank: String, account: String, confirm: String, ifsc: String, type: String) {
        val vendor = _state.value.vendor ?: return
        val err = when {
            holder.isBlank() || bank.isBlank() -> "Enter the account holder name and bank name."
            !Regex("^\\d{9,18}$").matches(account.trim()) -> "Account number must be 9 to 18 digits."
            account.trim() != confirm.trim() -> "The two account numbers do not match."
            !Regex("^[A-Z]{4}0[A-Z0-9]{6}$").matches(ifsc.trim().uppercase()) -> "IFSC must be 11 characters, like SBIN0001234."
            else -> null
        }
        if (err != null) { _state.update { it.copy(statusMessage = err) }; return }
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.submitBankDetails(vendor.id, holder, bank, account, ifsc, type) }
                .onSuccess { masked ->
                    _state.update {
                        it.copy(
                            actionBusy = false,
                            vendor = it.vendor?.copy(bankMasked = masked, bankStatus = "pending"),
                            statusMessage = "Bank details saved. BioCart checks them before the next payout."
                        )
                    }
                }
                .onFailure { e -> _state.update { it.copy(actionBusy = false, statusMessage = e.message ?: "Could not save bank details") } }
        }
    }

    fun saveBusinessDetails(line1: String, city: String, state: String, pin: String, gstin: String, udyam: String) {
        val vendor = _state.value.vendor ?: return
        val g = gstin.trim().uppercase()
        val err = when {
            line1.trim().length < 5 || city.isBlank() || state.isBlank() -> "Enter the full pickup address: address line, city and state."
            !Regex("^[1-9]\\d{5}$").matches(pin.trim()) -> "Enter a valid 6-digit PIN code."
            g.isNotEmpty() && !Regex("^\\d{2}[A-Z]{5}\\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$").matches(g) -> "GSTIN looks wrong (15 characters, like 36ABCDE1234F1Z5)."
            g.isEmpty() && !Regex("^UDYAM-[A-Z]{2}-\\d{2}-\\d{7}$").matches(udyam.trim().uppercase()) -> "Without a GSTIN, enter your Udyam number, like UDYAM-TS-02-0012345."
            else -> null
        }
        if (err != null) { _state.update { it.copy(statusMessage = err) }; return }
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.updateBusinessDetails(vendor.id, line1, city, state, pin, g, udyam) }
                .onSuccess {
                    _state.update {
                        it.copy(
                            actionBusy = false,
                            vendor = it.vendor?.copy(
                                pickupAddressLine1 = line1.trim(), pickupCity = city.trim(), pickupState = state.trim(),
                                pickupPincode = pin.trim(), gstin = g, udyam = udyam.trim().uppercase()
                            ),
                            statusMessage = "Pickup address and GST details saved."
                        )
                    }
                }
                .onFailure { e -> _state.update { it.copy(actionBusy = false, statusMessage = e.message ?: "Could not save details") } }
        }
    }

    fun changePassword(current: String, newPassword: String, confirm: String) {
        val err = when {
            current.isBlank() -> "Enter your current password."
            newPassword.length < 8 -> "The new password needs at least 8 characters."
            newPassword != confirm -> "The two new passwords do not match."
            else -> null
        }
        if (err != null) { _state.update { it.copy(statusMessage = err) }; return }
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching { repo.changePassword(current, newPassword) }
                .onSuccess { _state.update { it.copy(actionBusy = false, statusMessage = "Password changed.") } }
                .onFailure { e -> _state.update { it.copy(actionBusy = false, statusMessage = friendlyAuthError(e)) } }
        }
    }

    // ---------------- Profile & Settings ----------------
    fun updateVendorSettings(
        phone: String,
        description: String,
        notifyOrders: Boolean,
        notifyLowStock: Boolean,
        notifySettlements: Boolean
    ) {
        val vendor = _state.value.vendor ?: return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true) }
            runCatching {
                repo.updateProfilePreferences(vendor.id, phone, description, notifyOrders, notifyLowStock, notifySettlements)
            }.onSuccess {
                _state.update {
                    it.copy(
                        actionBusy = false,
                        vendor = vendor.copy(
                            phone = phone.trim(),
                            description = description.trim(),
                            notifyOrders = notifyOrders,
                            notifyLowStock = notifyLowStock,
                            notifySettlements = notifySettlements
                        ),
                        statusMessage = "Profile and notification settings saved."
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(actionBusy = false, statusMessage = err.message ?: "Save failed") }
            }
        }
    }

    // ---------------- Catalog Upload & Drafts ----------------
    fun updateDraft(itemId: String, transform: (CatalogDraftItem) -> CatalogDraftItem) {
        _state.update { st ->
            val updated = st.catalogDrafts.map { if (it.id == itemId) transform(it) else it }
            saveLocalDrafts(repo.currentUser()?.uid, st.batchId, updated)
            st.copy(catalogDrafts = updated)
        }
    }

    fun addDraftProduct() {
        _state.update { st ->
            if (st.catalogDrafts.size >= 200) return@update st
            val updated = st.catalogDrafts + CatalogDraftItem(id = newId())
            saveLocalDrafts(repo.currentUser()?.uid, st.batchId, updated)
            st.copy(catalogDrafts = updated)
        }
    }

    fun removeDraftProduct(itemId: String) {
        _state.update { st ->
            if (st.catalogDrafts.size <= 1) return@update st
            val updated = st.catalogDrafts.filterNot { it.id == itemId }
            saveLocalDrafts(repo.currentUser()?.uid, st.batchId, updated)
            st.copy(catalogDrafts = updated)
        }
    }

    fun uploadDraftMainImage(uri: Uri, itemId: String) {
        val vendorId = _state.value.vendor?.id ?: return
        val batchId = _state.value.batchId
        viewModelScope.launch {
            updateDraft(itemId) { it.copy(isUploadingImage = true) }
            runCatching {
                repo.uploadCatalogImage(getApplication(), uri, vendorId, batchId, itemId)
            }.onSuccess { path ->
                updateDraft(itemId) { it.copy(imagePath = path, isUploadingImage = false) }
                _state.update { it.copy(statusMessage = "Product image uploaded securely.") }
            }.onFailure { err ->
                updateDraft(itemId) { it.copy(isUploadingImage = false) }
                _state.update { it.copy(statusMessage = err.message ?: "Image upload failed.") }
            }
        }
    }

    fun uploadDraftAdditionalImage(uri: Uri, itemId: String) {
        val vendorId = _state.value.vendor?.id ?: return
        val batchId = _state.value.batchId
        val item = _state.value.catalogDrafts.firstOrNull { it.id == itemId } ?: return
        if (item.additionalImagePaths.size >= 6) {
            _state.update { it.copy(statusMessage = "Maximum 6 additional images per product.") }
            return
        }
        viewModelScope.launch {
            updateDraft(itemId) { it.copy(isUploadingImage = true) }
            runCatching {
                repo.uploadCatalogImage(getApplication(), uri, vendorId, batchId, itemId)
            }.onSuccess { path ->
                updateDraft(itemId) {
                    it.copy(additionalImagePaths = it.additionalImagePaths + path, isUploadingImage = false)
                }
            }.onFailure { err ->
                updateDraft(itemId) { it.copy(isUploadingImage = false) }
                _state.update { it.copy(statusMessage = err.message ?: "Additional image upload failed.") }
            }
        }
    }

    fun validateCatalogDrafts(): Boolean {
        val errors = mutableMapOf<String, List<String>>()
        _state.value.catalogDrafts.forEach { item ->
            val e = CatalogValidator.validateProduct(item)
            if (e.isNotEmpty()) errors[item.id] = e
        }
        _state.update { it.copy(catalogErrors = errors) }
        return errors.isEmpty()
    }

    fun submitOrSaveCatalog(submit: Boolean, onSuccess: () -> Unit = {}) {
        val vendorId = _state.value.vendor?.id ?: return
        val drafts = _state.value.catalogDrafts
        if (drafts.any { it.isUploadingImage }) {
            _state.update { it.copy(statusMessage = "Wait for image uploads to complete.") }
            return
        }
        if (submit && !validateCatalogDrafts()) {
            _state.update { it.copy(statusMessage = "Fix highlighted product fields before submitting.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(catalogBusy = true) }
            runCatching {
                repo.saveVendorCatalog(vendorId, _state.value.batchId, submit, drafts)
            }.onSuccess {
                if (submit) {
                    val freshBatch = newId()
                    val freshItems = listOf(CatalogDraftItem(id = newId()))
                    clearLocalDrafts(repo.currentUser()?.uid)
                    _state.update {
                        it.copy(
                            catalogBusy = false,
                            batchId = freshBatch,
                            catalogDrafts = freshItems,
                            catalogErrors = emptyMap(),
                            statusMessage = "${drafts.size} product(s) submitted for admin review."
                        )
                    }
                    onSuccess()
                } else {
                    _state.update {
                        it.copy(catalogBusy = false, statusMessage = "Catalog draft saved locally & on BioCart.")
                    }
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(catalogBusy = false, statusMessage = err.message ?: "Catalog save failed. Local draft preserved.")
                }
            }
        }
    }

    fun loadSubmissionForRevision(sub: CatalogSubmission) {
        val draft = CatalogDraftItem(
            id = sub.id,
            name = sub.name,
            description = sub.description,
            category = sub.category,
            categoryId = sub.categoryId,
            originalPrice = if (sub.originalPrice > 0) sub.originalPrice.toString() else "",
            mrp = if (sub.mrp > 0) sub.mrp.toString() else "",
            price = if (sub.price > 0) sub.price.toString() else "",
            imagePath = sub.image,
            additionalImagePaths = sub.images,
            weight = sub.weight?.toString().orEmpty(),
            unit = sub.unit,
            stockQuantity = sub.stockQuantity.toString(),
            variants = sub.variants.joinToString(", ")
        )
        val nextBatch = sub.batchId.ifBlank { newId() }
        saveLocalDrafts(repo.currentUser()?.uid, nextBatch, listOf(draft))
        _state.update { it.copy(batchId = nextBatch, catalogDrafts = listOf(draft), catalogErrors = emptyMap()) }
    }

    suspend fun loadPrivateImageBytes(path: String): ByteArray? = repo.loadPrivateImageBytes(path)

    private fun saveLocalDrafts(uid: String?, batchId: String, drafts: List<CatalogDraftItem>) {
        if (uid.isNullOrBlank()) return
        val arr = JSONArray()
        drafts.forEach { d ->
            arr.put(
                JSONObject().apply {
                    put("id", d.id)
                    put("name", d.name)
                    put("description", d.description)
                    put("category", d.category)
                    put("categoryId", d.categoryId)
                    put("originalPrice", d.originalPrice)
                    put("mrp", d.mrp)
                    put("price", d.price)
                    put("imagePath", d.imagePath)
                    put("additionalImagePaths", JSONArray(d.additionalImagePaths))
                    put("weight", d.weight)
                    put("unit", d.unit)
                    put("stockQuantity", d.stockQuantity)
                    put("variants", d.variants)
                }
            )
        }
        prefs.edit()
            .putString("draft_$uid", JSONObject().apply {
                put("batchId", batchId)
                put("items", arr)
            }.toString())
            .apply()
    }

    private fun loadLocalDrafts(uid: String) {
        val raw = prefs.getString("draft_$uid", null) ?: return
        runCatching {
            val obj = JSONObject(raw)
            val savedBatch = obj.optString("batchId").ifBlank { newId() }
            val arr = obj.optJSONArray("items") ?: return
            val list = buildList {
                for (i in 0 until minOf(arr.length(), 200)) {
                    val o = arr.getJSONObject(i)
                    val addArr = o.optJSONArray("additionalImagePaths")
                    val extra = buildList {
                        if (addArr != null) {
                            for (j in 0 until addArr.length()) add(addArr.getString(j))
                        }
                    }
                    add(
                        CatalogDraftItem(
                            id = o.optString("id").ifBlank { newId() },
                            name = o.optString("name"),
                            description = o.optString("description"),
                            category = o.optString("category"),
                            categoryId = o.optString("categoryId"),
                            originalPrice = o.optString("originalPrice"),
                            mrp = o.optString("mrp"),
                            price = o.optString("price"),
                            imagePath = o.optString("imagePath"),
                            additionalImagePaths = extra,
                            weight = o.optString("weight"),
                            unit = o.optString("unit"),
                            stockQuantity = o.optString("stockQuantity"),
                            variants = o.optString("variants")
                        )
                    )
                }
            }
            if (list.isNotEmpty()) {
                _state.update { it.copy(batchId = savedBatch, catalogDrafts = list) }
            }
        }
    }

    private fun clearLocalDrafts(uid: String?) {
        if (uid.isNullOrBlank()) return
        prefs.edit().remove("draft_$uid").apply()
    }

    // ---------------- In-App Updates ----------------
    fun checkForAppUpdates(userInitiated: Boolean = true) {
        viewModelScope.launch {
            _state.update {
                it.copy(
                    appUpdate = it.appUpdate.copy(
                        stage = AppUpdateStage.CHECKING,
                        errorMessage = null
                    )
                )
            }
            repo.fetchLatestAppRelease()
                .onSuccess { release ->
                    val installedCode = BuildConfig.VERSION_CODE.toLong()
                    val available = AppUpdateEvaluator.isUpdateAvailable(installedCode, release)
                    val mandatory = AppUpdateEvaluator.isMandatoryUpdate(installedCode, release)
                    _state.update {
                        it.copy(
                            appUpdate = it.appUpdate.copy(
                                stage = if (available) AppUpdateStage.UPDATE_AVAILABLE else AppUpdateStage.UP_TO_DATE,
                                latestRelease = release,
                                isMandatory = mandatory,
                                dismissedOptional = if (userInitiated) false else it.appUpdate.dismissedOptional,
                                errorMessage = null
                            ),
                            statusMessage = when {
                                userInitiated && available && release != null ->
                                    "Update available: v${release.versionName} (Code ${release.versionCode})"
                                userInitiated -> "BioCart Vendor v${BuildConfig.VERSION_NAME} is up to date."
                                else -> it.statusMessage
                            }
                        )
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(
                            appUpdate = it.appUpdate.copy(
                                stage = if (userInitiated) AppUpdateStage.FAILED else AppUpdateStage.IDLE,
                                errorMessage = err.message ?: "Failed to check for app updates."
                            ),
                            statusMessage = if (userInitiated) err.message ?: "Update check failed." else it.statusMessage
                        )
                    }
                }
        }
    }

    fun dismissOptionalUpdate() {
        _state.update {
            if (it.appUpdate.isMandatory) it
            else it.copy(appUpdate = it.appUpdate.copy(dismissedOptional = true))
        }
    }

    fun startAppUpdateDownload(context: Context) {
        val release = _state.value.appUpdate.latestRelease ?: return
        updateDownloadJob?.cancel()
        updateDownloadJob = viewModelScope.launch {
            _state.update {
                it.copy(
                    appUpdate = it.appUpdate.copy(
                        stage = AppUpdateStage.DOWNLOADING,
                        downloadPercent = 0,
                        downloadedBytes = 0L,
                        totalBytes = release.apkSizeBytes,
                        errorMessage = null,
                        downloadedApkPath = null
                    )
                )
            }
            try {
                val apkFile = AppUpdateManager.downloadUpdateApk(context, release) { read, total, pct ->
                    _state.update {
                        it.copy(
                            appUpdate = it.appUpdate.copy(
                                stage = AppUpdateStage.DOWNLOADING,
                                downloadedBytes = read,
                                totalBytes = total,
                                downloadPercent = pct
                            )
                        )
                    }
                }
                _state.update {
                    it.copy(appUpdate = it.appUpdate.copy(stage = AppUpdateStage.VERIFYING, downloadPercent = 100))
                }
                AppUpdateManager.verifyDownloadedApk(context, apkFile, release)
                    .onSuccess { verified ->
                        val canInstall = AppUpdateManager.canInstallPackages(context)
                        _state.update {
                            it.copy(
                                appUpdate = it.appUpdate.copy(
                                    stage = if (canInstall) AppUpdateStage.READY_TO_INSTALL else AppUpdateStage.PERMISSION_REQUIRED,
                                    downloadedApkPath = verified.absolutePath,
                                    errorMessage = null
                                )
                            )
                        }
                        if (canInstall) {
                            launchVerifiedInstaller(context)
                        }
                    }
                    .onFailure { secErr ->
                        _state.update {
                            it.copy(
                                appUpdate = it.appUpdate.copy(
                                    stage = AppUpdateStage.FAILED,
                                    errorMessage = secErr.message ?: "APK signature verification failed."
                                )
                            )
                        }
                    }
            } catch (_: CancellationException) {
                _state.update {
                    it.copy(
                        appUpdate = it.appUpdate.copy(
                            stage = AppUpdateStage.UPDATE_AVAILABLE,
                            downloadPercent = 0,
                            errorMessage = "Update download cancelled."
                        )
                    )
                }
            } catch (t: Throwable) {
                _state.update {
                    it.copy(
                        appUpdate = it.appUpdate.copy(
                            stage = AppUpdateStage.FAILED,
                            errorMessage = t.message ?: "Update download failed. Tap Retry."
                        )
                    )
                }
            }
        }
    }

    fun cancelAppUpdateDownload() {
        updateDownloadJob?.cancel()
        updateDownloadJob = null
    }

    fun launchVerifiedInstaller(context: Context) {
        val path = _state.value.appUpdate.downloadedApkPath ?: return
        val file = File(path)
        if (!file.exists()) {
            _state.update {
                it.copy(
                    appUpdate = it.appUpdate.copy(
                        stage = AppUpdateStage.FAILED,
                        errorMessage = "Downloaded installer was cleared. Tap Retry."
                    )
                )
            }
            return
        }
        if (!AppUpdateManager.canInstallPackages(context)) {
            _state.update {
                it.copy(appUpdate = it.appUpdate.copy(stage = AppUpdateStage.PERMISSION_REQUIRED))
            }
            context.startActivity(AppUpdateManager.buildInstallPermissionIntent(context))
            return
        }
        context.startActivity(AppUpdateManager.buildPackageInstallerIntent(context, file))
    }
}
