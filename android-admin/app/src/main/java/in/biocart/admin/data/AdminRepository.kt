package `in`.biocart.admin.data

import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.Query
import com.google.firebase.functions.FirebaseFunctions
import kotlinx.coroutines.tasks.await

/** Dates are stored as a Firestore timestamp or as ISO text; both are shown in India time. */
fun readableTime(v: Any?): String {
    val at = when (v) {
        is Timestamp -> java.time.Instant.ofEpochSecond(v.seconds)
        is String -> runCatching { java.time.Instant.parse(v) }.getOrNull() ?: return v
        else -> return ""
    }
    return java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy, h:mm a", java.util.Locale.ENGLISH)
        .withZone(java.time.ZoneId.of("Asia/Kolkata")).format(at)
}

class AdminRepository {
    private val auth: FirebaseAuth = FirebaseAuth.getInstance()
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance()
    private val functions: FirebaseFunctions = FirebaseFunctions.getInstance("asia-southeast1")

    fun currentUid(): String? = auth.currentUser?.uid

    suspend fun signIn(email: String, password: String): AdminUser {
        auth.signInWithEmailAndPassword(email.trim(), password).await()
        return requireAdminProfile()
    }

    suspend fun signInWithGoogle(idToken: String): AdminUser {
        auth.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await()
        return requireAdminProfile()
    }

    suspend fun sendPasswordReset(email: String) {
        auth.sendPasswordResetEmail(email.trim().lowercase()).await()
    }

    /** Only active admins and staff stay signed in; everyone else is signed out again. */
    private suspend fun requireAdminProfile(): AdminUser {
        return try {
            loadCurrentAdminProfile()
                ?: run {
                    auth.signOut()
                    throw IllegalStateException("This account does not have active BioCart Admin or Staff access.")
                }
        } catch (e: Exception) {
            auth.signOut()
            throw e
        }
    }

    fun signOut() {
        auth.signOut()
    }

    /** Real-time listener for users/{uid} so role/status/revocation changes reach the APK immediately. */
    fun observeUserDoc(uid: String, onUpdate: (DocumentSnapshot?, String?) -> Unit): ListenerRegistration {
        return db.collection("users").document(uid).addSnapshotListener { snap, err ->
            onUpdate(snap, err?.message)
        }
    }

    /** Real-time listener for staff_roles/{roleId} so permission switches apply immediately without rebuild. */
    fun observeStaffRole(roleId: String, onUpdate: (DocumentSnapshot?, String?) -> Unit): ListenerRegistration {
        return db.collection("staff_roles").document(roleId).addSnapshotListener { snap, err ->
            onUpdate(snap, err?.message)
        }
    }

    /** Real-time listener for the Admin APK release manifest (separate from Vendor APK). */
    fun observeLatestAdminRelease(onUpdate: (AdminAppReleaseInfo?) -> Unit): ListenerRegistration {
        return db.collection("app_releases").document("admin_android_current").addSnapshotListener { snap, _ ->
            if (snap == null || !snap.exists() || snap.getBoolean("active") == false) {
                onUpdate(null)
            } else {
                onUpdate(
                    AdminAppReleaseInfo(
                        versionName = snap.getString("versionName") ?: "",
                        versionCode = (snap.get("versionCode") as? Number)?.toInt() ?: 0,
                        releaseNotes = snap.getString("releaseNotes") ?: "",
                        apkDownloadUrl = snap.getString("apkDownloadUrl") ?: "",
                        mandatory = snap.getBoolean("mandatory") == true,
                        sourceCommit = snap.getString("sourceCommit") ?: ""
                    )
                )
            }
        }
    }

