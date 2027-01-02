package `in`.biocart.admin.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.firestore.ListenerRegistration
import `in`.biocart.admin.data.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AdminUiState(
    val booting: Boolean = true,
    val user: AdminUser? = null,
    val authError: String? = null,
    val busy: Boolean = false,
    val offlineNotice: String? = null,
    val message: String? = null,
    val section: AdminNavSection = AdminNavSection.DASHBOARD,
    val vendors: List<VendorSummary> = emptyList(),
    val orders: List<OrderSummary> = emptyList(),
    val submissions: List<CatalogSubmissionSummary> = emptyList(),
    val shipments: List<ShipmentSummary> = emptyList(),
    val payouts: List<PayoutSummary> = emptyList(),
    val staffRoles: List<StaffRoleSummary> = emptyList(),
    val staffMembers: List<StaffMemberSummary> = emptyList(),
    val auditLogs: List<AuditLogSummary> = emptyList(),
    val storeSettings: StoreSettingsSummary? = null,
    val onboardingFee: OnboardingFeeConfig? = null,
    val latestRelease: AdminAppReleaseInfo? = null,
    val dataError: String? = null
)

class AdminViewModel(private val repo: AdminRepository = AdminRepository()) : ViewModel() {
    private val _state = MutableStateFlow(AdminUiState())
    val state: StateFlow<AdminUiState> = _state.asStateFlow()

    private var userListener: ListenerRegistration? = null
    private var roleListener: ListenerRegistration? = null
    private var releaseListener: ListenerRegistration? = null
    private var observedRoleId: String = ""

    init {
        restoreSession()
    }

    override fun onCleared() {
        stopListeners()
        super.onCleared()
    }

    private fun stopListeners() {
        userListener?.remove(); userListener = null
        roleListener?.remove(); roleListener = null
        releaseListener?.remove(); releaseListener = null
        observedRoleId = ""
    }

    private fun startLiveSync(initialUser: AdminUser) {
        stopListeners()
        releaseListener = repo.observeLatestAdminRelease { rel ->
            _state.update { it.copy(latestRelease = rel) }
        }
        userListener = repo.observeUserDoc(initialUser.uid) { snap, err ->
            if (err != null) {
                _state.update { it.copy(offlineNotice = "Live sync interrupted. Using last verified permissions.") }
                return@observeUserDoc
            }
            if (snap == null || !snap.exists()) {
                revokeSession("Your account was removed or access expired.")
                return@observeUserDoc
            }
            val role = snap.getString("role") ?: ""
            val status = snap.getString("status") ?: ""
            if (status != "active" || role !in listOf("admin", "super_admin", "staff")) {
                revokeSession("Your admin access was revoked or switched off.")
                return@observeUserDoc
            }
            val nextRoleId = snap.getString("staffRoleId") ?: ""
            val name = snap.getString("name") ?: initialUser.name
            _state.update { s ->
                val cur = s.user ?: return@update s
                val updated = cur.copy(
                    name = name,
                    role = role,
                    status = status,
                    staffRoleId = nextRoleId,
                    staffRoleActive = if (role in listOf("admin", "super_admin")) true else cur.staffRoleActive
                )
                val safeSection = if (StaffAccess.canOpenSection(s.section, updated.role, updated.staffRoleActive, updated.permissions)) {
                    s.section
                } else AdminNavSection.DASHBOARD
                s.copy(user = updated, section = safeSection, offlineNotice = null)
            }
            if (role == "staff") {
                if (nextRoleId.isBlank()) {
                    revokeSession("Your staff role assignment was removed.")
                } else if (nextRoleId != observedRoleId) {
                    attachRoleListener(nextRoleId)
                }
            } else {
                roleListener?.remove(); roleListener = null; observedRoleId = ""
            }
        }
        if (initialUser.role == "staff" && initialUser.staffRoleId.isNotBlank()) {
            attachRoleListener(initialUser.staffRoleId)
        }
    }

