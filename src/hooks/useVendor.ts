import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../config/firebase';
import { doc, getDoc, collection, query, where, getDocs, limit, onSnapshot } from 'firebase/firestore';
import {
  resolveVendorLifecycle,
  canVendorSell,
  isIdentityVerified,
  VendorLifecycleStatus,
} from '../utils/authz';

export interface UseVendorResult {
  vendorId: string | null;
  vendorData: any | null;
  lifecycleStatus: VendorLifecycleStatus;
  canSell: boolean;
  loading: boolean;
  error: 'unauthenticated' | 'unauthorized_role' | 'vendor_not_found' | 'network_error' | 'permission_denied' | null;
  errorMessage: string | null;
  user: any;
  refetch: () => Promise<void>;
}

/**
 * Resolves the authenticated vendor's store & lifecycle state live via Firestore onSnapshot.
 * Pending, registered, incomplete, revision-required, rejected, and suspended vendors still
 * resolve into the Vendor Console (restricted mode), so they NEVER see "Unauthorized Access".
 */
export function useVendor(): UseVendorResult {
  const { userProfile, firebaseUser, vendorProfile, isAuthenticating, refreshProfile } = useAuth();
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [vendorData, setVendorData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<UseVendorResult['error']>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => {
      setLoading((current) => {
        if (current) {
          setError('network_error');
          setErrorMessage('Connection timed out while verifying vendor partner credentials. Please check your network and retry.');
          return false;
        }
        return current;
      });
    }, 12000);
    return () => clearTimeout(timer);
  }, [loading]);

  const resolveVendorDocId = useCallback(async (): Promise<string | null> => {
    if (isAuthenticating) return null;

    if (!firebaseUser?.uid) {
      setVendorId(null);
      setVendorData(null);
      setError('unauthenticated');
      setErrorMessage('User session not authenticated. Please log in.');
      setLoading(false);
      return null;
    }

    const currentRole = userProfile?.role;
    const verified = isIdentityVerified({
      emailVerified: firebaseUser.emailVerified,
      phoneNumber: firebaseUser.phoneNumber,
    });

    if (currentRole === 'vendor' && !verified) {
      setVendorId(null);
      setVendorData(null);
      setError('permission_denied');
      setErrorMessage('Please verify your email address before accessing your Vendor Console.');
      setLoading(false);
      return null;
    }

    if (!currentRole || !['vendor', 'admin', 'super_admin'].includes(currentRole)) {
      setVendorId(null);
      setVendorData(null);
      setError('unauthorized_role');
      setErrorMessage('Your account does not hold vendor partner privileges.');
      setLoading(false);
      return null;
    }

    const uid = firebaseUser.uid;
    const email = (firebaseUser.email || userProfile?.email || '').trim().toLowerCase();

    if (userProfile?.vendorId) {
      const s = await getDoc(doc(db, 'vendors', userProfile.vendorId));
      if (s.exists()) return s.id;
    }

    const directSnap = await getDoc(doc(db, 'vendors', uid));
    if (directSnap.exists()) return directSnap.id;

    const ownerSnap = await getDocs(query(collection(db, 'vendors'), where('ownerUid', '==', uid), limit(1)));
    if (!ownerSnap.empty) return ownerSnap.docs[0].id;

    if (email) {
      const emailSnap = await getDocs(query(collection(db, 'vendors'), where('email', '==', email), limit(2)));
      if (emailSnap.size === 1) return emailSnap.docs[0].id;
    }

    if (currentRole === 'admin' || currentRole === 'super_admin') {
      const officialDoc = await getDoc(doc(db, 'vendors', 'biocart'));
      if (officialDoc.exists()) return officialDoc.id;
    }

    if (currentRole === 'vendor') {
      // Newly registered vendor whose doc wasn't created yet
      return uid;
    }

    return null;
  }, [firebaseUser?.uid, firebaseUser?.email, firebaseUser?.emailVerified, firebaseUser?.phoneNumber, userProfile?.role, userProfile?.email, userProfile?.vendorId, isAuthenticating]);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorMessage(null);
    try {
      await refreshProfile();
      const targetId = await resolveVendorDocId();
      if (targetId) {
        const snap = await getDoc(doc(db, 'vendors', targetId));
        setVendorId(targetId);
        setVendorData(snap.exists() ? { id: snap.id, ...snap.data() } : (vendorProfile || null));
      }
    } catch (err: any) {
      setError(err?.code === 'permission-denied' ? 'permission_denied' : 'network_error');
      setErrorMessage(err?.message || 'Error communicating with vendor backend.');
    } finally {
      setLoading(false);
    }
  }, [refreshProfile, resolveVendorDocId, vendorProfile]);

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;

    if (isAuthenticating) {
      setLoading(true);
      return;
    }

    setLoading(true);
    setError(null);
    setErrorMessage(null);

    resolveVendorDocId()
      .then((targetId) => {
        if (cancelled || !targetId) {
          if (!cancelled && targetId === null && userProfile?.role && ['admin', 'super_admin'].includes(userProfile.role)) {
            setVendorId(null);
            setVendorData(null);
            setError('vendor_not_found');
            setErrorMessage('No authorized vendor partner identity found for this account.');
            setLoading(false);
          }
          return;
        }
        setVendorId(targetId);
        unsub = onSnapshot(
          doc(db, 'vendors', targetId),
          (snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              setVendorData({ id: snap.id, ...snap.data() });
            } else {
              setVendorData(vendorProfile || null);
            }
            setError(null);
            setErrorMessage(null);
            setLoading(false);
          },
          (err: any) => {
            if (cancelled) return;
            console.error('[useVendor] Error subscribing to vendor doc:', err);
            if (err?.code === 'permission-denied') {
              setError('permission_denied');
              setErrorMessage('Security permissions error. Verify your email/phone and profile.');
            } else {
              setError('network_error');
              setErrorMessage(err?.message || 'Error loading vendor store status.');
            }
            setLoading(false);
          }
        );
      })
      .catch((err: any) => {
        if (cancelled) return;
        setError(err?.code === 'permission-denied' ? 'permission_denied' : 'network_error');
        setErrorMessage(err?.message || 'Error communicating with vendor backend.');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [isAuthenticating, resolveVendorDocId, userProfile?.role, vendorProfile]);

  const lifecycleStatus = resolveVendorLifecycle(vendorData || vendorProfile, userProfile);
  const canSell = canVendorSell(lifecycleStatus, userProfile);

  return {
    vendorId,
    vendorData,
    lifecycleStatus,
    canSell,
    loading,
    error,
    errorMessage,
    user: userProfile,
    refetch,
  };
}
