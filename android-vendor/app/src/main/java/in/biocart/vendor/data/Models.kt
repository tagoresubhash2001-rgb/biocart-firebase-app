package `in`.biocart.vendor.data

data class VendorProfile(
    val id: String = "",
    val ownerUid: String = "",
    val storeName: String = "",
    val businessName: String = "",
    val ownerName: String = "",
    val email: String = "",
    val phone: String = "",
    val description: String = "",
    val website: String = "",
    val status: String = "",
    val commissionRate: Double = 0.0,
    val pickupAddressLine1: String = "",
    val pickupCity: String = "",
    val pickupState: String = "",
    val pickupPincode: String = "",
    val gstin: String = "",
    val udyam: String = "",
    val bankMasked: String = "",
    val bankStatus: String = "",
    val rejectionReason: String = "",
    /** "due" when the one-time ₹5,000 onboarding fee is still unpaid. */
    val onboardingFeeStatus: String = "",
    val ekartPickupAlias: String = "",
    val notifyOrders: Boolean = true,
    val notifyLowStock: Boolean = true,
    val notifySettlements: Boolean = true
)

/** Signed in, but no seller store yet (or it was not approved): show the "Register your store" form. */
class NeedsOnboardingException(val rejectionReason: String = "") :
    Exception("Register your seller store to continue.")

data class OnboardingForm(
    val firmName: String = "",
    val ownerName: String = "",
    val phone: String = "",
    val addressLine1: String = "",
    val city: String = "",
    val state: String = "",
    val pinCode: String = "",
    val gstin: String = "",
    val udyam: String = "",
    val beneficiaryName: String = "",
    val bankName: String = "",
    val accountNumber: String = "",
    val confirmAccountNumber: String = "",
    val ifscCode: String = "",
    val accountType: String = "current"
) {
    /** Same checks as the server (functions/src/vendorOnboarding.ts), so mistakes show before sending. */
    fun problems(): List<String> = buildList {
        if (firmName.trim().length < 2) add("Enter your firm / business name.")
        if (ownerName.trim().length < 2) add("Enter the owner's name.")
        val digits = phone.filter(Char::isDigit).let { if (it.length == 12 && it.startsWith("91")) it.drop(2) else it }
        if (!Regex("^[6-9]\\d{9}$").matches(digits)) add("Enter a 10-digit Indian mobile number.")
        if (addressLine1.trim().length < 5 || city.isBlank() || state.isBlank()) add("Enter the full pickup address: address line, city and state.")
        if (!Regex("^[1-9]\\d{5}$").matches(pinCode.trim())) add("Enter a valid 6-digit pickup PIN code.")
        val g = gstin.trim().uppercase()
        if (g.isNotEmpty() && !Regex("^\\d{2}[A-Z]{5}\\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$").matches(g)) add("GSTIN looks wrong (15 characters, like 36ABCDE1234F1Z5). Leave it empty if you have no GST.")
        if (g.isEmpty() && !Regex("^UDYAM-[A-Z]{2}-\\d{2}-\\d{7}$").matches(udyam.trim().uppercase())) add("Without a GSTIN, enter your Udyam number, like UDYAM-TS-02-0012345.")
        if (beneficiaryName.isBlank() || bankName.isBlank()) add("Enter the account holder name and bank name.")
        if (!Regex("^\\d{9,18}$").matches(accountNumber.trim())) add("Account number must be 9 to 18 digits.")
        else if (accountNumber.trim() != confirmAccountNumber.trim()) add("The two account numbers do not match.")
        if (!Regex("^[A-Z]{4}0[A-Z0-9]{6}$").matches(ifscCode.trim().uppercase())) add("IFSC must be 11 characters, like SBIN0001234.")
    }
}

data class VendorOrderItem(
    val productId: String = "",
    val name: String = "",
    val variant: String? = null,
    val quantity: Int = 0,
    val price: Double = 0.0,
    val total: Double = 0.0
)

data class FulfilmentInfo(
    val name: String = "",
    val phone: String = "",
    val address: String = "",
    val city: String = "",
    val state: String = "",
    val zip: String = "",
    val paymentMode: String = "",
    val codAmountPaise: Long = 0L
)

