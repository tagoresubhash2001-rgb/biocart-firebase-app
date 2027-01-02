-keepattributes Signature,InnerClasses,EnclosingMethod,*Annotation*
-keep class in.biocart.admin.data.** { *; }
-keep class in.biocart.admin.BioCartAdminApp { *; }
-keepclassmembers class * {
    @com.google.firebase.firestore.PropertyName <fields>;
    @com.google.firebase.firestore.PropertyName <methods>;
}
-keepnames class kotlinx.coroutines.internal.**
-dontwarn java.lang.instrument.**
-dontwarn sun.misc.Unsafe

