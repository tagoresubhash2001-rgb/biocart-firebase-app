package `in`.biocart.admin

import android.app.Application
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class BioCartAdminApp : Application() {
    override fun onCreate() {
        super.onCreate()
        if (FirebaseApp.getApps(this).isEmpty()) {
            // Public Firebase client configuration for project "bio-cart" (matches google-services.json).
            val options = FirebaseOptions.Builder()
                .setProjectId("bio-cart")
                .setApplicationId("1:941267141960:android:84745951a149e8e1d61f7d")
                .setApiKey("AIzaSyC9mjm3cX00s6wdHLan7-oFuI3UVRLgO2E")
                .setGcmSenderId("941267141960")
                .setStorageBucket("bio-cart.firebasestorage.app")
                .build()
            FirebaseApp.initializeApp(this, options)
        }
    }
}
