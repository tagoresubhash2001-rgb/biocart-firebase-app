import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, collection, query, where, limit, getDocs } from 'firebase/firestore';
import { db } from '../config/firebase';
import { UserProfile, UserRole } from '../types/backend';
import { AuthService, ConfirmationResult } from '../services/AuthService';
import { UserService } from '../services/UserService';
import { allocateNextCustomerId, ensureCustomerIdForProfile, isValidCustomerId } from '../services/CustomerIdService';
import { useLoading } from './LoadingContext';
import { useNotification } from './NotificationContext';
import { normalizeError } from '../utils/errors';
import {
  resolveUserRole,
  resolveVendorLifecycle,
  opensAdminConsole,
  canVendorSell,
  PortalIntent,
  VendorLifecycleStatus,
} from '../utils/authz';

export type { ConfirmationResult, PortalIntent, VendorLifecycleStatus };

export interface AuthConflictState {
  status: 'conflict' | 'unauthorized_admin';
  message: string;
  conflictRole?: string;
  reason?: string;
}

interface AuthContextType {
  firebaseUser: FirebaseUser | null;
  userProfile: UserProfile | null;
  vendorProfile: any | null;
  vendorLifecycle: VendorLifecycleStatus;
  canSell: boolean;
  authConflict: AuthConflictState | null;
  portalIntent: PortalIntent;
  setPortalIntent: (intent: PortalIntent) => void;
  clearAuthConflict: () => void;
  isAuthenticated: boolean;
  isAuthenticating: boolean;
  userRole: UserRole;
  loginWithEmail: (email: string, password: string, intent?: PortalIntent) => Promise<void>;
  registerWithEmail: (email: string, password: string, name: string, phoneNumber?: string, location?: string, intent?: PortalIntent) => Promise<void>;
  loginWithGoogle: (intent?: PortalIntent) => Promise<void>;
  sendPhoneOtp: (phoneNumber: string, containerId?: string) => Promise<ConfirmationResult>;
  verifyPhoneOtp: (confirmation: ConfirmationResult, otpCode: string, intent?: PortalIntent) => Promise<void>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  sendEmailVerification: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  hasRole: (allowedRoles: UserRole[]) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [vendorProfile, setVendorProfile] = useState<any | null>(null);
  const [explicitLifecycle, setExplicitLifecycle] = useState<VendorLifecycleStatus | null>(null);
  const [authConflict, setAuthConflict] = useState<AuthConflictState | null>(null);
  const [portalIntent, setPortalIntentState] = useState<PortalIntent>(() => AuthService.getStoredPortalIntent());
  const [isAuthenticating, setIsAuthenticating] = useState(true);
  const inFlightProvisionRef = useRef<Map<string, Promise<UserProfile | null>>>(new Map());

  const { startLoading, stopLoading } = useLoading();
  const { showNotification } = useNotification();

  const setPortalIntent = useCallback((intent: PortalIntent) => {
    AuthService.setStoredPortalIntent(intent);
    setPortalIntentState(intent);
  }, []);

  const clearAuthConflict = useCallback(() => {
    setAuthConflict(null);
  }, []);

  const userRole = useMemo<UserRole>(() => {
    return resolveUserRole(userProfile, {
      emailVerified: firebaseUser?.emailVerified === true,
      phoneNumber: firebaseUser?.phoneNumber || null,
    });
  }, [userProfile, firebaseUser]);

  const vendorLifecycle = useMemo<VendorLifecycleStatus>(() => {
    if (explicitLifecycle && explicitLifecycle !== 'NONE') return explicitLifecycle;
    return resolveVendorLifecycle(vendorProfile, userProfile);
  }, [explicitLifecycle, vendorProfile, userProfile]);

  const canSell = useMemo<boolean>(() => {
    return canVendorSell(vendorLifecycle, userProfile);
  }, [vendorLifecycle, userProfile]);

