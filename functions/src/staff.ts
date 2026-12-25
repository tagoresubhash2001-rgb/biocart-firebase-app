/**
 * Staff roles, staff logins and attendance.
 *
 * The owner creates roles (staff_roles/{id}: which features are on, and view / edit / full for each),
 * then creates a login per person (users/{uid} with role 'staff' + staffRoleId). What a role allows is
 * enforced in three places: core.staffCan (callables), firestore.rules and storage.rules.
 *
 * manageStaff is one callable with an `action` instead of six functions, because every deployed
 * function counts against the regional CPU quota (see core.ts).
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { randomInt } from 'crypto';
import { ALLOWED_ADMIN_EMAILS, REGION, audit, cleanPhone, db, getCaller, nowIso, requireOwner } from './core';
import { cleanPermissions } from './staffPermissions';

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function docId(v: unknown, what: string): string {
  const id = text(v, 128);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new HttpsError('invalid-argument', `${what} is required.`);
  return id;
}

/** Easy to read out over the phone: no look-alike characters such as 0/O or 1/l. */
function makePassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const pick = (set: string, n: number) => Array.from({ length: n }, () => set[randomInt(set.length)]).join('');
  return `Bio-${pick(letters, 5)}-${pick(digits, 5)}`;
}

function checkPassword(v: unknown): string {
  if (v === undefined || v === null || v === '') return makePassword();
  if (typeof v !== 'string' || v.length < 8 || v.length > 64 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) {
    throw new HttpsError('invalid-argument', 'Password needs at least 8 characters with letters and numbers.');
  }
  return v;
}

async function loadRole(roleId: string) {
  const snap = await db().collection('staff_roles').doc(roleId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'This role no longer exists. Pick another one.');
  return snap.data()!;
}

/** Guards every change to a login: only accounts created as staff can be touched from here. */
async function loadStaff(uid: string) {
  const ref = db().collection('users').doc(uid);
  const data = (await ref.get()).data();
  if (!data || data.role !== 'staff') throw new HttpsError('not-found', 'Staff member not found.');
  return { ref, data };
}

async function saveRole(ownerUid: string, d: any) {
  const name = text(d.name, 60);
  if (name.length < 2) throw new HttpsError('invalid-argument', 'Give the role a name.');
  const roles = db().collection('staff_roles');
  const same = (await roles.get()).docs.find((x) => String(x.data().name).toLowerCase() === name.toLowerCase());
  const ref = d.roleId ? roles.doc(docId(d.roleId, 'Role')) : roles.doc();
  if (same && same.id !== ref.id) throw new HttpsError('already-exists', `A role called "${name}" already exists.`);
  if (d.roleId) await loadRole(ref.id);
  const now = nowIso();
  const role = {
    id: ref.id,
    name,
    description: text(d.description, 200),
    permissions: cleanPermissions(d.permissions),
    active: d.active !== false,
    updatedAt: now,
    updatedBy: ownerUid,
  };
  // update() replaces the whole permissions map, so features that were switched off really go away.
  if (d.roleId) await ref.update(role);
  else await ref.set({ ...role, createdAt: now });
  await audit(ownerUid, d.roleId ? 'staff_role_updated' : 'staff_role_created', 'staff_role', ref.id, {
    name, active: role.active, permissions: role.permissions,
  });
  return { success: true, roleId: ref.id };
}

async function deleteRole(ownerUid: string, d: any) {
  const roleId = docId(d.roleId, 'Role');
  const role = await loadRole(roleId);
  const users = await db().collection('users').where('staffRoleId', '==', roleId).limit(1).get();
  if (!users.empty) throw new HttpsError('failed-precondition', 'Staff members still have this role. Move them to another role first.');
  await db().collection('staff_roles').doc(roleId).delete();
  await audit(ownerUid, 'staff_role_deleted', 'staff_role', roleId, { name: role.name });
  return { success: true };
}