    suspend fun loadCurrentAdminProfile(): AdminUser? {
        val fbUser = auth.currentUser ?: return null
        val snap = db.collection("users").document(fbUser.uid).get().await()
        if (!snap.exists()) return null
        val role = snap.getString("role") ?: ""
        val status = snap.getString("status") ?: ""
        if (role == "vendor") {
            throw IllegalStateException("This is a BioCart Vendor account. Please use the BioCart Vendor app instead.")
        }
        if (role == "customer") {
            throw IllegalStateException("Customer accounts cannot sign in to BioCart Admin.")
        }
        if (role != "admin" && role != "super_admin" && role != "staff") return null
        if (status != "active") {
            throw IllegalStateException("Your account is \"$status\". Contact the BioCart owner.")
        }

        var roleName = role.replace("_", " ").uppercase()
        var roleActive = role == "admin" || role == "super_admin"
        val permMap = mutableMapOf<String, StaffLevel>()
        val staffRoleId = snap.getString("staffRoleId") ?: ""

        if (role == "staff") {
            if (staffRoleId.isBlank()) {
                throw IllegalStateException("No staff role is assigned to this account. Contact the BioCart owner.")
            }
            val rSnap = db.collection("staff_roles").document(staffRoleId).get().await()
            if (!rSnap.exists() || rSnap.getBoolean("active") != true) {
                throw IllegalStateException("Your staff role is inactive or switched off. Contact the BioCart owner.")
            }
            roleName = rSnap.getString("name") ?: "Staff"
            roleActive = true
            @Suppress("UNCHECKED_CAST")
            val rawPerms = rSnap.get("permissions") as? Map<String, Any?>
            rawPerms?.forEach { (k, v) ->
                permMap[k] = StaffLevel.parse(v?.toString())
            }
        }

        return AdminUser(
            uid = fbUser.uid,
            name = snap.getString("name") ?: fbUser.displayName ?: "Admin",
            email = snap.getString("email") ?: fbUser.email ?: "",
            role = role,
            status = status,
            staffRoleId = staffRoleId,
            staffRoleName = roleName,
            staffRoleActive = roleActive,
            permissions = permMap,
            emailVerified = fbUser.isEmailVerified
        )
    }

    suspend fun fetchVendors(): List<VendorSummary> {
        val snap = db.collection("vendors").limit(200).get().await()
        return snap.documents.map { d ->
            val comm = d.get("commission") as? Map<*, *>
            val bps = (comm?.get("baseRateBps") as? Number)?.toDouble()
            val fee = d.get("onboardingFee") as? Map<*, *>
            VendorSummary(
                id = d.id,
                storeName = d.getString("storeName") ?: d.getString("businessName") ?: "",
                ownerName = d.getString("ownerName") ?: "",
                email = d.getString("email") ?: "",
                phone = d.getString("phone") ?: "",
                status = d.getString("status") ?: "",
                approvalStatus = d.getString("approvalStatus") ?: "",
                lifecycleStatus = d.getString("lifecycleStatus") ?: "",
                commissionPercent = bps?.div(100.0) ?: d.getDouble("commissionRate"),
                onboardingFeeStatus = fee?.get("status")?.toString() ?: "not_required",
                rejectionReason = d.getString("rejectionReason") ?: ""
            )
        }
    }

    suspend fun approveVendor(vendorId: String, commissionPercent: Double) {
        functions.getHttpsCallable("approveVendorStore")
            .call(mapOf("vendorId" to vendorId, "action" to "approve", "commissionRate" to commissionPercent))
            .await()
    }

    suspend fun rejectVendor(vendorId: String, reason: String) {
        functions.getHttpsCallable("approveVendorStore")
            .call(mapOf("vendorId" to vendorId, "action" to "reject", "reason" to reason))
            .await()
    }

    suspend fun setVendorStatus(vendorId: String, status: String) {
        db.collection("vendors").document(vendorId)
            .update(mapOf("status" to status, "updatedAt" to java.time.Instant.now().toString()))
            .await()
    }

    suspend fun fetchOrders(): List<OrderSummary> {
        val snap = db.collection("orders")
            .orderBy("createdAt", Query.Direction.DESCENDING)
            .limit(100)
            .get()
            .await()
        return snap.documents.map { d ->
            val addr = d.get("shippingAddress") as? Map<*, *>
            val items = d.get("items") as? List<*>
            val totalPaise = (d.get("totalAmountPaise") as? Number)?.toDouble()
            val total = totalPaise?.div(100.0) ?: (d.get("totalAmount") as? Number)?.toDouble() ?: 0.0
            OrderSummary(
                id = d.id,
                customerName = addr?.get("name")?.toString() ?: d.getString("customerName") ?: "Customer",
                phone = addr?.get("phone")?.toString() ?: "",
                status = d.getString("status") ?: "",
                paymentMethod = d.getString("paymentMethod") ?: "",
                paymentStatus = d.getString("paymentStatus") ?: "",
                totalAmount = total,
                itemCount = items?.size ?: 0,
                createdAt = readableTime(d.get("createdAt")),
                address = listOf("address", "city", "state", "zip").mapNotNull { k -> addr?.get(k)?.toString()?.takeIf { it.isNotBlank() } }.joinToString(", "),
                lines = items.orEmpty().mapNotNull { it as? Map<*, *> }.map { "${it["name"]} ×${it["quantity"]}" }
            )
        }
    }