data class VendorOrder(
    val orderNumber: String = "",
    val commissionPercent: Double = 0.0,
    val courierPaise: Long = 0L,
    val courierBillableGrams: Long = 0L,
    val totalWeightGrams: Long = 0L,
    /** Packed weight worked out from the products; 0 when a product has no weight on record. */
    val suggestedGrams: Long = 0L,
    /** Length, width, height in cm; empty when a product has no box size on record. */
    val suggestedBoxCm: List<Int> = emptyList(),
    val vendorId: String = "",
    val status: String = "new",
    val shipmentStatus: String = "pending",
    val paymentMethod: String = "",
    val paymentStatus: String = "",
    val subtotal: Double = 0.0,
    /** What the customer paid for these items after coupons; null on old orders. */
    val customerPaidPaise: Long? = null,
    val commissionAmount: Double = 0.0,
    val vendorPayable: Double = 0.0,
    val netPayout: Double = 0.0,
    val courierChargePaise: Long = 0L,
    val trackingNumber: String? = null,
    val awbNumber: String? = null,
    val rejectionReason: String? = null,
    val createdAtMillis: Long = 0L,
    val updatedAt: String = "",
    val items: List<VendorOrderItem> = emptyList(),
    /** Items the seller could not supply; the customer got their money back. */
    val rejectedItems: List<VendorOrderItem> = emptyList(),
    val fulfilment: FulfilmentInfo = FulfilmentInfo()
)

data class ShipmentRecord(
    val id: String = "",
    val orderNumber: String = "",
    val vendorId: String = "",
    val trackingNumber: String = "",
    val waybill: String = "",
    val status: String = "",
    val carrier: String = "ekart",
    val carrierStatus: String = "",
    val labelUrl: String? = null,
    val lastError: String = "",
    val updatedAt: String = ""
)

data class TrackingScan(
    val status: String = "",
    val instructions: String = "",
    val location: String = "",
    val timestamp: String = ""
)

data class LiveTrackingResult(
    val waybill: String = "",
    val status: String = "",
    val carrierStatus: String = "",
    val expectedDeliveryDate: String? = null,
    val scans: List<TrackingScan> = emptyList()
)

data class ProductRecord(
    val id: String = "",
    val vendorId: String = "",
    val name: String = "",
    val category: String = "",
    val sku: String = "",
    val price: Double = 0.0,
    val mrp: Double = 0.0,
    val stockQuantity: Int = 0,
    val availableQuantity: Int = 0,
    val reservedQuantity: Int = 0,
    val stockStatus: String = "In Stock",
    val image: String = "",
    val active: Boolean = true,
    val approvalStatus: String = "approved",
    val soldOut: Boolean = false,
    val hasInventoryRecord: Boolean = false,
    /** What this product still lacks (photos, description, MRP, packed size); the same list as the website. */
    val missing: List<String> = emptyList()
) {
    /** One rule everywhere (same as the server): sold out switch → out of stock → low at 10 or fewer → in stock. */
    val liveStatus: String
        get() = when {
            soldOut -> "Sold out"
            availableQuantity <= 0 -> "Out of Stock"
            availableQuantity <= LOW_STOCK_AT -> "Low Stock"
            else -> "In Stock"
        }
    val isLowStock: Boolean get() = !soldOut && availableQuantity in 1..LOW_STOCK_AT

    companion object {
        const val LOW_STOCK_AT = 10
    }
}

data class CatalogDraftItem(
    val id: String,
    val name: String = "",
    val description: String = "",
    val category: String = "",
    val categoryId: String = "",
    val originalPrice: String = "",
    val mrp: String = "",
    val price: String = "",
    val imagePath: String = "",
    val additionalImagePaths: List<String> = emptyList(),
    val weight: String = "",
    val unit: String = "",
    val stockQuantity: String = "",
    val variants: String = "",
    val isUploadingImage: Boolean = false
)

