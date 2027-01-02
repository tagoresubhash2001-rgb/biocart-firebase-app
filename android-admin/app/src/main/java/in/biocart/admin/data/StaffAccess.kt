package `in`.biocart.admin.data

/**
 * Mirror of functions/src/staffPermissions.ts & src/utils/staffAccess.ts.
 * Server enforces every check; this class shapes mobile navigation and controls.
 */
enum class StaffLevel(val rank: Int) {
    OFF(0), VIEW(1), EDIT(2), FULL(3);

    companion object {
        fun parse(raw: String?): StaffLevel = when (raw?.lowercase()) {
            "view" -> VIEW
            "edit" -> EDIT
            "full" -> FULL
            else -> OFF
        }
    }
}

object StaffAccess {
    fun isFullAdmin(role: String?): Boolean =
        role == "admin" || role == "super_admin"

    fun isStaff(role: String?): Boolean = role == "staff"

    fun can(
        userRole: String?,
        staffRoleActive: Boolean,
        permissions: Map<String, StaffLevel>,
        module: String,
        need: StaffLevel = StaffLevel.VIEW
    ): Boolean {
        if (isFullAdmin(userRole)) return true
        if (!isStaff(userRole) || !staffRoleActive) return false
        val have = permissions[module] ?: StaffLevel.OFF
        return have.rank >= need.rank
    }

    fun canOpenSection(
        section: AdminNavSection,
        userRole: String?,
        staffRoleActive: Boolean,
        permissions: Map<String, StaffLevel>
    ): Boolean {
        if (isFullAdmin(userRole)) return true
        if (!isStaff(userRole) || !staffRoleActive) return false
        return when (section) {
            AdminNavSection.DASHBOARD -> true
            AdminNavSection.VENDORS -> can(userRole, staffRoleActive, permissions, "vendors", StaffLevel.VIEW)
            AdminNavSection.APPROVALS -> can(userRole, staffRoleActive, permissions, "approvals", StaffLevel.VIEW)
            AdminNavSection.ORDERS -> can(userRole, staffRoleActive, permissions, "orders", StaffLevel.VIEW)
            AdminNavSection.SHIPMENTS -> can(userRole, staffRoleActive, permissions, "shipments", StaffLevel.VIEW)
            AdminNavSection.PAYOUTS -> can(userRole, staffRoleActive, permissions, "finance", StaffLevel.VIEW)
            AdminNavSection.ADMIN_APK -> true
            // Admin-only sections: never accessible to staff roles.
            AdminNavSection.PAYMENT_SETTINGS,
            AdminNavSection.STAFF,
            AdminNavSection.SETTINGS,
            AdminNavSection.AUDIT_LOGS -> false
        }
    }
}

enum class AdminNavSection(val label: String) {
    DASHBOARD("Dashboard"),
    ORDERS("Orders"),
    VENDORS("Vendors"),
    APPROVALS("Catalog Approvals"),
    SHIPMENTS("Shipments"),
    PAYOUTS("Payouts"),
    PAYMENT_SETTINGS("Payment Settings"),
    STAFF("Staff & Roles"),
    SETTINGS("Store Settings"),
    AUDIT_LOGS("Audit Logs"),
    ADMIN_APK("Admin App")
}
