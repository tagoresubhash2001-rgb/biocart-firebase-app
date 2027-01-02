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
    "ERROR_EMAIL_ALREADY_IN_USE" -> "An account with this email already exists. Tap Sign in instead (or Forgot password)."
    "ERROR_WEAK_PASSWORD" -> "Choose a stronger password: at least 8 characters."
    "ERROR_REQUIRES_RECENT_LOGIN" -> "For safety, sign out and sign in again, then change your password."
    "ERROR_INVALID_VERIFICATION_CODE", "ERROR_MISSING_VERIFICATION_CODE" -> "That OTP is not right. Check the SMS and type the 6 digits again."
    "ERROR_SESSION_EXPIRED", "ERROR_INVALID_VERIFICATION_ID" -> "This OTP is too old. Ask for a new one."
    "ERROR_INVALID_PHONE_NUMBER" -> "That mobile number does not look right. Type 10 digits."
    "ERROR_QUOTA_EXCEEDED" -> "Too many OTPs were sent today. Please use Google or email to sign in."
    else -> null
}