    suspend fun fetchSubmissions(): List<CatalogSubmissionSummary> {
        val snap = db.collection("vendor_catalog_submissions")
            .limit(100)
            .get()
            .await()
        return snap.documents.map { d ->
            CatalogSubmissionSummary(
                id = d.id,
                vendorId = d.getString("vendorId") ?: "",
                vendorName = d.getString("vendorName") ?: d.getString("storeName") ?: "",
                productName = d.getString("productName") ?: d.getString("name") ?: "Submission",
                status = d.getString("status") ?: "",
                price = (d.get("price") as? Number)?.toDouble() ?: 0.0,
                submittedAt = readableTime(d.get("submittedAt") ?: d.get("createdAt"))
            )
        }
    }

    suspend fun fetchShipments(): List<ShipmentSummary> {
        val snap = db.collection("shipments")
            .limit(100)
            .get()
            .await()
        return snap.documents.map { d ->
            ShipmentSummary(
                id = d.id,
                orderId = d.getString("orderId") ?: "",
                awb = d.getString("trackingNumber") ?: d.getString("awb") ?: "",
                status = d.getString("status") ?: "",
                courier = d.getString("courierName") ?: "EKART",
                updatedAt = readableTime(d.get("updatedAt"))
            )
        }
    }

    suspend fun fetchPayouts(): List<PayoutSummary> {
        val snap = db.collection("vendor_settlements")
            .limit(100)
            .get()
            .await()
        return snap.documents.map { d ->
            val paise = (d.get("amountPaise") as? Number)?.toDouble()
            PayoutSummary(
                id = d.id,
                vendorId = d.getString("vendorId") ?: "",
                vendorName = d.getString("vendorName") ?: "",
                amount = paise?.div(100.0) ?: (d.get("amount") as? Number)?.toDouble() ?: 0.0,
                status = d.getString("status") ?: "",
                utr = d.getString("utr") ?: "",
                createdAt = readableTime(d.get("createdAt"))
            )
        }
    }

    suspend fun fetchStaffRolesAndMembers(): Pair<List<StaffRoleSummary>, List<StaffMemberSummary>> {
        val rolesSnap = db.collection("staff_roles").get().await()
        val roles = rolesSnap.documents.map { d ->
            @Suppress("UNCHECKED_CAST")
            val raw = d.get("permissions") as? Map<String, Any?> ?: emptyMap()
            StaffRoleSummary(
                id = d.id,
                name = d.getString("name") ?: d.id,
                description = d.getString("description") ?: "",
                active = d.getBoolean("active") == true,
                permissions = raw.mapValues { it.value?.toString() ?: "off" }
            )
        }
        val staffSnap = db.collection("users").whereEqualTo("role", "staff").get().await()
        val roleNames = roles.associate { it.id to it.name }
        val members = staffSnap.documents.map { d ->
            val rid = d.getString("staffRoleId") ?: ""
            StaffMemberSummary(
                uid = d.id,
                name = d.getString("name") ?: "",
                email = d.getString("email") ?: "",
                status = d.getString("status") ?: "",
                staffRoleName = roleNames[rid] ?: rid
            )
        }
        return roles to members
    }

    suspend fun fetchAuditLogs(): List<AuditLogSummary> {
        val snap = db.collection("audit_logs")
            .orderBy("createdAt", Query.Direction.DESCENDING)
            .limit(80)
            .get()
            .await()
        return snap.documents.map { d ->
            AuditLogSummary(
                id = d.id,
                action = d.getString("action") ?: "",
                actor = d.getString("userEmail") ?: d.getString("actorId") ?: "",
                resourceType = d.getString("resourceType") ?: "",
                resourceId = d.getString("resourceId") ?: "",
                createdAt = readableTime(d.get("createdAt"))
            )
        }
    }

