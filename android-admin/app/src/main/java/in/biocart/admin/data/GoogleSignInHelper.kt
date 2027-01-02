package `in`.biocart.admin.data

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential

/**
 * "Continue with Google" through Android Credential Manager. Returns the Google ID token that
 * Firebase Auth turns into a session (same account as the admin console on biocart.in).
 * A null token means the person closed the Google sheet (not an error).
 */
object GoogleSignInHelper {
    /** Public web client id of Firebase project bio-cart. */
    private const val WEB_CLIENT_ID = "941267141960-76qj9k57159coe6gjcgbi1cghjelujg3.apps.googleusercontent.com"

    suspend fun requestIdToken(context: Context): Result<String?> {
        val option = GetSignInWithGoogleOption.Builder(WEB_CLIENT_ID).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        return try {
            val response = CredentialManager.create(context).getCredential(context, request)
            val cred = response.credential
            if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                Result.success(GoogleIdTokenCredential.createFrom(cred.data).idToken)
            } else {
                Result.failure(IllegalStateException("Google did not return an account. Please try again."))
            }
        } catch (e: GetCredentialCancellationException) {
            Result.success(null)
        } catch (e: NoCredentialException) {
            Result.failure(IllegalStateException("No Google account found on this phone. Add one in phone Settings → Accounts, or sign in with email + password."))
        } catch (e: GetCredentialException) {
            Result.failure(IllegalStateException("Google sign-in is not available right now (${e.type.substringAfterLast('.')}). Update Google Play services or sign in with email + password."))
        } catch (e: Exception) {
            Result.failure(IllegalStateException("Google sign-in failed. Please try again or use email + password."))
        }
    }
}
