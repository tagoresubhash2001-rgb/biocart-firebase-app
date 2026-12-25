import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from './AuthContext';
import type { AdminSection } from '../components/admin/AdminLayout';
import { levelAllows, SECTION_MODULE, StaffLevel, StaffModule, StaffNeed, StaffRole } from '../utils/staffAccess';

interface StaffAccess {
  isStaff: boolean;
  /** False only for staff whose role or login record has not arrived yet. */
  ready: boolean;
  /** Set for staff only; null when their role is missing or switched off. */
  role: StaffRole | null;
  mustChangePassword: boolean;
  level: (module: StaffModule) => StaffLevel;
  can: (module: StaffModule, need: StaffNeed) => boolean;
  canOpen: (section: AdminSection) => boolean;
  /** Level for a section, used as data-access so index.css hides buttons above it. */
  sectionLevel: (section: AdminSection) => StaffLevel;
}

const ALL_ACCESS: StaffAccess = {
  isStaff: false, ready: true, role: null, mustChangePassword: false,
  level: () => 'full', can: () => true, canOpen: () => true, sectionLevel: () => 'full',
};

const StaffAccessContext = createContext<StaffAccess>(ALL_ACCESS);

/** Follows the signed-in staff member's role live, so a switch the owner flips takes effect at once. */
export const StaffAccessProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { userProfile } = useAuth();
  const isStaff = userProfile?.role === 'staff';
  const uid = userProfile?.uid;
  const [me, setMe] = useState<{ staffRoleId?: string; status?: string; mustChangePassword?: boolean } | null>(null);
  const [role, setRole] = useState<StaffRole | null | undefined>(undefined);

  useEffect(() => {
    if (!isStaff || !uid) return;
    return onSnapshot(doc(db, 'users', uid), (snap) => setMe(snap.data() || {}), () => setMe({}));
  }, [isStaff, uid]);

  const roleId = me?.status === 'active' ? me.staffRoleId : undefined;
  useEffect(() => {
    if (!me) return;
    if (!roleId) { setRole(null); return; }
    setRole(undefined);
    return onSnapshot(
      doc(db, 'staff_roles', roleId),
      (snap) => setRole(snap.exists() && snap.data().active === true ? ({ id: snap.id, ...snap.data() } as StaffRole) : null),
      () => setRole(null)
    );
  }, [me === null, roleId]);

  const value = useMemo<StaffAccess>(() => {
    if (!isStaff) return ALL_ACCESS;
    const level = (m: StaffModule): StaffLevel => role?.permissions?.[m] || 'off';
    const sectionLevel = (s: AdminSection): StaffLevel => {
      const m = SECTION_MODULE[s];
      return m ? level(m) : 'off';
    };
    return {
      isStaff: true,
      ready: role !== undefined,
      role: role || null,
      mustChangePassword: me?.mustChangePassword === true,
      level,
      can: (m, need) => levelAllows(level(m), need),
      canOpen: (s) => s === 'dashboard' || sectionLevel(s) !== 'off',
      sectionLevel,
    };
  }, [isStaff, role, me]);

  return <StaffAccessContext.Provider value={value}>{children}</StaffAccessContext.Provider>;
};

export const useStaffAccess = (): StaffAccess => useContext(StaffAccessContext);
