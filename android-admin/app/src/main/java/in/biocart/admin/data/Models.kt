package `in`.biocart.admin.data

data class AdminUser(
    val uid: String = "",
    val name: String = "",
    val email: String = "",
    val role: String = "",
    val status: String = "",
    val staffRoleId: String = "",
    val staffRoleName: String = "",
    val staffRoleActive: Boolean = false,
    val permissions: Map<String, StaffLevel> = emptyMap(),
    val emailVerified: Boolean = false
)

data class VendorSummary(
    val id: String = "",
    val storeName: String = "",
    val ownerName: String = "",
    val email: String = "",
    val phone: String = "",
    val status: String = "",
    val approvalStatus: String = "",
    val lifecycleStatus: String = "",
    val commissionPercent: Double? = null,
    val onboardingFeeStatus: String = "",
    val rejectionReason: String = ""
)

data class OrderSummary(
    val id: String = "",
    val customerName: String = "",
    val phone: String = "",
    val status: String = "",
    val paymentMethod: String = "",
    val paymentStatus: String = "",
    val totalAmount: Double = 0.0,
    val itemCount: Int = 0,
    val createdAt: String = "",
    val address: String = "",
    val lines: List<String> = emptyList()
)

data class CatalogSubmissionSummary(
    val id: String = "",
    val vendorId: String = "",
    val vendorName: String = "",
    val productName: String = "",
    val status: String = "",
    val price: Double = 0.0,
    val submittedAt: String = ""
)

data class ShipmentSummary(
    val id: String = "",
    val orderId: String = "",
    val awb: String = "",
    val status: String = "",
    val courier: String = "EKART",
    val updatedAt: String = ""
)

data class PayoutSummary(
    val id: String = "",
    val vendorId: String = "",
    val vendorName: String = "",
    val amount: Double = 0.0,
    val status: String = "",
    val utr: String = "",
    val createdAt: String = ""
)

data class StaffRoleSummary(
    val id: String = "",
    val name: String = "",
    val description: String = "",
    val active: Boolean = true,
    val permissions: Map<String, String> = emptyMap()
)

data class StaffMemberSummary(
    val uid: String = "",
    val name: String = "",
    val email: String = "",
    val status: String = "",
    val staffRoleName: String = ""
)

data class AuditLogSummary(
    val id: String = "",
    val action: String = "",
    val actor: String = "",
    val resourceType: String = "",
    val resourceId: String = "",
    val createdAt: String = ""
)

data class OnboardingCouponItem(
    val code: String = "",
    val discountType: String = "percent",
    val discountValue: Double = 0.0,
    val active: Boolean = true,
    val validFrom: String = "",
    val validUntil: String = "",
    val usageLimit: Int? = null,
    val usedCount: Int = 0,
    val eligibility: String = "",
    val expired: Boolean = false
)

data class OnboardingFeeConfig(
    val enabled: Boolean = true,
    val amountRupees: Double = 5000.0,
    val currency: String = "INR",
    val label: String = "Vendor Onboarding Fee",
    val description: String = "One-time payment. After this, your approved products go live on BioCart.",
    val coupons: List<OnboardingCouponItem> = emptyList(),
    val updatedAt: String = ""
)

data class StoreSettingsSummary(
    val storeName: String = "BioCart",
    val codEnabled: Boolean = false,
    val freeShippingAbove: Double = 0.0,
    val flatShippingFee: Double = 0.0,
    val minOrderValue: Double = 0.0
)

data class AdminAppReleaseInfo(
    val versionName: String = "",
    val versionCode: Int = 0,
    val releaseNotes: String = "",
    val apkDownloadUrl: String = "",
    val mandatory: Boolean = false,
    val sourceCommit: String = ""
)
