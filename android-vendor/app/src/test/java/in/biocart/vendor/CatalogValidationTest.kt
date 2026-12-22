package `in`.biocart.vendor

import `in`.biocart.vendor.data.AppReleaseManifest
import `in`.biocart.vendor.data.AppUpdateEvaluator
import `in`.biocart.vendor.data.CatalogDraftItem
import `in`.biocart.vendor.data.CatalogValidator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CatalogValidationTest {

    @Test
    fun `rejects missing mandatory fields`() {
        val errs = CatalogValidator.validateProduct(CatalogDraftItem(id = "sub_123456789012"))
        assertTrue(errs.any { it.contains("image", ignoreCase = true) })
        assertTrue(errs.any { it.contains("name", ignoreCase = true) })
        assertTrue(errs.any { it.contains("quantity", ignoreCase = true) })
        assertTrue(errs.any { it.contains("category", ignoreCase = true) })
        assertTrue(errs.any { it.contains("Original Price", ignoreCase = true) })
        // Description is optional now (written automatically when empty)
        assertFalse(errs.any { it.contains("description", ignoreCase = true) })
    }

    @Test
    fun `quantity needs a number and a known unit`() {
        val base = CatalogDraftItem(
            id = "sub_123456789012", name = "Neem Oil", category = "Pest Control", categoryId = "c",
            originalPrice = "200", mrp = "250", price = "220",
            imagePath = "vendor_catalog_submissions/v1/b1/sub_123456789012/img.jpg"
        )
        assertTrue(CatalogValidator.validateProduct(base.copy(weight = "500", unit = "cups")).any { it.contains("quantity", true) })
        assertTrue(CatalogValidator.validateProduct(base.copy(weight = "0", unit = "ml")).any { it.contains("quantity", true) })
        assertTrue(CatalogValidator.validateProduct(base.copy(weight = "500", unit = "ml")).isEmpty())
        assertEquals("L", CatalogValidator.normalizeUnit("Litre"))
        assertEquals("g", CatalogValidator.normalizeUnit("gms"))
        assertEquals("pcs", CatalogValidator.normalizeUnit("Pieces"))
        assertEquals("", CatalogValidator.normalizeUnit("cups"))
    }

    @Test
    fun `sign-in errors are plain language`() {
        val wrong = `in`.biocart.vendor.ui.friendlyAuthErrorForCode("ERROR_INVALID_CREDENTIAL")!!
        assertTrue(wrong.contains("Continue with Google"))
        assertTrue(`in`.biocart.vendor.ui.friendlyAuthErrorForCode("ERROR_USER_DISABLED")!!.contains("disabled"))
        assertEquals(null, `in`.biocart.vendor.ui.friendlyAuthErrorForCode("SOMETHING_ELSE"))
    }

    @Test
    fun `rejects selling price above MRP`() {
        val item = CatalogDraftItem(
            id = "sub_123456789012",
            name = "Neem Cake",
            description = "Cold-pressed neem cake fertilizer",
            category = "Organic Fertilizers",
            categoryId = "cat-fert",
            originalPrice = "250",
            mrp = "300",
            price = "350",
            imagePath = "vendor_catalog_submissions/v1/b1/sub_123456789012/img.jpg"
        )
        val errs = CatalogValidator.validateProduct(item)
        assertTrue(errs.any { it.contains("cannot exceed MRP") })
    }

    @Test
    fun `accepts complete valid catalog item`() {
        val item = CatalogDraftItem(
            id = "sub_123456789012",
            name = "Organic Vermicompost 5kg",
            description = "Enriched earthworm compost for garden beds.",
            category = "Organic Fertilizers",
            categoryId = "cat-fert",
            originalPrice = "220",
            mrp = "299",
            price = "249",
            imagePath = "vendor_catalog_submissions/v1/b1/sub_123456789012/img.jpg",
            stockQuantity = "25",
            weight = "5",
            unit = "kg"
        )
        val errs = CatalogValidator.validateProduct(item)
        assertTrue(errs.isEmpty())
    }

    @Test
    fun `routes notifications to matching channels and screens`() {
        assertEquals("biocart_vendor_orders", CatalogValidator.resolveNotificationChannel("vendor_order_new"))
        assertEquals("biocart_vendor_catalog", CatalogValidator.resolveNotificationChannel("catalog_approved"))
        assertEquals("biocart_vendor_inventory", CatalogValidator.resolveNotificationChannel("vendor_low_stock"))
        assertEquals("biocart_vendor_settlements", CatalogValidator.resolveNotificationChannel("payout_disbursed"))

        assertEquals("order_details/BC-2026-1234", CatalogValidator.resolveNotificationRoute("vendor_order_new", "BC-2026-1234"))
        assertEquals("catalog_history", CatalogValidator.resolveNotificationRoute("catalog_revision_required", null))
        assertEquals("inventory", CatalogValidator.resolveNotificationRoute("vendor_out_of_stock", null))
        assertEquals("wallet", CatalogValidator.resolveNotificationRoute("settlement_ready", null))
    }

    @Test
    fun `evaluates optional and mandatory APK updates and verifies signing certs`() {
        val officialSha = "DCC6:E9F2:81CF:611C:FCCA:D588:FA2E:24A1:EC41:F0D2:8E48:298A:58E7:23B3:7415:FBF1"
        val relOptional = AppReleaseManifest(
            versionName = "1.1.0",
            versionCode = 2,
            minSupportedVersionCode = 1,
            mandatory = false,
            active = true,
            apkDownloadUrl = "https://firebasestorage.googleapis.com/v0/b/bio-cart/o/app.apk",
            certSha256 = officialSha
        )
        assertTrue(AppUpdateEvaluator.isUpdateAvailable(1, relOptional))
        assertFalse(AppUpdateEvaluator.isMandatoryUpdate(1, relOptional))
        assertFalse(AppUpdateEvaluator.isUpdateAvailable(2, relOptional))

        val relMinBump = relOptional.copy(versionCode = 3, minSupportedVersionCode = 2)
        assertTrue(AppUpdateEvaluator.isMandatoryUpdate(1, relMinBump))

        assertTrue(
            AppUpdateEvaluator.doCertificatesMatch(
                listOf("dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1"),
                listOf("dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1"),
                officialSha
            )
        )
        assertFalse(
            AppUpdateEvaluator.doCertificatesMatch(
                listOf("dcc6e9f281cf611cfccad588fa2e24a1ec41f0d28e48298a58e723b37415fbf1"),
                listOf("0000000000000000000000000000000000000000000000000000000000000000"),
                officialSha
            )
        )

        val apkSha = "a".repeat(64)
        assertTrue(AppUpdateEvaluator.doApkChecksumsMatch(apkSha.uppercase(), apkSha))
        assertFalse(AppUpdateEvaluator.doApkChecksumsMatch("b".repeat(64), apkSha))
        assertTrue(AppUpdateEvaluator.doApkChecksumsMatch("anything", ""))
        assertEquals(
            "https://biocart.in/vendor/vendor-app",
            `in`.biocart.vendor.data.AppUpdateManager.resolveOfficialUpdateUrl(relOptional)
        )
    }
}