  const isAuthenticated = useMemo<boolean>(() => {
    return !!firebaseUser;
  }, [firebaseUser]);

  const updateAndCacheProfile = useCallback((profile: UserProfile | null, vendor: any | null = null, lifecycle: VendorLifecycleStatus | null = null) => {
    setUserProfile(profile);
    setVendorProfile(vendor);
    setExplicitLifecycle(lifecycle);
    try {
      localStorage.removeItem('biocart_cached_user_profile');
    } catch { /* ignore */ }
  }, []);

  // Check for redirect result on app load
  useEffect(() => {
    AuthService.checkRedirectResult()
      .then((user) => {
        if (user) {
          showNotification('Signed in with Google successfully', 'success');
        }
      })
      .catch((err) => {
        const norm = normalizeError(err);
        if (norm.code !== 'auth/popup-closed-by-user' && norm.code !== 'auth/cancelled-popup-request') {
          showNotification(norm.message, 'error');
        }
      });
  }, [showNotification]);

  /**
   * Authoritative identity & role resolution:
   * - Deduplicates concurrent calls per (uid, portalIntent) so auth listener and explicit sign-in share one resolution.
   * - Fast-paths already-provisioned users via Firestore reads (avoiding redundant Cloud Function cold-starts on navigation/reload),
   *   while calling backend `resolveAuthenticatedIdentity` for new users, cross-UID conflict checks, missing vendor stores, and admin elevation.
   */
  const provisionOrFetchProfile = useCallback((user: FirebaseUser, intentOverride?: PortalIntent): Promise<UserProfile | null> => {
    const activeIntent = intentOverride || AuthService.getStoredPortalIntent();
    const key = `${user.uid}:${activeIntent}`;
    const existingFlight = inFlightProvisionRef.current.get(key);
    if (existingFlight) {
      return existingFlight;
    }

    const run = (async (): Promise<UserProfile | null> => {
      await AuthService.waitPendingRegistration();

      const userEmail = user.email?.toLowerCase();
      const isAuthorizedAdmin = user.emailVerified && (
        userEmail === 'sinfoxmedia@gmail.com' || userEmail === 'tagoresubhash2001@gmail.com'
      );

      // Fast-path existing provisioned identities directly from Firestore (~10ms)
      try {
        const fastExisting = await UserService.getUserProfile(user.uid);
        if (fastExisting) {
          const role = String(fastExisting.role || 'customer');
          if (isAuthorizedAdmin && role !== 'super_admin' && role !== 'admin') {
            // Needs backend elevation via resolveAuthenticatedIdentity below
          } else if (activeIntent === 'admin' && !opensAdminConsole(role)) {
            setAuthConflict({
              status: 'unauthorized_admin',
              message: 'This account does not have BioCart Administrator privileges.',
            });
            updateAndCacheProfile(null, null, null);
            return null;
          } else if (opensAdminConsole(role)) {
            setAuthConflict(null);
            updateAndCacheProfile(fastExisting, null, 'NONE');
            return fastExisting;
          } else if (role === 'vendor') {
            let vData: any = null;
            const targetVendorId = fastExisting.vendorId || user.uid;
            const directSnap = await getDoc(doc(db, 'vendors', targetVendorId)).catch(() => null);
            if (directSnap && directSnap.exists()) {
              vData = { id: directSnap.id, ...directSnap.data() };
            } else {
              const ownerSnap = await getDocs(
                query(collection(db, 'vendors'), where('ownerUid', '==', user.uid), limit(1))
              ).catch(() => null);
              if (ownerSnap && !ownerSnap.empty) {
                const firstDoc = ownerSnap.docs[0];
                vData = { id: firstDoc.id, ...firstDoc.data() };
              }
            }
            if (vData) {
              const lifecycle = resolveVendorLifecycle(vData, fastExisting);
              setAuthConflict(null);
              updateAndCacheProfile(fastExisting, vData, lifecycle);
              return fastExisting;
            }
            // Fall through to backend callable if vendor doc needs reconciliation
          } else if (role === 'customer' && activeIntent !== 'vendor' && isValidCustomerId(fastExisting.customerId)) {
            // (On the vendor portal a shopper falls through to the server, which makes them a seller applicant.)
            setAuthConflict(null);
            updateAndCacheProfile(fastExisting, null, 'NONE');
            return fastExisting;
          }
        }
      } catch (fastErr) {
        console.warn('[AuthContext] fast Firestore profile read skipped:', fastErr);
      }

      try {
        const resolved = await AuthService.resolveAuthenticatedIdentity(activeIntent);
        if (resolved.status === 'conflict') {
          setAuthConflict({
            status: 'conflict',
            conflictRole: resolved.conflictRole,
            reason: resolved.reason,
            message: resolved.message || 'An account already exists with this email or mobile number under another sign-in method.',
          });
          updateAndCacheProfile(null, null, null);
          return null;
        }
        if (resolved.status === 'unauthorized_admin') {
          setAuthConflict({
            status: 'unauthorized_admin',
            message: resolved.message || 'This account does not have BioCart Administrator privileges.',
          });
          updateAndCacheProfile(null, null, null);
          return null;
        }

        setAuthConflict(null);
        const profile = resolved.profile || null;
        const vendor = resolved.vendor || null;
        const lifecycle = resolved.lifecycleStatus || resolveVendorLifecycle(vendor, profile);
        updateAndCacheProfile(profile, vendor, lifecycle);
        if (resolved.created) {
          await user.getIdToken(true).catch(() => undefined);
        }
        return profile;
      } catch (callableErr: any) {
        // Fallback ONLY if callable unreachable
        console.warn('[AuthContext] resolveAuthenticatedIdentity fallback lookup:', callableErr?.message || callableErr);

        const existing = await UserService.getUserProfile(user.uid);
        if (existing) {
          let currentProfile = existing;
          if (isAuthorizedAdmin && currentProfile.role !== 'super_admin' && currentProfile.role !== 'admin') {
            try {
              await AuthService.provisionVerifiedOwner();
              const elevated = await UserService.getUserProfile(user.uid);
              if (elevated) currentProfile = elevated;
            } catch (elevErr) {
              console.warn('Admin elevation failed:', elevErr);
            }
          }
          if (currentProfile.role === 'customer' && !isValidCustomerId(currentProfile.customerId)) {
            try {
              currentProfile = await ensureCustomerIdForProfile(currentProfile);
            } catch { /* ignore */ }
          }
          updateAndCacheProfile(currentProfile, null, null);
          setAuthConflict(null);
          return currentProfile;
        }

        if (isAuthorizedAdmin) {
          await AuthService.provisionVerifiedOwner();
          const ownerProfile = await UserService.getUserProfile(user.uid);
          if (ownerProfile) {
            updateAndCacheProfile(ownerProfile, null, null);
            setAuthConflict(null);
            return ownerProfile;
          }
        }

        if (activeIntent === 'admin') {
          setAuthConflict({
            status: 'unauthorized_admin',
            message: 'This account does not have BioCart Administrator privileges.',
          });
          updateAndCacheProfile(null, null, null);
          return null;
        }

        if (activeIntent === 'vendor') {
          throw new Error('Unable to register or resolve vendor identity right now. Please retry.');
        }

        let allocatedCustomerId: string | undefined;
        try {
          allocatedCustomerId = await allocateNextCustomerId(new Date());
        } catch { /* ignore */ }

        const newProfile: UserProfile = {
          uid: user.uid,
          email: user.email || '',
          name: (user.displayName && user.displayName.trim().length >= 2)
            ? user.displayName.trim()
            : (user.email ? user.email.split('@')[0] : 'BioCart Customer'),
          role: 'customer',
          status: 'active',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastLoginAt: new Date().toISOString(),
        };
        if (allocatedCustomerId) newProfile.customerId = allocatedCustomerId;
        if (user.phoneNumber) {
          newProfile.phoneNumber = user.phoneNumber;
          newProfile.phone = user.phoneNumber;
        }
        if (user.photoURL) newProfile.photoURL = user.photoURL;
        await UserService.saveProfile(newProfile);
        updateAndCacheProfile(newProfile, null, null);
        setAuthConflict(null);
        return newProfile;
      }
    })().finally(() => {
      inFlightProvisionRef.current.delete(key);
    });

    inFlightProvisionRef.current.set(key, run);
    return run;
  }, [updateAndCacheProfile]);