data class CatalogSubmission(
    val id: String = "",
    val batchId: String = "",
    val vendorId: String = "",
    val name: String = "",
    val description: String = "",
    val category: String = "",
    val categoryId: String = "",
    val originalPrice: Double = 0.0,
    val mrp: Double = 0.0,
    val price: Double = 0.0,
    val image: String = "",
    val images: List<String> = emptyList(),
    val weight: Double? = null,
    val unit: String = "",
    val stockQuantity: Int = 0,
    val variants: List<String> = emptyList(),
    val status: String = "PENDING_REVIEW",
    val adminFeedback: String? = null,
    val submittedAt: String? = null,
    val updatedAt: String = ""
)

data class VendorNotification(
    val id: String = "",
    val userId: String = "",
    val vendorId: String = "",
    val type: String = "",
    val title: String = "",
    val message: String = "",
    val orderId: String? = null,
    val submissionId: String? = null,
    val productId: String? = null,
    val settlementId: String? = null,
    val createdAt: String = "",
    val read: Boolean = false
)

data class WalletSummary(
    val availablePaise: Long = 0L,
    val pendingPaise: Long = 0L,
    val settlingPaise: Long = 0L,
    val onHoldPaise: Long = 0L,
    val paidOutPaise: Long = 0L,
    val lifetimeGrossPaise: Long = 0L,
    val adjustmentDuePaise: Long = 0L
)

data class SettlementRecord(
    val id: String = "",
    val cycleId: String = "",
    val amountPaise: Long = 0L,
    val status: String = "",
    val utr: String? = null,
    val paidOn: String? = null,
    val orderCount: Int = 0,
    val createdAt: String = ""
)

data class LedgerEntry(
    val id: String = "",
    val entryType: String = "",
    val direction: String = "",
    val amountPaise: Long = 0L,
    val orderNumber: String? = null,
    val description: String = "",
    val status: String = "",
    val createdAt: String = ""
)

data class CategoryOption(
    val id: String,
    val name: String,
    val parentId: String? = null
)

data class AppReleaseManifest(
    val id: String = "",
    val packageName: String = "in.biocart.vendor",
    val versionName: String = "",
    val versionCode: Long = 0L,
    val minSupportedVersionCode: Long = 1L,
    val minAndroidVersion: String = "Android 7.0 (API 24)",
    val mandatory: Boolean = false,
    val active: Boolean = true,
    val releaseNotes: String = "",
    val apkStoragePath: String = "",
    val apkDownloadUrl: String = "",
    val apkSizeBytes: Long = 0L,
    val apkSha256: String = "",
    val certSha256: String = "",
    val publishedAt: String = ""
)

enum class AppUpdateStage {
    IDLE,
    CHECKING,
    UP_TO_DATE,
    UPDATE_AVAILABLE,
    FAILED
}

data class AppUpdateState(
    val stage: AppUpdateStage = AppUpdateStage.IDLE,
    val installedVersionName: String = "1.0.4",
    val installedVersionCode: Long = 5L,
    val latestRelease: AppReleaseManifest? = null,
    val isMandatory: Boolean = false,
    val dismissedOptional: Boolean = false,
    val errorMessage: String? = null
)

object AppUpdateEvaluator {
    fun normalizeSha256(raw: String): String =
        raw.replace(Regex("[^a-fA-F0-9]"), "").lowercase()

    fun isUpdateAvailable(installedVersionCode: Long, release: AppReleaseManifest?): Boolean {
        if (release == null || !release.active) return false
        return release.versionCode > installedVersionCode && release.apkDownloadUrl.isNotBlank()
    }

    fun isMandatoryUpdate(installedVersionCode: Long, release: AppReleaseManifest?): Boolean {
        if (!isUpdateAvailable(installedVersionCode, release) || release == null) return false
        return release.mandatory || installedVersionCode < release.minSupportedVersionCode
    }

