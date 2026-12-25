import { UserProfile, UserRole } from '../types/backend';

export type CanonicalRole = 'CUSTOMER' | 'VENDOR' | 'ADMIN';
export type PortalIntent = 'customer' | 'vendor' | 'admin';

export type VendorLifecycleStatus =
  | 'NONE'
  | 'REGISTERED'
  | 'ONBOARDING_INCOMPLETE'
  | 'PENDING_REVIEW'
  | 'REVISION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED';

export interface IdentityVerificationInput {
  emailVerified?: boolean;
  phoneNumber?: string | null;
}

export function isIdentityVerified(auth: boolean | IdentityVerificationInput | null | undefined): boolean {
  if (typeof auth === 'boolean') return auth;
  if (!auth) return false;
  return auth.emailVerified === true || Boolean(auth.phoneNumber && String(auth.phoneNumber).trim());
}

/**
 * Authoritative client-side UI role resolver.
 * Keeps admin strictly tied to verified email, while allowing vendors authenticated
 * via verified email OR verified mobile OTP.
 */
export function resolveUserRole(
  profile: Pick<UserProfile, 'role' | 'status'> | null,
  auth: boolean | IdentityVerificationInput
): UserRole {
  if (!profile || profile.status !== 'active') return 'guest';
  const emailVerified = typeof auth === 'boolean' ? auth : auth?.emailVerified === true;
  if (profile.role === 'admin' || profile.role === 'super_admin') {
    return emailVerified ? profile.role : 'guest';
  }
  // Vendors only need to be signed in; the store sells only after admin approval.
  if (profile.role === 'vendor') return 'vendor';
  return profile.role;
}

/** Owner, admins and staff all work in the Admin Console; staff see only what their role has on. */
export function opensAdminConsole(role: UserRole | string | null | undefined): boolean {
  return role === 'admin' || role === 'super_admin' || role === 'staff';
}

export function toCanonicalRole(role: UserRole | string | null | undefined): CanonicalRole | null {
  if (opensAdminConsole(role)) return 'ADMIN';
  if (role === 'vendor') return 'VENDOR';
  if (role === 'customer') return 'CUSTOMER';
  return null;
}

/**
 * Separates vendor approval/onboarding lifecycle from authentication.
 * Preserves legacy stores whose `status` is 'active' or 'approved'.
 */
export function resolveVendorLifecycle(
  vendorData: any | null | undefined,
  userProfile?: Pick<UserProfile, 'role' | 'status' | 'vendorId'> | null
): VendorLifecycleStatus {
  if (!vendorData) {
    return userProfile?.role === 'vendor' && userProfile?.status === 'active' ? 'REGISTERED' : 'NONE';
  }
  const rawStatus = String(vendorData.status || '').toLowerCase();
  const explicit = String(vendorData.onboardingStatus || vendorData.approvalStatus || '').toUpperCase();
  if (rawStatus === 'suspended' || explicit === 'SUSPENDED') return 'SUSPENDED';
  if (rawStatus === 'active' || rawStatus === 'approved' || explicit === 'APPROVED') return 'APPROVED';
  if (rawStatus === 'rejected' || explicit === 'REJECTED') return 'REJECTED';
  if (explicit === 'REVISION_REQUIRED') return 'REVISION_REQUIRED';
  if (rawStatus === 'pending' || explicit === 'PENDING_REVIEW' || explicit === 'PENDING') return 'PENDING_REVIEW';
  if (rawStatus === 'onboarding_incomplete' || explicit === 'ONBOARDING_INCOMPLETE') return 'ONBOARDING_INCOMPLETE';
  if (rawStatus === 'registered' || explicit === 'REGISTERED') return 'REGISTERED';
  return 'PENDING_REVIEW';
}

export function canVendorSell(
  lifecycle: VendorLifecycleStatus,
  userProfile?: Pick<UserProfile, 'role' | 'status'> | null
): boolean {
  if (userProfile && userProfile.status !== 'active') return false;
  if (userProfile && ['admin', 'super_admin'].includes(userProfile.role)) return true;
  return lifecycle === 'APPROVED';
}

export function getPortalPathForRole(role: UserRole): string {
  if (opensAdminConsole(role)) return '/admin';
  if (role === 'vendor') return '/vendor';
  if (role === 'customer') return '/dashboard';
  return '/';
}

export const VENDOR_LIFECYCLE_LABELS: Record<VendorLifecycleStatus, { label: string; description: string; tone: 'emerald' | 'amber' | 'rose' | 'slate' }> = {
  NONE: { label: 'Not Registered', description: 'No vendor store found yet.', tone: 'slate' },
  REGISTERED: { label: 'Registered — Start Onboarding', description: 'Complete your business profile, verification documents, and terms to apply.', tone: 'amber' },
  ONBOARDING_INCOMPLETE: { label: 'Onboarding Incomplete', description: 'Finish and submit your vendor onboarding form to request approval.', tone: 'amber' },
  PENDING_REVIEW: { label: 'Pending Admin Approval', description: 'Your vendor application is under review. Selling tools unlock automatically after approval.', tone: 'amber' },
  REVISION_REQUIRED: { label: 'Action Needed — Revision Required', description: 'BioCart Admin requested updated documents or business details.', tone: 'amber' },
  APPROVED: { label: 'Approved Partner', description: 'Your store is active and authorized to sell on BioCart.', tone: 'emerald' },
  REJECTED: { label: 'Application Not Approved', description: 'Review the admin feedback below, update details, and resubmit.', tone: 'rose' },
  SUSPENDED: { label: 'Account Suspended', description: 'Selling privileges are paused. Contact BioCart administration.', tone: 'rose' },
};
