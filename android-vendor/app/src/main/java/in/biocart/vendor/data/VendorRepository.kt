package `in`.biocart.vendor.data

import android.app.Activity
import android.content.Context
import android.net.Uri
import android.util.Base64
import com.google.firebase.FirebaseException
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.PhoneAuthCredential
import com.google.firebase.auth.PhoneAuthOptions
import com.google.firebase.auth.PhoneAuthProvider
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.Query
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.storage.FirebaseStorage
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

class VendorRepository(
    private val auth: FirebaseAuth = FirebaseAuth.getInstance(),
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val functions: FirebaseFunctions = FirebaseFunctions.getInstance("asia-southeast1"),
    private val storage: FirebaseStorage = FirebaseStorage.getInstance("gs://bio-cart.firebasestorage.app")
) {
    fun currentUser() = auth.currentUser

    fun addAuthStateListener(listener: FirebaseAuth.AuthStateListener) {
        auth.addAuthStateListener(listener)
    }

    fun removeAuthStateListener(listener: FirebaseAuth.AuthStateListener) {
        auth.removeAuthStateListener(listener)
    }

    fun signOut() {
        auth.signOut()
    }

    suspend fun signIn(email: String, password: String) {
        auth.signInWithEmailAndPassword(email.trim(), password).await()
    }

    suspend fun signInWithGoogle(idToken: String) {
        auth.signInWithCredential(com.google.firebase.auth.GoogleAuthProvider.getCredential(idToken, null)).await()
    }

    /** What came back after asking for an OTP: a code to type, or the phone confirmed the number by itself. */
    sealed interface OtpResult {
        data class CodeSent(val verificationId: String, val resend: PhoneAuthProvider.ForceResendingToken) : OtpResult
        data class Confirmed(val credential: PhoneAuthCredential) : OtpResult
    }

    suspend fun sendPhoneOtp(activity: Activity, mobile: String, resend: PhoneAuthProvider.ForceResendingToken?): OtpResult =
        suspendCancellableCoroutine { cont ->
            val callbacks = object : PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
                override fun onVerificationCompleted(credential: PhoneAuthCredential) {
                    if (cont.isActive) cont.resume(OtpResult.Confirmed(credential))
                }
                override fun onVerificationFailed(e: FirebaseException) {
                    if (cont.isActive) cont.resumeWithException(e)
                }
                override fun onCodeSent(id: String, token: PhoneAuthProvider.ForceResendingToken) {
                    if (cont.isActive) cont.resume(OtpResult.CodeSent(id, token))
                }
            }
            val options = PhoneAuthOptions.newBuilder(auth)
                .setPhoneNumber("+91" + mobile.filter { it.isDigit() }.takeLast(10))
                .setTimeout(60L, TimeUnit.SECONDS)
                .setActivity(activity)
                .setCallbacks(callbacks)
            if (resend != null) options.setForceResendingToken(resend)
            PhoneAuthProvider.verifyPhoneNumber(options.build())
        }

    suspend fun signInWithOtp(verificationId: String, code: String) =
        signInWithPhone(PhoneAuthProvider.getCredential(verificationId, code))

    /**
     * A number that already belongs to a store must open that store, never a second account. The server checks it and
     * links the number to the store's login; the seller then asks for one more OTP.
     */
    suspend fun signInWithPhone(credential: PhoneAuthCredential) {
        val user = auth.signInWithCredential(credential).await().user ?: error("Sign-in failed. Please try again.")
        if (db.collection("users").document(user.uid).get().await().exists()) return
        try {
            val answer = functions.getHttpsCallable("resolveAuthenticatedIdentity")
                .call(mapOf("portalIntent" to "customer")).await().getData() as? Map<*, *>
            if (answer?.get("status") == "conflict") {
                error(answer["message"]?.toString() ?: "This mobile number is already used by another BioCart login.")
            }
        } catch (e: Exception) {
            auth.signOut()
            throw e
        }
    }

    suspend fun sendPasswordReset(email: String) {
        val address = email.trim().lowercase()
        // A seller who joined with Google has no password yet, and Firebase sends such an account no reset email.
        // The server first gives the account a password sign-in; if that fails the normal reset still goes out.
        runCatching { functions.getHttpsCallable("prepareVendorPasswordReset").call(mapOf("email" to address)).await() }
        auth.sendPasswordResetEmail(address).await()
    }

    suspend fun sendEmailVerification() {
        auth.currentUser?.sendEmailVerification()?.await()
    }

    suspend fun reloadUser() {
        auth.currentUser?.reload()?.await()
    }

    suspend fun resolveVendorIdentity(): Result<VendorProfile> = runCatching {
        val user = auth.currentUser ?: error("Not signed in.")
        user.reload().await()
        // No email-verification gate for vendors: verification mails were not reaching
        // sellers and locked them out. Admin approval still controls selling.

        val userDoc = db.collection("users").document(user.uid).get().await()
        // New sellers: no BioCart profile yet, or a shopper account → show the "Register your store" form.
        if (!userDoc.exists()) throw NeedsOnboardingException()
        val role = userDoc.getString("role").orEmpty()
        val userStatus = userDoc.getString("status").orEmpty()
        if (userStatus in listOf("suspended", "blocked")) error("Account status is \"$userStatus\". Contact BioCart administration.")
        // Strict login boundary: Admin and Staff accounts must use the BioCart Admin app, never the Vendor app.
        if (role in listOf("admin", "super_admin")) {
            error("This is a BioCart Admin account. Please sign in using the BioCart Admin app instead.")
        }
        if (role == "staff") {
            error("This is a BioCart Staff account. Please sign in using the BioCart Admin app instead.")
        }
        if (role != "vendor") {
            val own = runCatching { db.collection("vendors").document(user.uid).get().await() }.getOrNull()
            throw NeedsOnboardingException(own?.getString("rejectionReason").orEmpty())
        }
        if (userStatus != "active") error("Account status is \"$userStatus\". Contact BioCart administration.")

        val profileVendorId = userDoc.getString("vendorId").orEmpty()
        val vendorSnap = when {
            profileVendorId.isNotBlank() -> db.collection("vendors").document(profileVendorId).get().await()
            else -> {
                val direct = db.collection("vendors").document(user.uid).get().await()
                if (direct.exists()) {
                    direct
                } else {
                    val byOwner = db.collection("vendors")
                        .whereEqualTo("ownerUid", user.uid)
                        .limit(1)
                        .get()
                        .await()
                    if (!byOwner.isEmpty) {
                        byOwner.documents.first()
                    } else {
                        direct
                    }
                }
            }
        }

        if (!vendorSnap.exists()) {
            throw NeedsOnboardingException()
        }
        val status = vendorSnap.getString("status").orEmpty()
        when (status) {
            // Pending sellers may use the app (profile, catalog, stock); nothing reaches customers until approval.
            "active", "approved", "pending" -> Unit
            "rejected" -> throw NeedsOnboardingException(vendorSnap.getString("rejectionReason").orEmpty())
            else -> error("Vendor store status is \"$status\". Contact BioCart support.")
        }

        parseVendorProfile(vendorSnap.id, vendorSnap.data.orEmpty())
    }

    private fun parseVendorProfile(id: String, data: Map<String, Any?>): VendorProfile {
        val addresses = data["addresses"] as? Map<*, *>
        val pickup = addresses?.get("pickupAddress") as? Map<*, *>
        val notif = data["notificationPreferences"] as? Map<*, *>
        val commission = data["commission"] as? Map<*, *>
        val bps = (commission?.get("baseRateBps") as? Number)?.toDouble()
        val rate = (data["commissionRate"] as? Number)?.toDouble() ?: ((bps ?: 0.0) / 100.0)
        return VendorProfile(
            id = id,
            ownerUid = data["ownerUid"]?.toString().orEmpty(),
            storeName = data["storeName"]?.toString().orEmpty().ifBlank { data["businessName"]?.toString().orEmpty() },
            businessName = data["businessName"]?.toString().orEmpty(),
            ownerName = data["ownerName"]?.toString().orEmpty(),
            email = data["email"]?.toString().orEmpty(),
            phone = data["phone"]?.toString().orEmpty(),
            description = data["description"]?.toString().orEmpty(),
            website = data["website"]?.toString().orEmpty(),
            status = data["status"]?.toString().orEmpty(),
            commissionRate = rate,
            pickupAddressLine1 = pickup?.get("addressLine1")?.toString()
                ?: pickup?.get("line1")?.toString().orEmpty(),
            pickupCity = pickup?.get("city")?.toString().orEmpty(),
            pickupState = pickup?.get("state")?.toString().orEmpty(),
            pickupPincode = pickup?.get("pinCode")?.toString()
                ?: pickup?.get("pincode")?.toString().orEmpty(),
            gstin = (data["legal"] as? Map<*, *>)?.get("gstin")?.toString().orEmpty(),
            udyam = (data["legal"] as? Map<*, *>)?.get("udyam")?.toString().orEmpty(),
            bankMasked = (data["settlement"] as? Map<*, *>)?.let { s ->
                listOf(s["bankName"], s["accountNumberMasked"], s["ifscCode"])
                    .mapNotNull { it?.toString()?.takeIf(String::isNotBlank) }.joinToString(" · ")
            }.orEmpty(),
            bankStatus = (data["settlement"] as? Map<*, *>)?.get("verificationStatus")?.toString().orEmpty(),
            rejectionReason = data["rejectionReason"]?.toString().orEmpty(),
            onboardingFeeStatus = ((data["onboardingFee"] as? Map<*, *>)?.get("status"))?.toString().orEmpty(),
            ekartPickupAlias = data["ekartPickupAlias"]?.toString().orEmpty(),
            notifyOrders = notif?.get("orders") as? Boolean ?: true,
            notifyLowStock = notif?.get("lowStock") as? Boolean ?: true,
            notifySettlements = notif?.get("settlements") as? Boolean ?: true
        )
    }

    suspend fun syncFcmToken(): Result<String> = runCatching {
        val user = auth.currentUser ?: error("Not signed in")
        val token = FirebaseMessaging.getInstance().token.await()
        val docId = token.take(64).replace(Regex("[^a-zA-Z0-9_-]"), "_")
        db.collection("vendor_push_tokens")
            .document(user.uid)
            .collection("tokens")
            .document(docId)
            .set(
                mapOf(
                    "token" to token,
                    "platform" to "android",
                    "updatedAt" to System.currentTimeMillis()
                )
            )
            .await()
        token
    }

    suspend fun signOutAndCleanupToken() {
        val user = auth.currentUser
        if (user != null) {
            runCatching {
                val token = FirebaseMessaging.getInstance().token.await()
                val docId = token.take(64).replace(Regex("[^a-zA-Z0-9_-]"), "_")
                db.collection("vendor_push_tokens")
                    .document(user.uid)
                    .collection("tokens")
                    .document(docId)
                    .delete()
                    .await()
            }
        }
        auth.signOut()
    }

    fun observeOrders(vendorId: String, onUpdate: (List<VendorOrder>) -> Unit, onError: (String) -> Unit): ListenerRegistration {
        return db.collectionGroup("vendor_orders")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, err ->
                if (err != null) {
                    onError(err.message ?: "Failed to listen to orders")
                    return@addSnapshotListener
                }
                val list = snap?.documents.orEmpty().mapNotNull { doc ->
                    val d = doc.data ?: emptyMap()
                    val st = d["status"]?.toString() ?: d["orderStatus"]?.toString() ?: "new"
                    if (st in listOf("awaiting_payment", "payment_expired")) return@mapNotNull null
                    fun itemsOf(field: String) = (d[field] as? List<*>)?.mapNotNull { it as? Map<*, *> }.orEmpty().map { item ->
                        VendorOrderItem(
                            productId = item["productId"]?.toString().orEmpty(),
                            name = item["name"]?.toString().orEmpty(),
                            variant = item["variant"]?.toString(),
                            quantity = (item["quantity"] as? Number)?.toInt() ?: 0,
                            price = (item["price"] as? Number)?.toDouble() ?: 0.0,
                            total = (item["total"] as? Number)?.toDouble() ?: 0.0
                        )
                    }
                    val f = d["fulfilment"] as? Map<*, *>
                    val fulfilment = FulfilmentInfo(
                        name = f?.get("name")?.toString().orEmpty(),
                        phone = f?.get("phone")?.toString().orEmpty(),
                        address = f?.get("address")?.toString().orEmpty(),
                        city = f?.get("city")?.toString().orEmpty(),
                        state = f?.get("state")?.toString().orEmpty(),
                        zip = f?.get("zip")?.toString().orEmpty(),
                        paymentMode = f?.get("paymentMode")?.toString().orEmpty(),
                        codAmountPaise = (f?.get("codAmountPaise") as? Number)?.toLong() ?: 0L
                    )
                    val created = when (val rawTs = d["createdAt"]) {
                        is Timestamp -> rawTs.toDate().time
                        is Number -> rawTs.toLong()
                        else -> 0L
                    }
                    // Same money breakdown as the website: Order → Commission → Courier (EKART) → Payout.
                    val courierMap = d["courier"] as? Map<*, *>
                    val chargesMap = d["courierCharges"] as? Map<*, *>
                    val courierPaise = listOf(
                        d["courierChargePaise"], // total: delivery + return
                        chargesMap?.get("forward"),
                        courierMap?.get("heldPaise"),
                        courierMap?.get("estimatedChargePaise")
                    ).firstNotNullOfOrNull { (it as? Number)?.toLong() } ?: 0L
                    val payable = (d["vendorPayable"] as? Number)?.toDouble() ?: 0.0
                    val netPaise = (d["netPayoutPaise"] as? Number)?.toLong()
                    // A cancelled or refunded order pays nothing, whatever was estimated earlier.
                    val reversed = (d["earnings"] as? Map<*, *>)?.get("state") == "reversed"
                    val net = if (reversed) 0.0 else (d["netPayout"] as? Number)?.toDouble()
                        ?: netPaise?.let { it / 100.0 }
                        ?: payable
                    VendorOrder(
                        orderNumber = d["orderNumber"]?.toString().orEmpty(),
                        commissionPercent = (d["commissionPercent"] as? Number)?.toDouble() ?: 0.0,
                        courierPaise = courierPaise,
                        courierBillableGrams = (courierMap?.get("billableWeightGrams") as? Number)?.toLong() ?: 0L,
                        totalWeightGrams = (d["totalWeightGrams"] as? Number)?.toLong() ?: 0L,
                        suggestedGrams = if (courierMap?.get("weightIncomplete") == true) 0L else (courierMap?.get("estimatedGrams") as? Number)?.toLong() ?: 0L,
                        suggestedBoxCm = (courierMap?.get("suggestedBoxCm") as? Map<*, *>)?.let { box ->
                            listOf("lengthCm", "widthCm", "heightCm").mapNotNull { (box[it] as? Number)?.toInt()?.takeIf { n -> n > 0 } }
                        }?.takeIf { it.size == 3 }.orEmpty(),
                        vendorId = d["vendorId"]?.toString().orEmpty(),
                        status = st,
                        shipmentStatus = d["shipmentStatus"]?.toString() ?: "pending",
                        paymentMethod = d["paymentMethod"]?.toString().orEmpty(),
                        paymentStatus = d["paymentStatus"]?.toString().orEmpty(),
                        subtotal = (d["subtotal"] as? Number)?.toDouble() ?: 0.0,
                        customerPaidPaise = (d["customerPaidPaise"] as? Number)?.toLong(),
                        commissionAmount = (d["commissionAmount"] as? Number)?.toDouble() ?: 0.0,
                        vendorPayable = payable,
                        netPayout = net,
                        courierChargePaise = (d["courierChargePaise"] as? Number)?.toLong() ?: 0L,
                        trackingNumber = d["trackingNumber"]?.toString(),
                        awbNumber = d["awbNumber"]?.toString(),
                        rejectionReason = d["rejectionReason"]?.toString(),
                        createdAtMillis = created,
                        updatedAt = d["updatedAt"]?.toString().orEmpty(),
                        items = itemsOf("items"),
                        rejectedItems = itemsOf("rejectedItems"),
                        fulfilment = fulfilment
                    )
                }.sortedByDescending { it.createdAtMillis }
                onUpdate(list)
            }
    }

    fun observeShipments(vendorId: String, onUpdate: (List<ShipmentRecord>) -> Unit): ListenerRegistration {
        return db.collection("shipments")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents.orEmpty().map { doc ->
                    val d = doc.data ?: emptyMap()
                    ShipmentRecord(
                        id = doc.id,
                        orderNumber = d["orderNumber"]?.toString() ?: d["parentOrderId"]?.toString().orEmpty(),
                        vendorId = d["vendorId"]?.toString().orEmpty(),
                        trackingNumber = d["trackingNumber"]?.toString().orEmpty(),
                        waybill = d["waybill"]?.toString().orEmpty(),
                        status = d["status"]?.toString().orEmpty(),
                        carrier = d["carrier"]?.toString() ?: "ekart",
                        carrierStatus = d["carrierStatus"]?.toString().orEmpty(),
                        labelUrl = d["labelUrl"]?.toString(),
                        lastError = d["lastError"]?.toString().orEmpty(),
                        updatedAt = d["updatedAt"]?.toString().orEmpty()
                    )
                }.sortedByDescending { it.updatedAt }
                onUpdate(list)
            }
    }

    fun observeProducts(vendorId: String, onUpdate: (List<ProductRecord>) -> Unit): ListenerRegistration {
        return db.collection("products")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents.orEmpty().map { doc ->
                    val d = doc.data ?: emptyMap()
                    val stockQty = (d["stockQuantity"] as? Number)?.toInt() ?: 0
                    ProductRecord(
                        id = doc.id,
                        vendorId = d["vendorId"]?.toString().orEmpty(),
                        name = d["name"]?.toString().orEmpty(),
                        category = d["category"]?.toString().orEmpty(),
                        sku = d["sku"]?.toString().orEmpty(),
                        price = (d["price"] as? Number)?.toDouble() ?: 0.0,
                        mrp = (d["mrp"] as? Number)?.toDouble() ?: 0.0,
                        stockQuantity = stockQty,
                        availableQuantity = stockQty,
                        reservedQuantity = 0,
                        stockStatus = d["stockStatus"]?.toString() ?: "In Stock",
                        image = d["image"]?.toString().orEmpty(),
                        active = d["active"] as? Boolean ?: true,
                        approvalStatus = d["approvalStatus"]?.toString() ?: "approved",
                        soldOut = d["soldOut"] as? Boolean ?: false,
                        missing = missingProductDetails(d)
                    )
                }.sortedBy { it.name.lowercase() }
                onUpdate(list)
            }
    }

    private fun missingProductDetails(d: Map<String, Any?>): List<String> {
        val photos = (listOf(d["image"]) + (d["images"] as? List<*>).orEmpty())
            .mapNotNull { it?.toString()?.takeIf(String::isNotBlank) }.toSet().size
        fun number(key: String) = (d[key] as? Number)?.toDouble() ?: 0.0
        return buildList {
            if (photos < 4) add("${4 - photos} more photo${if (4 - photos > 1) "s" else ""}")
            if (d["description"]?.toString().orEmpty().trim().length < 60) add("a fuller description")
            if (number("mrp") <= 0) add("MRP")
            if (listOf("weightGrams", "lengthCm", "widthCm", "heightCm").any { number(it) <= 0 }) add("packed weight and box size")
        }
    }

    fun observeInventory(vendorId: String, onUpdate: (Map<String, Pair<Int, Int>>) -> Unit): ListenerRegistration {
        return db.collection("inventory")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, _ ->
                val map = mutableMapOf<String, Pair<Int, Int>>()
                snap?.documents.orEmpty().forEach { doc ->
                    val d = doc.data ?: emptyMap()
                    val pid = d["productId"]?.toString() ?: doc.id
                    val avail = (d["availableQuantity"] as? Number)?.toInt() ?: 0
                    val res = (d["reservedQuantity"] as? Number)?.toInt() ?: 0
                    map[pid] = avail to res
                }
                onUpdate(map)
            }
    }

    fun observeCatalogSubmissions(vendorId: String, onUpdate: (List<CatalogSubmission>) -> Unit): ListenerRegistration {
        return db.collection("vendor_catalog_submissions")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents.orEmpty().map { doc ->
                    val d = doc.data ?: emptyMap()
                    val rawImages = (d["images"] as? List<*>)?.mapNotNull { it?.toString() }.orEmpty()
                    val rawVariants = (d["variants"] as? List<*>)?.mapNotNull { it?.toString() }.orEmpty()
                    CatalogSubmission(
                        id = doc.id,
                        batchId = d["batchId"]?.toString().orEmpty(),
                        vendorId = d["vendorId"]?.toString().orEmpty(),
                        name = d["name"]?.toString().orEmpty(),
                        description = d["description"]?.toString().orEmpty(),
                        category = d["category"]?.toString().orEmpty(),
                        categoryId = d["categoryId"]?.toString().orEmpty(),
                        originalPrice = (d["originalPrice"] as? Number)?.toDouble() ?: 0.0,
                        mrp = (d["mrp"] as? Number)?.toDouble() ?: 0.0,
                        price = (d["price"] as? Number)?.toDouble() ?: 0.0,
                        image = d["image"]?.toString().orEmpty(),
                        images = rawImages,
                        weight = (d["weight"] as? Number)?.toDouble(),
                        unit = d["unit"]?.toString().orEmpty(),
                        stockQuantity = (d["stockQuantity"] as? Number)?.toInt() ?: 0,
                        variants = rawVariants,
                        status = d["status"]?.toString() ?: "DRAFT",
                        adminFeedback = d["adminFeedback"]?.toString(),
                        submittedAt = d["submittedAt"]?.toString(),
                        updatedAt = d["updatedAt"]?.toString().orEmpty()
                    )
                }.sortedByDescending { it.updatedAt }
                onUpdate(list)
            }
    }

    fun observeNotifications(uid: String, onUpdate: (List<VendorNotification>) -> Unit): ListenerRegistration {
        return db.collection("notifications")
            .whereEqualTo("userId", uid)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents.orEmpty().map { doc ->
                    val d = doc.data ?: emptyMap()
                    VendorNotification(
                        id = doc.id,
                        userId = d["userId"]?.toString().orEmpty(),
                        vendorId = d["vendorId"]?.toString().orEmpty(),
                        type = d["type"]?.toString().orEmpty(),
                        title = d["title"]?.toString().orEmpty(),
                        message = d["message"]?.toString().orEmpty(),
                        orderId = d["orderId"]?.toString(),
                        submissionId = d["submissionId"]?.toString(),
                        productId = d["productId"]?.toString(),
                        settlementId = d["settlementId"]?.toString(),
                        createdAt = d["createdAt"]?.toString().orEmpty(),
                        read = (d["read"] as? Boolean) ?: (d["isRead"] as? Boolean) ?: false
                    )
                }.sortedByDescending { it.createdAt }
                onUpdate(list)
            }
    }

    fun observeWallet(vendorId: String, onUpdate: (WalletSummary) -> Unit): ListenerRegistration {
        return db.collection("vendor_wallets").document(vendorId)
            .addSnapshotListener { snap, _ ->
                val d = snap?.data.orEmpty()
                onUpdate(
                    WalletSummary(
                        availablePaise = (d["available"] as? Number)?.toLong() ?: 0L,
                        pendingPaise = ((d["pendingBalance"] ?: d["pending"]) as? Number)?.toLong() ?: 0L,
                        settlingPaise = (d["settling"] as? Number)?.toLong() ?: 0L,
                        onHoldPaise = (d["onHold"] as? Number)?.toLong() ?: 0L,
                        paidOutPaise = (d["paidOut"] as? Number)?.toLong() ?: 0L,
                        lifetimeGrossPaise = (d["lifetimeGross"] as? Number)?.toLong() ?: 0L,
                        adjustmentDuePaise = (d["adjustmentDue"] as? Number)?.toLong() ?: 0L
                    )
                )
            }
    }

    fun observeSettlements(vendorId: String, onUpdate: (List<SettlementRecord>) -> Unit): ListenerRegistration {
        return db.collection("vendor_settlements")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents.orEmpty().map { doc ->
                    val d = doc.data ?: emptyMap()
                    SettlementRecord(
                        id = doc.id,
                        cycleId = d["cycleId"]?.toString().orEmpty(),
                        amountPaise = (d["amountPaise"] as? Number)?.toLong() ?: 0L,
                        status = d["status"]?.toString().orEmpty(),
                        utr = d["utr"]?.toString(),
                        paidOn = d["paidOn"]?.toString(),
                        orderCount = (d["orderCount"] as? Number)?.toInt() ?: 0,
                        createdAt = d["createdAt"]?.toString().orEmpty()
                    )
                }.sortedByDescending { it.createdAt }
                onUpdate(list)
            }
    }

    fun observeLedger(vendorId: String, onUpdate: (List<LedgerEntry>) -> Unit): ListenerRegistration {
        return db.collection("financial_ledger")
            .whereEqualTo("vendorId", vendorId)
            .addSnapshotListener { snap, _ ->
                // BioCart's own lines (commission) carry the seller's id too; they are not the seller's money.
                val list = snap?.documents.orEmpty().filter { it.getString("account") != "company" }.map { doc ->
                    val d = doc.data ?: emptyMap()
                    LedgerEntry(
                        id = doc.id,
                        entryType = d["entryType"]?.toString().orEmpty(),
                        direction = d["direction"]?.toString().orEmpty(),
                        amountPaise = (d["amountPaise"] as? Number)?.toLong() ?: 0L,
                        orderNumber = d["orderNumber"]?.toString() ?: d["settlementId"]?.toString(),
                        description = d["description"]?.toString().orEmpty(),
                        status = d["status"]?.toString().orEmpty(),
                        createdAt = d["createdAt"]?.toString().orEmpty()
                    )
                }.sortedByDescending { it.createdAt }.take(50)
                onUpdate(list)
            }
    }

    fun observeCategories(onUpdate: (List<CategoryOption>) -> Unit): ListenerRegistration {
        return db.collection("categories")
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents.orEmpty().mapNotNull { doc ->
                    val d = doc.data ?: emptyMap()
                    if (d["active"] == false) return@mapNotNull null
                    val name = d["name"]?.toString().orEmpty()
                    if (name.isBlank()) return@mapNotNull null
                    CategoryOption(
                        id = doc.id,
                        name = name,
                        parentId = d["parentId"]?.toString()
                    )
                }
                if (list.isNotEmpty()) onUpdate(list)
            }
    }

    suspend fun markNotificationRead(notificationId: String) {
        db.collection("notifications").document(notificationId)
            .update(
                mapOf(
                    "read" to true,
                    "isRead" to true,
                    "readAt" to System.currentTimeMillis()
                )
            )
            .await()
    }

    suspend fun updateOrderStatus(orderId: String, vendorId: String, newStatus: String, reason: String? = null, rejectedItems: List<Int> = emptyList()) {
        val payload = hashMapOf<String, Any>(
            "orderId" to orderId,
            "vendorId" to vendorId,
            "newStatus" to newStatus
        )
        if (!reason.isNullOrBlank()) payload["rejectionReason"] = reason.trim()
        // Places of the refused items in the order's item list; the other items are accepted.
        if (rejectedItems.isNotEmpty()) payload["rejectedItems"] = rejectedItems
        functions.getHttpsCallable("updateVendorOrderStatus").call(payload).await()
    }

    suspend fun createEkartShipment(
        orderNumber: String,
        vendorId: String,
        weightGrams: Int,
        lengthCm: Int,
        widthCm: Int,
        heightCm: Int
    ): String {
        val res = functions.getHttpsCallable("createEkartShipment")
            .call(
                hashMapOf(
                    "orderNumber" to orderNumber,
                    "vendorId" to vendorId,
                    "weightGrams" to weightGrams,
                    "lengthCm" to lengthCm,
                    "widthCm" to widthCm,
                    "heightCm" to heightCm
                )
            )
            .await()
        val data = res.data as? Map<*, *>
        return data?.get("waybill")?.toString().orEmpty()
    }

    suspend fun trackEkartShipment(waybill: String): LiveTrackingResult {
        val res = functions.getHttpsCallable("trackEkartShipment")
            .call(hashMapOf("waybill" to waybill))
            .await()
        val d = res.data as? Map<*, *> ?: emptyMap<String, Any>()
        val rawScans = (d["scans"] as? List<*>)?.mapNotNull { it as? Map<*, *> }.orEmpty()
        return LiveTrackingResult(
            waybill = d["waybill"]?.toString() ?: waybill,
            status = d["status"]?.toString().orEmpty(),
            carrierStatus = d["carrierStatus"]?.toString().orEmpty(),
            expectedDeliveryDate = d["expectedDeliveryDate"]?.toString(),
            scans = rawScans.map { s ->
                TrackingScan(
                    status = s["status"]?.toString().orEmpty(),
                    instructions = s["instructions"]?.toString().orEmpty(),
                    location = s["location"]?.toString().orEmpty(),
                    timestamp = s["timestamp"]?.toString().orEmpty()
                )
            }
        )
    }

    suspend fun getEkartLabelUrl(waybill: String): String {
        val res = functions.getHttpsCallable("getEkartLabel")
            .call(hashMapOf("waybill" to waybill))
            .await()
        val d = res.data as? Map<*, *>
        return d?.get("labelUrl")?.toString().orEmpty()
    }

    /** The label file itself (base64), already without the seller's details. */
    suspend fun getEkartLabelPdf(waybill: String): String {
        val res = functions.getHttpsCallable("getEkartLabel")
            .call(hashMapOf("waybill" to waybill, "includePdf" to true))
            .await()
        return (res.data as? Map<*, *>)?.get("pdfBase64")?.toString().orEmpty()
    }

    /** BioCart customer care, as set in Admin → Settings. */
    suspend fun careContact(): `in`.biocart.vendor.print.CareContact {
        val usual = `in`.biocart.vendor.print.CareContact()
        val d = runCatching { db.collection("settings").document("general").get().await() }.getOrNull()
        return `in`.biocart.vendor.print.CareContact(
            phone = d?.getString("contactPhone")?.takeIf { it.isNotBlank() } ?: usual.phone,
            email = d?.getString("contactEmail")?.takeIf { it.isNotBlank() } ?: usual.email
        )
    }

    suspend fun checkPincode(pincode: String): Pair<Boolean, String> {
        val res = functions.getHttpsCallable("checkEkartPincode")
            .call(hashMapOf("pincode" to pincode))
            .await()
        val d = res.data as? Map<*, *> ?: emptyMap<String, Any>()
        val ok = d["serviceable"] as? Boolean ?: false
        val city = listOfNotNull(d["city"]?.toString(), d["state"]?.toString()).joinToString(", ")
        val msg = d["message"]?.toString() ?: if (ok) "Serviceable ($city)" else "Not serviceable"
        return ok to msg
    }

    suspend fun createAccount(email: String, password: String) {
        auth.createUserWithEmailAndPassword(email.trim().lowercase(), password).await()
        runCatching { auth.currentUser?.sendEmailVerification()?.await() }
    }

    suspend fun registerVendorStore(form: OnboardingForm) {
        // A token issued before the email link was tapped still says "not verified": refresh it first.
        auth.currentUser?.reload()?.await()
        auth.currentUser?.getIdToken(true)?.await()
        functions.getHttpsCallable("registerVendorStore").call(
            hashMapOf(
                "source" to "android",
                "firmName" to form.firmName.trim(),
                "ownerName" to form.ownerName.trim(),
                "phone" to form.phone.trim(),
                "addressLine1" to form.addressLine1.trim(),
                "city" to form.city.trim(),
                "state" to form.state.trim(),
                "pinCode" to form.pinCode.trim(),
                "gstin" to form.gstin.trim().uppercase(),
                "udyam" to form.udyam.trim().uppercase(),
                "bank" to hashMapOf(
                    "beneficiaryName" to form.beneficiaryName.trim(),
                    "bankName" to form.bankName.trim(),
                    "accountNumber" to form.accountNumber.trim(),
                    "ifscCode" to form.ifscCode.trim().uppercase(),
                    "accountType" to form.accountType
                )
            )
        ).await()
        // Pick up the new "vendor" role claim straight away.
        auth.currentUser?.getIdToken(true)?.await()
    }

    suspend fun setProductSoldOut(productId: String, soldOut: Boolean) {
        functions.getHttpsCallable("setProductSoldOut")
            .call(hashMapOf("productId" to productId, "soldOut" to soldOut))
            .await()
    }

    suspend fun markAllNotificationsRead(ids: List<String>) {
        ids.chunked(400).forEach { chunk ->
            val batch = db.batch()
            val now = System.currentTimeMillis()
            chunk.forEach { id ->
                batch.update(
                    db.collection("notifications").document(id),
                    mapOf("read" to true, "isRead" to true, "readAt" to now)
                )
            }
            batch.commit().await()
        }
    }

    suspend fun submitBankDetails(vendorId: String, beneficiaryName: String, bankName: String, accountNumber: String, ifsc: String, accountType: String): String {
        val res = functions.getHttpsCallable("submitVendorBankDetails").call(
            hashMapOf(
                "vendorId" to vendorId,
                "settlement" to hashMapOf(
                    "beneficiaryName" to beneficiaryName.trim(),
                    "bankName" to bankName.trim(),
                    "accountNumber" to accountNumber.trim(),
                    "ifscCode" to ifsc.trim().uppercase(),
                    "accountType" to accountType
                )
            )
        ).await()
        val s = (res.data as? Map<*, *>)?.get("settlement") as? Map<*, *>
        return listOf(s?.get("bankName"), s?.get("accountNumberMasked"), s?.get("ifscCode"))
            .mapNotNull { it?.toString()?.takeIf(String::isNotBlank) }.joinToString(" · ")
    }

    /** Pickup address and GSTIN / Udyam: the seller's own fields (allowed by the vendors rules). */
    suspend fun updateBusinessDetails(vendorId: String, line1: String, city: String, state: String, pin: String, gstin: String, udyam: String) {
        val now = java.time.Instant.now().toString()
        val address = mapOf(
            "addressLine1" to line1.trim(), "line1" to line1.trim(), "city" to city.trim(), "state" to state.trim(),
            "pinCode" to pin.trim(), "pincode" to pin.trim(), "country" to "India"
        )
        db.collection("vendors").document(vendorId).update(
            mapOf(
                "addresses.pickupAddress" to address,
                "legal.gstin" to gstin.trim().uppercase(),
                "legal.udyam" to udyam.trim().uppercase(),
                "legal.registrationType" to if (gstin.isNotBlank()) "gstin" else "udyam",
                "updatedAt" to now
            )
        ).await()
    }

    /** Password change for email accounts: re-checks the current password first (Firebase requires a recent sign-in). */
    suspend fun changePassword(current: String, newPassword: String) {
        val user = auth.currentUser ?: error("Not signed in.")
        val email = user.email ?: error("This account has no email address.")
        if (user.providerData.none { it.providerId == "password" }) {
            error("You sign in with Google, so there is no BioCart password to change.")
        }
        user.reauthenticate(com.google.firebase.auth.EmailAuthProvider.getCredential(email, current)).await()
        user.updatePassword(newPassword).await()
    }

    fun signsInWithPassword(): Boolean =
        auth.currentUser?.providerData?.any { it.providerId == "password" } == true

    suspend fun setProductStock(productId: String, stockOnHand: Int) {
        functions.getHttpsCallable("setProductStock")
            .call(hashMapOf("productId" to productId, "stockOnHand" to stockOnHand))
            .await()
    }

    suspend fun uploadCatalogImage(
        context: Context,
        uri: Uri,
        vendorId: String,
        batchId: String,
        submissionId: String
    ): String = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val mime = resolver.getType(uri) ?: "image/jpeg"
        if (mime !in listOf("image/jpeg", "image/png", "image/webp")) {
            error("Choose a JPG, PNG, or WebP image.")
        }
        val bytes = resolver.openInputStream(uri)?.use { it.readBytes() }
            ?: error("Could not read selected image.")
        if (bytes.isEmpty() || bytes.size > 6 * 1024 * 1024) {
            error("Image must be 6 MB or smaller.")
        }
        val ext = when (mime) {
            "image/png" -> "png"
            "image/webp" -> "webp"
            else -> "jpg"
        }
        val dataUrl = "data:$mime;base64,${Base64.encodeToString(bytes, Base64.NO_WRAP)}"
        val res = functions.getHttpsCallable("uploadVendorCatalogAsset")
            .call(
                hashMapOf(
                    "vendorId" to vendorId,
                    "batchId" to batchId,
                    "submissionId" to submissionId,
                    "filename" to "android_${System.currentTimeMillis()}.$ext",
                    "dataUrl" to dataUrl
                )
            )
            .await()
        val data = res.data as? Map<*, *>
        data?.get("path")?.toString() ?: error("Upload did not return an asset path.")
    }

    suspend fun loadPrivateImageBytes(path: String): ByteArray? = withContext(Dispatchers.IO) {
        if (path.isBlank()) return@withContext null
        runCatching {
            storage.reference.child(path).getBytes(7 * 1024 * 1024).await()
        }.getOrElse {
            runCatching {
                val res = functions.getHttpsCallable("getVendorCatalogAsset")
                    .call(hashMapOf("path" to path))
                    .await()
                val dataUrl = (res.data as? Map<*, *>)?.get("dataUrl")?.toString().orEmpty()
                val b64 = dataUrl.substringAfter("base64,", "")
                if (b64.isNotEmpty()) Base64.decode(b64, Base64.DEFAULT) else null
            }.getOrNull()
        }
    }

    suspend fun saveVendorCatalog(
        vendorId: String,
        batchId: String,
        submit: Boolean,
        products: List<CatalogDraftItem>
    ): String {
        val payloadProducts = products.map { p ->
            val variants = p.variants.split(",").map { it.trim() }.filter { it.isNotEmpty() }
            hashMapOf<String, Any?>(
                "id" to p.id,
                "name" to p.name.trim(),
                "description" to p.description.trim(),
                "category" to p.category,
                "categoryId" to p.categoryId,
                "originalPrice" to (p.originalPrice.toDoubleOrNull() ?: ""),
                "mrp" to (p.mrp.toDoubleOrNull() ?: ""),
                "price" to (p.price.toDoubleOrNull() ?: ""),
                "image" to p.imagePath,
                "images" to p.additionalImagePaths,
                "weight" to (p.weight.toDoubleOrNull() ?: ""),
                "unit" to p.unit.trim(),
                "stockQuantity" to (p.stockQuantity.toIntOrNull() ?: 0),
                "variants" to variants
            )
        }
        val res = functions.getHttpsCallable("saveVendorCatalog")
            .call(
                hashMapOf(
                    "vendorId" to vendorId,
                    "batchId" to batchId,
                    "submit" to submit,
                    "products" to payloadProducts
                )
            )
            .await()
        val data = res.data as? Map<*, *>
        return data?.get("batchId")?.toString() ?: batchId
    }

    suspend fun fetchLatestAppRelease(): Result<AppReleaseManifest?> = runCatching {
        val docRef = db.collection("app_releases").document("vendor_android_current")
        val snap = runCatching {
            docRef.get(com.google.firebase.firestore.Source.SERVER).await()
        }.getOrElse {
            docRef.get().await()
        }
        if (!snap.exists()) return@runCatching null
        val d = snap.data.orEmpty()
        val active = d["active"] as? Boolean ?: false
        if (!active) return@runCatching null
        AppReleaseManifest(
            id = d["id"]?.toString() ?: snap.id,
            packageName = d["packageName"]?.toString() ?: "in.biocart.vendor",
            versionName = d["versionName"]?.toString().orEmpty(),
            versionCode = (d["versionCode"] as? Number)?.toLong() ?: 0L,
            minSupportedVersionCode = (d["minSupportedVersionCode"] as? Number)?.toLong() ?: 1L,
            minAndroidVersion = d["minAndroidVersion"]?.toString() ?: "Android 7.0 (API 24)",
            mandatory = d["mandatory"] as? Boolean ?: false,
            active = active,
            releaseNotes = d["releaseNotes"]?.toString().orEmpty(),
            apkStoragePath = d["apkStoragePath"]?.toString().orEmpty(),
            apkDownloadUrl = d["apkDownloadUrl"]?.toString().orEmpty(),
            apkSizeBytes = (d["apkSizeBytes"] as? Number)?.toLong() ?: 0L,
            apkSha256 = d["apkSha256"]?.toString().orEmpty(),
            certSha256 = d["certSha256"]?.toString().orEmpty(),
            publishedAt = d["publishedAt"]?.toString().orEmpty()
        )
    }

    suspend fun updateProfilePreferences(
        vendorId: String,
        phone: String,
        description: String,
        notifyOrders: Boolean,
        notifyLowStock: Boolean,
        notifySettlements: Boolean
    ) {
        db.collection("vendors").document(vendorId)
            .update(
                mapOf(
                    "phone" to phone.trim(),
                    "description" to description.trim(),
                    "notificationPreferences" to mapOf(
                        "orders" to notifyOrders,
                        "lowStock" to notifyLowStock,
                        "settlements" to notifySettlements
                    ),
                    "updatedAt" to java.time.Instant.now().toString()
                )
            )
            .await()
    }
}