    private fun attachRoleListener(roleId: String) {
        roleListener?.remove()
        observedRoleId = roleId
        roleListener = repo.observeStaffRole(roleId) { snap, err ->
            if (err != null) {
                _state.update { it.copy(offlineNotice = "Could not refresh role permissions live.") }
                return@observeStaffRole
            }
            if (snap == null || !snap.exists() || snap.getBoolean("active") != true) {
                revokeSession("Your staff role was switched off by the BioCart owner.")
                return@observeStaffRole
            }
            val roleName = snap.getString("name") ?: "Staff"
            @Suppress("UNCHECKED_CAST")
            val rawPerms = snap.get("permissions") as? Map<String, Any?>
            val permMap = rawPerms?.mapValues { StaffLevel.parse(it.value?.toString()) } ?: emptyMap()
            _state.update { s ->
                val cur = s.user ?: return@update s
                val updated = cur.copy(staffRoleName = roleName, staffRoleActive = true, permissions = permMap)
                val canStay = StaffAccess.canOpenSection(s.section, updated.role, updated.staffRoleActive, updated.permissions)
                s.copy(
                    user = updated,
                    section = if (canStay) s.section else AdminNavSection.DASHBOARD,
                    message = if (canStay) s.message else "Your permissions changed. Returned to Dashboard.",
                    offlineNotice = null
                )
            }
        }
    }

    private fun revokeSession(reason: String) {
        stopListeners()
        repo.signOut()
        _state.value = AdminUiState(booting = false, authError = reason)
    }

    private fun restoreSession() {
        viewModelScope.launch {
            try {
                if (repo.currentUid() != null) {
                    val user = repo.loadCurrentAdminProfile()
                    if (user != null) {
                        _state.update { it.copy(booting = false, user = user, authError = null) }
                        startLiveSync(user)
                        refreshCurrentSection()
                        return@launch
                    } else {
                        repo.signOut()
                        _state.update { it.copy(booting = false, authError = "Your session expired or access was removed.") }
                        return@launch
                    }
                }
            } catch (e: Exception) {
                repo.signOut()
                _state.update { it.copy(booting = false, authError = e.message ?: "Could not verify session. Check your connection.") }
                return@launch
            }
            _state.update { it.copy(booting = false) }
        }
    }

