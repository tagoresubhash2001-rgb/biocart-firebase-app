package `in`.biocart.vendor.ui

import com.google.firebase.FirebaseNetworkException
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.auth.FirebaseAuthException

/** Plain-language text for sign-in errors (Firebase's own messages are technical). */
fun friendlyAuthError(err: Throwable): String {
    if (err is FirebaseNetworkException) return "No internet connection. Check your mobile data or Wi-Fi and try again."
    if (err is FirebaseTooManyRequestsException) return "Too many attempts. Please wait a few minutes, then try again."
    val code = (err as? FirebaseAuthException)?.errorCode
    if (code != null) return friendlyAuthErrorForCode(code) ?: "Sign-in failed. Please try again."
    return err.message?.takeIf { it.isNotBlank() } ?: "Something went wrong. Please try again."
}

fun friendlyAuthErrorForCode(code: String): String? = when (code) {
    "ERROR_INVALID_CREDENTIAL", "ERROR_WRONG_PASSWORD", "ERROR_USER_NOT_FOUND", "ERROR_INVALID_LOGIN_CREDENTIALS" ->
        "Email or password is incorrect. If your vendor account was created with Google, tap \"Continue with Google\" instead."
    "ERROR_INVALID_EMAIL" -> "That email address does not look right. Please check it."
    "ERROR_USER_DISABLED" -> "This account has been disabled. Please contact BioCart support."
    "ERROR_TOO_MANY_REQUESTS" -> "Too many attempts. Please wait a few minutes, then try again."
    "ERROR_ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL" -> "This email already signs in another way. Try email + password, or contact BioCart support."
    "ERROR_NETWORK_REQUEST_FAILED" -> "No internet connection. Check your mobile data or Wi-Fi and try again."
    else -> null
}