  const refreshProfile = useCallback(async () => {
    if (!firebaseUser) {
      updateAndCacheProfile(null, null, null);
      setAuthConflict(null);
      return;
    }
    try {
      await firebaseUser.reload().catch(() => undefined);
      await firebaseUser.getIdToken(true).catch(() => undefined);
      await provisionOrFetchProfile(firebaseUser);
    } catch (error) {
      console.error('Failed to sync user profile:', error);
      updateAndCacheProfile(null, null, null);
      showNotification('Unable to sync profile. Check network connection.', 'warning');
    }
  }, [firebaseUser, provisionOrFetchProfile, updateAndCacheProfile, showNotification]);

  useEffect(() => {
    const unsubscribe = AuthService.onAuthStateChanged(async (user) => {
      setIsAuthenticating(true);
      setFirebaseUser(user);

      if (user) {
        try {
          if (user.email?.toLowerCase() === 'sinfoxmedia@gmail.com') {
            await user.reload().catch(() => undefined);
          }
          await provisionOrFetchProfile(user);
        } catch (error) {
          console.error('Error in session provisioning:', error);
          updateAndCacheProfile(null, null, null);
          showNotification('Unable to verify your account profile. Please retry.', 'warning');
        }
      } else {
        updateAndCacheProfile(null, null, null);
        setAuthConflict(null);
      }
      setIsAuthenticating(false);
    });

    return () => unsubscribe();
  }, [provisionOrFetchProfile, updateAndCacheProfile, showNotification]);