    fun doCertificatesMatch(
        installedSignersSha256: List<String>,
        archiveSignersSha256: List<String>,
        manifestCertSha256: String
    ): Boolean {
        val archiveNorm = archiveSignersSha256.map(::normalizeSha256).filter { it.length == 64 }.toSet()
        if (archiveNorm.isEmpty()) return false
        val installedNorm = installedSignersSha256.map(::normalizeSha256).filter { it.length == 64 }.toSet()
        if (installedNorm.isNotEmpty() && archiveNorm.intersect(installedNorm).isEmpty()) {
            return false
        }
        val expectedManifest = normalizeSha256(manifestCertSha256)
        if (expectedManifest.length == 64 && !archiveNorm.contains(expectedManifest)) {
            return false
        }
        return true
    }

    fun doApkChecksumsMatch(computedSha256: String, expectedApkSha256: String): Boolean {
        val expected = normalizeSha256(expectedApkSha256)
        if (expected.length != 64) return true
        return normalizeSha256(computedSha256) == expected
    }
}

object CatalogValidator {
    val QUANTITY_UNITS = listOf("g", "kg", "ml", "L", "pcs", "pack")

    /** Same unit names as the website and the server (functions/src/productText.ts). */
    fun normalizeUnit(raw: String): String = when (raw.trim().lowercase().removeSuffix(".")) {
        "g", "gm", "gms", "gram", "grams", "gr" -> "g"
        "kg", "kgs", "kilo", "kilogram", "kilograms" -> "kg"
        "ml", "mls", "millilitre", "milliliter", "millilitres", "milliliters" -> "ml"
        "l", "ltr", "ltrs", "litre", "liter", "litres", "liters" -> "L"
        "pc", "pcs", "piece", "pieces", "nos", "no", "unit", "units", "seeds" -> "pcs"
        "pack", "packs", "packet", "packets", "set", "sets", "box" -> "pack"
        else -> ""
    }

    fun validateProduct(item: CatalogDraftItem): List<String> {
        val errors = mutableListOf<String>()
        if (item.imagePath.isBlank()) errors += "Upload a product image."
        else if (item.additionalImagePaths.isEmpty()) errors += "Add at least 1 more photo (2 minimum, 4 maximum)."
        if (item.name.trim().isEmpty()) errors += "Enter a product name."
        // Description is optional: BioCart writes a short one from the product's facts when it is empty.
        if (item.category.trim().isEmpty()) errors += "Choose a product category."
        val qty = item.weight.toDoubleOrNull()
        if (qty == null || qty <= 0 || normalizeUnit(item.unit).isEmpty()) {
            errors += "Enter the quantity in one pack (e.g. 500) and choose its unit (g, kg, ml, L, pcs or pack)."
        }
        val orig = item.originalPrice.toDoubleOrNull()
        val mrp = item.mrp.toDoubleOrNull()
        val sell = item.price.toDoubleOrNull()
        if (orig == null || orig <= 0 || mrp == null || mrp <= 0 || sell == null || sell <= 0) {
            errors += "Original Price, MRP and BioCart Selling Price must be greater than zero."
        } else if (sell > mrp) {
            errors += "BioCart Selling Price cannot exceed MRP."
        }
        if (item.stockQuantity.isNotBlank()) {
            val stock = item.stockQuantity.toIntOrNull()
            if (stock == null || stock < 0) {
                errors += "Stock Quantity must be a whole number 0 or greater."
            }
        }
        return errors
    }

    fun resolveNotificationChannel(type: String): String {
        return when {
            type.startsWith("catalog_") || type.startsWith("vendor_application_") -> "biocart_vendor_catalog"
            type == "vendor_low_stock" || type == "vendor_out_of_stock" -> "biocart_vendor_inventory"
            type.startsWith("settlement_") || type == "payout_disbursed" -> "biocart_vendor_settlements"
            else -> "biocart_vendor_orders"
        }
    }

    fun resolveNotificationRoute(type: String, orderId: String?): String {
        return when {
            type.startsWith("catalog_") -> "catalog_history"
            type == "vendor_low_stock" || type == "vendor_out_of_stock" -> "inventory"
            type.startsWith("settlement_") || type == "payout_disbursed" -> "wallet"
            !orderId.isNullOrBlank() -> "order_details/$orderId"
            else -> "notifications"
        }
    }
}
