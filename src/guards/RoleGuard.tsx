import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../context/AppContext';
import { UserRole } from '../types/backend';
import { ShieldAlert, AlertTriangle, LogOut, Store, ShieldCheck } from 'lucide-react';
import { BioCartLoader } from '../components/ui/BioCartLoader';
import { getPortalPathForRole, opensAdminConsole } from '../utils/authz';
import { AuthService } from '../services/AuthService';

interface RoleGuardProps {
  children: React.ReactNode;
  allowedRoles: UserRole[];
  fallback?: React.ReactNode;
}

/**
 * Role-Based Access Control Guard:
 * Limits portal rendering to authorized roles, enforces email verification on Admins,
 * supports verified email OR mobile OTP for Vendors, and handles identity conflicts cleanly.
 */
export const RoleGuard: React.FC<RoleGuardProps> = ({ children, allowedRoles, fallback }) => {
  const { hasRole, isAuthenticating, userProfile, userRole, firebaseUser, authConflict, clearAuthConflict, sendEmailVerification, logout, refreshProfile } = useAuth();
  const [upgrading, setUpgrading] = React.useState(false);
  const [upgradeError, setUpgradeError] = React.useState<string | null>(null);
  const { setTab, setSubView } = useApp();
  const [sendingVerification, setSendingVerification] = React.useState(false);
  const [verificationSent, setVerificationSent] = React.useState(false);

  if (isAuthenticating) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] p-6" id="role-guard-loader">
        <BioCartLoader message="Checking security permissions..." size="sm" />
      </div>
    );
  }

  if (authConflict) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] p-8 text-center max-w-lg mx-auto bg-amber-50 rounded-3xl border border-amber-200 my-8 shadow-sm" id="auth-conflict-guard">
        <div className="p-3 bg-amber-100 text-amber-800 rounded-full mb-4">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h3 className="text-xl font-bold text-slate-900 mb-2">
          {authConflict.status === 'unauthorized_admin' ? 'Administrator Privileges Required' : 'Account Sign-In Conflict'}
        </h3>
        <p className="text-sm text-slate-700 mb-6 leading-relaxed">{authConflict.message}</p>
        <div className="flex flex-wrap gap-3 justify-center">
          <button
            onClick={async () => {
              clearAuthConflict();
              await logout();
            }}
            className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> Sign Out & Switch Account
          </button>
        </div>
      </div>
    );
  }

  const isAdminProfile = userProfile && ['admin', 'super_admin'].includes(userProfile.role) && userProfile.status === 'active';
  const needsEmailVerification =
    Boolean(firebaseUser) &&
    !firebaseUser?.emailVerified &&
    (
      (isAdminProfile && (allowedRoles.includes('admin') || allowedRoles.includes('super_admin')))
    );

  if (!hasRole(allowedRoles)) {
    if (fallback) {
      return <>{fallback}</>;
    }

    if (needsEmailVerification && userProfile) {
      const roleLabel = isAdminProfile ? 'Administrator' : 'Vendor Partner';
      return (
        <div
          className="flex flex-col items-center justify-center min-h-[380px] p-8 text-center max-w-lg mx-auto bg-amber-50/70 rounded-3xl border border-amber-200/80 my-8 shadow-sm"
          id="admin-email-verification-required"
        >
          <div className="p-3 bg-amber-100 text-amber-700 rounded-full mb-4">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-bold font-display text-slate-900 mb-2">{roleLabel} Email Verification Required</h3>
          <p className="text-sm text-slate-600 mb-2 leading-relaxed">
            Your account (<strong className="text-slate-800">{firebaseUser?.email}</strong>) holds <span className="font-semibold text-emerald-800 uppercase text-xs px-2 py-0.5 bg-emerald-100 rounded-full border border-emerald-200">{userProfile.role}</span> privileges, but BioCart security rules require a verified email address.
          </p>
          <p className="text-xs text-slate-500 mb-6">
            Check your inbox for the verification link or click below to send a new link. After clicking it, tap "I Have Verified — Refresh Now".
          </p>

          <div className="flex flex-wrap gap-3 justify-center">
            <button
              onClick={async () => {
                setSendingVerification(true);
                try {
                  await sendEmailVerification();
                  setVerificationSent(true);
                } catch {
                  // Handled in context
                } finally {
                  setSendingVerification(false);
                }
              }}
              disabled={sendingVerification || verificationSent}
              className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer disabled:opacity-60"
            >
              {sendingVerification ? 'Sending Verification Link…' : (verificationSent ? 'Link Dispatched! Check Inbox' : 'Resend Verification Email')}
            </button>
            <button
              onClick={async () => {
                if (firebaseUser) {
                  await firebaseUser.reload();
                  window.location.reload();
                }
              }}
              className="px-5 py-2.5 border border-slate-300 hover:bg-white text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-2xs"
            >
              I Have Verified — Refresh Now
            </button>
          </div>
        </div>
      );
    }

    const rawStatus = String(userProfile?.status || '');
    const blockedStatus = rawStatus && rawStatus !== 'active' ? rawStatus : null;
    const isVendorTryingAdmin = userRole === 'vendor' && (allowedRoles.includes('admin') || allowedRoles.includes('super_admin'));
    const isCustomerTryingPortal = userRole === 'customer';
    const denyTitle =
      blockedStatus === 'pending'
        ? 'Account Pending Approval'
        : blockedStatus === 'rejected' || blockedStatus === 'suspended'
        ? `Account ${blockedStatus.charAt(0).toUpperCase() + blockedStatus.slice(1)}`
        : 'Unauthorized Access';
    const denyMessage =
      blockedStatus === 'pending'
        ? 'Your BioCart partner account is currently awaiting administrative review.'
        : blockedStatus === 'rejected' || blockedStatus === 'suspended'
        ? `Your account status is currently "${blockedStatus}". Contact BioCart administration for assistance.`
        : isVendorTryingAdmin
        ? 'Vendor accounts cannot access BioCart Administration. Return to your Vendor Portal.'
        : isCustomerTryingPortal && allowedRoles.includes('vendor')
        ? 'You are signed in with a shopper account. Tap below to apply as a BioCart seller with this same account.'
        : 'Your account role does not have the privileges required to view this portal.';

    const portalTarget = getPortalPathForRole(userRole);

    return (
      <div
        className="flex flex-col items-center justify-center min-h-[350px] p-8 text-center max-w-lg mx-auto bg-rose-50/50 rounded-2xl border border-rose-200 my-8"
        id="permission-denied-fallback"
      >
        <div className="p-3 bg-rose-100 text-rose-600 rounded-full mb-4">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-bold text-slate-900 mb-2">{denyTitle}</h3>
        <p className="text-sm text-slate-600 mb-5">{denyMessage}</p>
        {upgradeError && <p className="text-xs text-rose-700 mb-3">{upgradeError}</p>}
        <div className="flex flex-wrap gap-3 justify-center">
          {userRole === 'vendor' && (
            <button
              onClick={() => setSubView('vendor')}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Store className="w-4 h-4" /> Open Vendor Portal
            </button>
          )}
          {opensAdminConsole(userRole) && (
            <button
              onClick={() => setSubView('admin')}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" /> Open Admin Console
            </button>
          )}
          {userRole === 'customer' && allowedRoles.includes('vendor') && (
            <button
              disabled={upgrading}
              onClick={async () => {
                setUpgrading(true);
                setUpgradeError(null);
                try {
                  await AuthService.resolveAuthenticatedIdentity('vendor', { becomeSeller: true });
                  await refreshProfile();
                  setSubView(null);
                  setTab('vendor-onboarding');
                } catch (err: any) {
                  setUpgradeError(err?.message || 'Could not start seller registration. Please try again.');
                } finally {
                  setUpgrading(false);
                }
              }}
              className="px-4 py-2 bg-[#004643] hover:bg-[#003532] text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {upgrading ? 'Please wait…' : 'Register as Seller with this account'}
            </button>
          )}
          <button
            onClick={() => {
              setSubView(portalTarget === '/dashboard' ? 'dashboard' : null);
              if (portalTarget !== '/dashboard') setTab('home');
            }}
            className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Return to Safe Page
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};

export default RoleGuard;