  const loginWithEmail = useCallback(async (email: string, password: string, intent?: PortalIntent) => {
    if (intent) setPortalIntent(intent);
    startLoading('Verifying credentials...');
    try {
      const user = await AuthService.login(email, password);
      const effectiveIntent = intent || AuthService.getStoredPortalIntent();
      await provisionOrFetchProfile(user, effectiveIntent);
      if (user.emailVerified) {
        showNotification('Signed in successfully', 'success');
      } else {
        showNotification('Signed in. Please verify your email from the verification link sent to your inbox.', 'info');
      }
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification, setPortalIntent, provisionOrFetchProfile]);

  const registerWithEmail = useCallback(async (
    email: string,
    password: string,
    name: string,
    phoneNumber?: string,
    location?: string,
    intent?: PortalIntent
  ) => {
    const effectiveIntent: PortalIntent = intent === 'vendor' ? 'vendor' : (intent || AuthService.getStoredPortalIntent());
    const safeIntent: PortalIntent = effectiveIntent === 'vendor' ? 'vendor' : 'customer';
    setPortalIntent(safeIntent);
    startLoading('Creating secure account...');
    try {
      const user = await AuthService.register(email, password, name, phoneNumber, location, safeIntent);
      await provisionOrFetchProfile(user, safeIntent);
      showNotification(
        safeIntent === 'vendor'
          ? 'Vendor account created! Verify your email and complete your onboarding details.'
          : 'Account created! Check your email for the verification link.',
        'success'
      );
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification, setPortalIntent, provisionOrFetchProfile]);

  const loginWithGoogle = useCallback(async (intent?: PortalIntent) => {
    if (intent) setPortalIntent(intent);
    startLoading('Connecting to Google...');
    try {
      const user = await AuthService.loginWithGoogle();
      if (user) {
        await provisionOrFetchProfile(user, intent || AuthService.getStoredPortalIntent());
        showNotification('Google Sign-In completed successfully', 'success');
      }
    } catch (err: any) {
      const norm = normalizeError(err);
      if (norm.code !== 'auth/popup-closed-by-user' && norm.code !== 'auth/cancelled-popup-request') {
        showNotification(norm.message, 'error');
      }
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification, provisionOrFetchProfile, setPortalIntent]);

  const sendPhoneOtp = useCallback(async (phoneNumber: string, containerId: string = 'recaptcha-container'): Promise<ConfirmationResult> => {
    startLoading('Sending verification code via SMS...');
    try {
      const confirmation = await AuthService.sendPhoneOtp(phoneNumber, containerId);
      showNotification('Verification code sent via SMS', 'success');
      return confirmation;
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification]);

  const verifyPhoneOtp = useCallback(async (confirmation: ConfirmationResult, otpCode: string, intent?: PortalIntent): Promise<void> => {
    if (intent) setPortalIntent(intent);
    startLoading('Verifying code...');
    try {
      const user = await AuthService.verifyPhoneOtp(confirmation, otpCode);
      await provisionOrFetchProfile(user, intent || AuthService.getStoredPortalIntent());
      showNotification('Phone verification successful!', 'success');
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification, setPortalIntent, provisionOrFetchProfile]);

  const logout = useCallback(async () => {
    startLoading('Logging out securely...');
    try {
      await AuthService.logout();
      AuthService.clearStoredPortalIntent();
      setPortalIntentState('customer');
      setAuthConflict(null);
      updateAndCacheProfile(null, null, null);
      showNotification('Logged out successfully', 'info');
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification, updateAndCacheProfile]);

  const resetPassword = useCallback(async (email: string) => {
    startLoading('Sending reset link...');
    try {
      await AuthService.resetPassword(email);
      showNotification('If this email has a BioCart password, a reset link is on its way from noreply@bio-cart.firebaseapp.com (check Spam too). Accounts created with Google have no password — use "Continue with Google".', 'success');
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification]);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    startLoading('Updating password securely...');
    try {
      await AuthService.changePassword(currentPassword, newPassword);
      showNotification('Password updated successfully', 'success');
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification]);

  const sendEmailVerification = useCallback(async () => {
    startLoading('Sending verification email...');
    try {
      await AuthService.sendVerification();
      showNotification('Verification email has been dispatched', 'success');
    } catch (err: any) {
      const norm = normalizeError(err);
      showNotification(norm.message, 'error');
      throw norm;
    } finally {
      stopLoading();
    }
  }, [startLoading, stopLoading, showNotification]);

  const hasRole = useCallback((allowedRoles: UserRole[]): boolean => {
    return allowedRoles.includes(userRole);
  }, [userRole]);

  const value = useMemo(() => ({
    firebaseUser,
    userProfile,
    vendorProfile,
    vendorLifecycle,
    canSell,
    authConflict,
    portalIntent,
    setPortalIntent,
    clearAuthConflict,
    isAuthenticated,
    isAuthenticating,
    userRole,
    loginWithEmail,
    registerWithEmail,
    loginWithGoogle,
    sendPhoneOtp,
    verifyPhoneOtp,
    logout,
    resetPassword,
    changePassword,
    sendEmailVerification,
    refreshProfile,
    hasRole
  }), [
    firebaseUser,
    userProfile,
    vendorProfile,
    vendorLifecycle,
    canSell,
    authConflict,
    portalIntent,
    setPortalIntent,
    clearAuthConflict,
    isAuthenticated,
    isAuthenticating,
    userRole,
    loginWithEmail,
    registerWithEmail,
    loginWithGoogle,
    sendPhoneOtp,
    verifyPhoneOtp,
    logout,
    resetPassword,
    changePassword,
    sendEmailVerification,
    refreshProfile,
    hasRole
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
export default AuthContext;