async function createStaff(ownerUid: string, d: any) {
  const name = text(d.name, 80);
  const email = text(d.email, 254).toLowerCase();
  const phone = d.phone ? cleanPhone(d.phone) : '';
  if (name.length < 2) throw new HttpsError('invalid-argument', 'Enter the staff member\'s name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  if (d.phone && !phone) throw new HttpsError('invalid-argument', 'Enter a valid 10-digit mobile number.');
  if (ALLOWED_ADMIN_EMAILS.includes(email)) throw new HttpsError('invalid-argument', 'This is the owner\'s email. Use the staff member\'s own email.');
  const roleId = docId(d.roleId, 'Role');
  const role = await loadRole(roleId);
  const password = checkPassword(d.password);

  let uid: string;
  try {
    // The owner vouches for the address, so staff can start without an email verification step.
    uid = (await getAuth().createUser({ email, password, displayName: name, emailVerified: true })).uid;
  } catch (err: any) {
    // An existing customer or vendor login is never converted: its password is known to someone else.
    if (err?.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'A BioCart account already uses this email. Use a different email for this staff member.');
    console.error('[staff] createUser failed', err);
    throw new HttpsError('internal', 'Could not create the staff login. Please try again.');
  }
  const now = nowIso();
  try {
    await db().collection('users').doc(uid).set({
      uid, email, name, role: 'staff', staffRoleId: roleId, status: 'active', mustChangePassword: true,
      ...(phone ? { phone } : {}), createdAt: now, updatedAt: now, createdBy: ownerUid,
    });
  } catch (err) {
    await getAuth().deleteUser(uid).catch(() => undefined); // no login without a profile
    throw err;
  }
  await audit(ownerUid, 'staff_created', 'user', uid, { name, email, role: role.name });
  return { success: true, uid, email, password };
}

async function updateStaff(ownerUid: string, d: any) {
  const uid = docId(d.uid, 'Staff member');
  const { ref, data } = await loadStaff(uid);
  const changes: Record<string, any> = {};
  if (d.name !== undefined) {
    changes.name = text(d.name, 80);
    if (changes.name.length < 2) throw new HttpsError('invalid-argument', 'Enter the staff member\'s name.');
  }
  if (d.phone !== undefined) {
    changes.phone = d.phone ? cleanPhone(d.phone) : '';
    if (d.phone && !changes.phone) throw new HttpsError('invalid-argument', 'Enter a valid 10-digit mobile number.');
  }
  if (d.roleId !== undefined) {
    changes.staffRoleId = docId(d.roleId, 'Role');
    await loadRole(changes.staffRoleId);
  }
  if (d.status !== undefined) {
    if (!['active', 'suspended'].includes(d.status)) throw new HttpsError('invalid-argument', 'Unknown status.');
    changes.status = d.status;
  }
  // Profile first: rules and callables read it, so access stops even if the Auth call below fails.
  await ref.update({ ...changes, updatedAt: nowIso() });
  if (changes.status && changes.status !== data.status) {
    await getAuth().updateUser(uid, { disabled: changes.status === 'suspended' });
    if (changes.status === 'suspended') await getAuth().revokeRefreshTokens(uid);
  }
  await audit(ownerUid, 'staff_updated', 'user', uid, { email: data.email, changes });
  return { success: true };
}

async function resetPassword(ownerUid: string, d: any) {
  const uid = docId(d.uid, 'Staff member');
  const { ref, data } = await loadStaff(uid);
  const password = checkPassword(d.password);
  await getAuth().updateUser(uid, { password });
  await getAuth().revokeRefreshTokens(uid);
  await ref.update({ mustChangePassword: true, updatedAt: nowIso() });
  await audit(ownerUid, 'staff_password_reset', 'user', uid, { email: data.email });
  return { success: true, email: data.email, password };
}

export const manageStaff = onCall({ region: REGION }, async (request) => {
  const owner = await requireOwner(request.auth);
  const d = request.data || {};
  switch (d.action) {
    case 'save_role': return saveRole(owner.uid, d);
    case 'delete_role': return deleteRole(owner.uid, d);
    case 'create_staff': return createStaff(owner.uid, d);
    case 'update_staff': return updateStaff(owner.uid, d);
    case 'reset_password': return resetPassword(owner.uid, d);
    default: throw new HttpsError('invalid-argument', 'Unknown action.');
  }
});

// ---------------------------------------------------------------------------
// Attendance: staff_attendance/{date}_{uid}, one record per person per day (Indian date).
// Times come from the server, so a wrong phone clock cannot change them.
// ---------------------------------------------------------------------------
export const istDate = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

const openSession = (rec: any) => {
  const last = rec?.sessions?.[rec.sessions.length - 1];
  return last && !last.out ? last : null;
};

export const staffAttendance = onCall({ region: REGION }, async (request) => {
  const caller = await getCaller(request.auth);
  if (caller.role !== 'staff' || caller.status !== 'active') throw new HttpsError('permission-denied', 'Only active BioCart staff can mark attendance.');
  const action = request.data?.action;
  if (action !== 'check_in' && action !== 'check_out') throw new HttpsError('invalid-argument', 'Unknown action.');

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const today = istDate(nowMs);
  const col = db().collection('staff_attendance');
  const todayRef = col.doc(`${today}_${caller.uid}`);
  const yesterdayRef = col.doc(`${istDate(nowMs - 86_400_000)}_${caller.uid}`);
  const role = (await db().collection('staff_roles').doc(String(caller.data.staffRoleId || 'none')).get()).data();

  return db().runTransaction(async (t) => {
    const todayRec = (await t.get(todayRef)).data();
    if (action === 'check_in') {
      if (openSession(todayRec)) return { success: true, status: 'in', unchanged: true };
      t.set(todayRef, {
        uid: caller.uid,
        name: caller.data.name || caller.email || '',
        roleId: caller.data.staffRoleId || '',
        roleName: role?.name || '',
        date: today,
        sessions: [...(todayRec?.sessions || []), { in: now }],
        minutes: todayRec?.minutes || 0,
        updatedAt: now,
      });
      return { success: true, status: 'in' };
    }
    // Check-out closes today's session, or last night's for a shift that ran past midnight.
    let ref = todayRef;
    let rec: any = todayRec;
    if (!openSession(rec)) {
      ref = yesterdayRef;
      rec = (await t.get(yesterdayRef)).data();
    }
    const open = openSession(rec);
    if (!open) throw new HttpsError('failed-precondition', 'You have not checked in yet.');
    const sessions = [...rec.sessions.slice(0, -1), { ...open, out: now }];
    const minutes = sessions.reduce((sum: number, s: any) => sum + Math.max(0, Math.round((Date.parse(s.out) - Date.parse(s.in)) / 60_000)), 0);
    t.update(ref, { sessions, minutes, updatedAt: now });
    return { success: true, status: 'out', minutes };
  });
});