    suspend fun fetchStoreSettings(): StoreSettingsSummary {
        val general = db.collection("settings").document("general").get().await()
        val policy = db.collection("settings").document("financialPolicy").get().await()
        return StoreSettingsSummary(
            storeName = general.getString("storeName") ?: "BioCart",
            codEnabled = policy.getBoolean("codEnabled") == true,
            freeShippingAbove = (policy.get("freeShippingThresholdPaise") as? Number)?.toDouble()?.div(100.0) ?: 1499.0,
            flatShippingFee = (policy.get("flatShippingFeePaise") as? Number)?.toDouble()?.div(100.0) ?: 99.0,
            minOrderValue = (policy.get("minOrderValuePaise") as? Number)?.toDouble()?.div(100.0) ?: 0.0
        )
    }

    suspend fun fetchOnboardingFeeSettings(): OnboardingFeeConfig {
        val res = functions.getHttpsCallable("vendorOnboardingFee")
            .call(mapOf("action" to "getSettings"))
            .await()
        @Suppress("UNCHECKED_CAST")
        val data = res.data as? Map<String, Any?> ?: emptyMap()
        @Suppress("UNCHECKED_CAST")
        val s = data["settings"] as? Map<String, Any?> ?: emptyMap()
        @Suppress("UNCHECKED_CAST")
        val rawCoupons = s["coupons"] as? List<Map<String, Any?>> ?: emptyList()
        val coupons = rawCoupons.map { c ->
            OnboardingCouponItem(
                code = c["code"]?.toString() ?: "",
                discountType = c["discountType"]?.toString() ?: "percent",
                discountValue = (c["discountValue"] as? Number)?.toDouble()
                    ?: (c["percentOff"] as? Number)?.toDouble() ?: 0.0,
                active = c["active"] != false,
                validFrom = c["validFrom"]?.toString() ?: "",
                validUntil = c["validUntil"]?.toString() ?: "",
                usageLimit = (c["usageLimit"] as? Number)?.toInt(),
                usedCount = (c["usedCount"] as? Number)?.toInt() ?: 0,
                eligibility = c["eligibility"]?.toString() ?: "",
                expired = c["expired"] == true
            )
        }
        return OnboardingFeeConfig(
            enabled = s["enabled"] != false,
            amountRupees = ((s["amountPaise"] as? Number)?.toDouble() ?: 500000.0) / 100.0,
            currency = s["currency"]?.toString() ?: "INR",
            label = s["label"]?.toString() ?: "Vendor Onboarding Fee",
            description = s["description"]?.toString() ?: "",
            coupons = coupons,
            updatedAt = s["updatedAt"]?.toString() ?: ""
        )
    }

    suspend fun saveOnboardingFeeSettings(cfg: OnboardingFeeConfig) {
        val payload = mapOf(
            "enabled" to cfg.enabled,
            "amountPaise" to Math.round(cfg.amountRupees * 100.0),
            "currency" to "INR",
            "label" to cfg.label,
            "description" to cfg.description,
            "coupons" to cfg.coupons.map { c ->
                mapOf(
                    "code" to c.code,
                    "discountType" to c.discountType,
                    "discountValue" to c.discountValue,
                    "active" to c.active,
                    "validFrom" to c.validFrom.ifBlank { null },
                    "validUntil" to c.validUntil.ifBlank { null },
                    "usageLimit" to c.usageLimit,
                    "eligibility" to c.eligibility,
                    "expired" to c.expired
                )
            }
        )
        functions.getHttpsCallable("vendorOnboardingFee")
            .call(mapOf("action" to "saveSettings", "settings" to payload))
            .await()
    }

    suspend fun fetchLatestAdminRelease(): AdminAppReleaseInfo? {
        val snap = db.collection("app_releases").document("admin_android_current").get().await()
        if (!snap.exists() || snap.getBoolean("active") == false) return null
        return AdminAppReleaseInfo(
            versionName = snap.getString("versionName") ?: "",
            versionCode = (snap.get("versionCode") as? Number)?.toInt() ?: 0,
            releaseNotes = snap.getString("releaseNotes") ?: "",
            apkDownloadUrl = snap.getString("apkDownloadUrl") ?: "",
            mandatory = snap.getBoolean("mandatory") == true,
            sourceCommit = snap.getString("sourceCommit") ?: ""
        )
    }
}