    fun signIn(email: String, password: String) {
        if (email.isBlank() || password.isBlank()) {
            _state.update { it.copy(authError = "Enter both email and password.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, authError = null) }
            try {
                val user = repo.signIn(email, password)
                _state.update { it.copy(busy = false, user = user, section = AdminNavSection.DASHBOARD, offlineNotice = null) }
                startLiveSync(user)
                refreshCurrentSection()
            } catch (e: Exception) {
                _state.update { it.copy(busy = false, authError = e.message ?: "Sign in failed.") }
            }
        }
    }

    fun signOut() {
        stopListeners()
        repo.signOut()
        _state.value = AdminUiState(booting = false)
    }

    fun clearMessage() {
        _state.update { it.copy(message = null) }
    }

    fun navigate(section: AdminNavSection) {
        val u = _state.value.user ?: return
        if (!StaffAccess.canOpenSection(section, u.role, u.staffRoleActive, u.permissions)) {
            _state.update { it.copy(message = "This section is not part of your role.") }
            return
        }
        _state.update { it.copy(section = section, dataError = null) }
        refreshSection(section)
    }

    fun refreshCurrentSection() {
        refreshSection(_state.value.section)
    }

    private fun refreshSection(section: AdminNavSection) {
        val u = _state.value.user ?: return
        viewModelScope.launch {
            _state.update { it.copy(busy = true, dataError = null) }
            try {
                when (section) {
                    AdminNavSection.DASHBOARD -> {
                        val vendors = if (StaffAccess.can(u.role, u.staffRoleActive, u.permissions, "vendors")) runCatching { repo.fetchVendors() }.getOrDefault(emptyList()) else emptyList()
                        val orders = if (StaffAccess.can(u.role, u.staffRoleActive, u.permissions, "orders")) runCatching { repo.fetchOrders() }.getOrDefault(emptyList()) else emptyList()
                        val subs = if (StaffAccess.can(u.role, u.staffRoleActive, u.permissions, "approvals")) runCatching { repo.fetchSubmissions() }.getOrDefault(emptyList()) else emptyList()
                        _state.update { it.copy(vendors = vendors, orders = orders, submissions = subs) }
                    }
                    AdminNavSection.VENDORS -> _state.update { it.copy(vendors = repo.fetchVendors()) }
                    AdminNavSection.ORDERS -> _state.update { it.copy(orders = repo.fetchOrders()) }
                    AdminNavSection.APPROVALS -> _state.update { it.copy(submissions = repo.fetchSubmissions()) }
                    AdminNavSection.SHIPMENTS -> _state.update { it.copy(shipments = repo.fetchShipments()) }
                    AdminNavSection.PAYOUTS -> _state.update { it.copy(payouts = repo.fetchPayouts()) }
                    AdminNavSection.PAYMENT_SETTINGS -> _state.update { it.copy(onboardingFee = repo.fetchOnboardingFeeSettings()) }
                    AdminNavSection.STAFF -> {
                        val (roles, members) = repo.fetchStaffRolesAndMembers()
                        _state.update { it.copy(staffRoles = roles, staffMembers = members) }
                    }
                    AdminNavSection.SETTINGS -> _state.update { it.copy(storeSettings = repo.fetchStoreSettings()) }
                    AdminNavSection.AUDIT_LOGS -> _state.update { it.copy(auditLogs = repo.fetchAuditLogs()) }
                    AdminNavSection.ADMIN_APK -> _state.update { it.copy(latestRelease = repo.fetchLatestAdminRelease()) }
                }
                _state.update { it.copy(busy = false, offlineNotice = null) }
            } catch (e: Exception) {
                _state.update {
                    it.copy(
                        busy = false,
                        dataError = e.message ?: "Could not load data. Check your internet connection."
                    )
                }
            }
        }
    }

    fun approveVendor(vendorId: String, commissionPercent: Double) {
        viewModelScope.launch {
            _state.update { it.copy(busy = true) }
            runCatching { repo.approveVendor(vendorId, commissionPercent) }
                .onSuccess {
                    _state.update { it.copy(message = "Vendor approved.") }
                    refreshSection(AdminNavSection.VENDORS)
                }
                .onFailure { e -> _state.update { it.copy(busy = false, message = e.message ?: "Could not approve vendor.") } }
        }
    }

    fun rejectVendor(vendorId: String, reason: String) {
        viewModelScope.launch {
            _state.update { it.copy(busy = true) }
            runCatching { repo.rejectVendor(vendorId, reason) }
                .onSuccess {
                    _state.update { it.copy(message = "Revision requested from vendor.") }
                    refreshSection(AdminNavSection.VENDORS)
                }
                .onFailure { e -> _state.update { it.copy(busy = false, message = e.message ?: "Could not update vendor.") } }
        }
    }

    fun setVendorStatus(vendorId: String, status: String) {
        viewModelScope.launch {
            _state.update { it.copy(busy = true) }
            runCatching { repo.setVendorStatus(vendorId, status) }
                .onSuccess {
                    _state.update { it.copy(message = "Vendor status updated to $status.") }
                    refreshSection(AdminNavSection.VENDORS)
                }
                .onFailure { e -> _state.update { it.copy(busy = false, message = e.message ?: "Failed to update vendor status.") } }
        }
    }

    fun saveOnboardingFeeSettings(cfg: OnboardingFeeConfig) {
        viewModelScope.launch {
            _state.update { it.copy(busy = true) }
            runCatching { repo.saveOnboardingFeeSettings(cfg) }
                .onSuccess {
                    _state.update { it.copy(busy = false, onboardingFee = cfg, message = "Onboarding payment settings saved.") }
                    refreshSection(AdminNavSection.PAYMENT_SETTINGS)
                }
                .onFailure { e -> _state.update { it.copy(busy = false, message = e.message ?: "Could not save settings.") } }
        }
    }
}
