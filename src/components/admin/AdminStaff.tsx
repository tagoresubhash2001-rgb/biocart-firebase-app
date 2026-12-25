import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { CalendarDays, Copy, Edit3, KeyRound, Plus, ShieldCheck, Trash2, UserCheck, Users, X } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { useApp } from '../../context/AppContext';
import { AdminService } from '../../services/AdminService';
import { AgentEntity } from '../../types';
import { UserProfile } from '../../types/backend';
import {
  formatMinutes, formatTime, istToday, LEVEL_LABELS, levelsFor, ROLE_PRESETS, STAFF_MODULES,
  StaffAttendanceRecord, StaffLevel, StaffModule, StaffPermissions, StaffRole,
} from '../../utils/staffAccess';

type Draft<T> = Partial<T> & { isNew?: boolean };
interface StaffForm { uid?: string; name: string; email: string; phone: string; roleId: string; password: string }

const field = 'w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:opacity-60';
const primary = 'px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-50';
const plain = 'px-3 py-1.5 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50';

const manage = async (data: Record<string, unknown>): Promise<any> => (await httpsCallable(functions, 'manageStaff')(data)).data;

const Switch: React.FC<{ on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean; testId?: string }> = ({ on, label, onChange, disabled, testId }) => (
  <button
    type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} data-testid={testId} onClick={() => onChange(!on)}
    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${on ? 'bg-emerald-600' : 'bg-slate-300'}`}
  >
    <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
  </button>
);

const Modal: React.FC<{ title: string; onClose: () => void; wide?: boolean; children: React.ReactNode }> = ({ title, onClose, wide, children }) => (
  <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-label={title}>
    <div className={`bg-white rounded-3xl w-full shadow-2xl flex flex-col max-h-[92vh] overflow-hidden ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
      <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-200 cursor-pointer"><X className="w-5 h-5" /></button>
      </div>
      {children}
    </div>
  </div>
);

export const AdminStaff: React.FC = () => {
  const { addToast } = useApp();
  const [tab, setTab] = useState<'staff' | 'roles' | 'attendance'>('staff');
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [staff, setStaff] = useState<UserProfile[]>([]);
  const [oldAgents, setOldAgents] = useState<AgentEntity[]>([]);
  const [roleDraft, setRoleDraft] = useState<Draft<StaffRole> | null>(null);
  const [staffForm, setStaffForm] = useState<StaffForm | null>(null);
  const [login, setLogin] = useState<{ email: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => onSnapshot(collection(db, 'staff_roles'), (s) =>
    setRoles(s.docs.map((d) => ({ id: d.id, ...d.data() }) as StaffRole).sort((a, b) => a.name.localeCompare(b.name))), () => setRoles([])), []);
  useEffect(() => onSnapshot(query(collection(db, 'users'), where('role', '==', 'staff')), (s) =>
    setStaff(s.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile).sort((a, b) => a.name.localeCompare(b.name))), () => setStaff([])), []);
  useEffect(() => AdminService.subscribeToAgents(setOldAgents), []);

  const roleName = (id?: string) => roles.find((r) => r.id === id)?.name || 'No role';
  const withoutLogin = oldAgents.filter((a) => !staff.some((s) => s.email?.toLowerCase() === a.email?.toLowerCase()));

  /** Runs one change and reports it. Returns the result, or null when it failed. */
  const run = async (data: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const res = await manage(data);
      addToast(done, 'success');
      return res;
    } catch (err: any) {
      addToast(err?.message || 'Something went wrong. Please try again.', 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleDraft) return;
    const { id, name, description, permissions, active } = roleDraft;
    if (!Object.keys(permissions || {}).length) { addToast('Switch on at least one feature for this role.', 'warning'); return; }
    if (await run({ action: 'save_role', roleId: id, name, description, permissions, active: active !== false }, `Role "${name}" saved`)) setRoleDraft(null);
  };

  const saveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffForm) return;
    const { uid, name, email, phone, roleId, password } = staffForm;
    const res = uid
      ? await run({ action: 'update_staff', uid, name, phone, roleId }, `${name} updated`)
      : await run({ action: 'create_staff', name, email, phone, roleId, password }, `Login created for ${name}`);
    if (!res) return;
    setStaffForm(null);
    if (!uid) setLogin({ email: res.email, password: res.password });
  };

  const newStaff = (from?: AgentEntity) => {
    if (!roles.length) {
      addToast('Create a role first, then add staff to it.', 'info');
      setTab('roles');
      return;
    }
    setStaffForm({ name: from?.name || '', email: from?.email || '', phone: from?.phone || '', roleId: '', password: '' });
  };

  const setLevel = (id: StaffModule, level: StaffLevel) => setRoleDraft((d) => {
    if (!d) return d;
    const permissions: StaffPermissions = { ...d.permissions };
    if (level === 'off') delete permissions[id]; else permissions[id] = level;
    return { ...d, permissions };
  });

  const loginText = login ? `BioCart staff login\n${window.location.origin}/admin-login\nEmail: ${login.email}\nPassword: ${login.password}` : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2"><UserCheck className="w-5 h-5 text-emerald-600" /> Staff & Roles</h1>
          <p className="text-xs text-slate-500">Create a role, choose what it can open, then give each person their own login.</p>
        </div>
        {tab === 'staff' && <button type="button" onClick={() => newStaff()} className={primary}><Plus className="w-4 h-4" /> Add staff</button>}
        {tab === 'roles' && <button type="button" onClick={() => setRoleDraft({ isNew: true, name: '', description: '', permissions: {}, active: true })} className={primary}><Plus className="w-4 h-4" /> Create role</button>}
      </div>

      <div className="flex gap-2" role="tablist">
        {([['staff', `Staff (${staff.length})`, Users], ['roles', `Roles (${roles.length})`, ShieldCheck], ['attendance', 'Attendance', CalendarDays]] as const).map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${tab === id ? 'bg-emerald-700 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'staff' && (
        <div className="space-y-3">
          {staff.map((s) => (
            <div key={s.uid} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3" data-testid={`staff-${s.email}`}>
              <div className="min-w-0">
                <p className="font-bold text-sm text-slate-900">{s.name} <span className="ml-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">{roleName(s.staffRoleId)}</span></p>
                <p className="text-xs text-slate-500 truncate">{s.email}{s.phone ? ` · ${s.phone}` : ''}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setStaffForm({ uid: s.uid, name: s.name, email: s.email || '', phone: s.phone || '', roleId: s.staffRoleId || '', password: '' })} className={plain}><Edit3 className="w-3.5 h-3.5" /> Edit</button>
                <button type="button" disabled={busy} className={plain} onClick={async () => {
                  if (!window.confirm(`Give ${s.name} a new password? They are signed out and the old one stops working.`)) return;
                  const res = await run({ action: 'reset_password', uid: s.uid }, `New password ready for ${s.name}`);
                  if (res) setLogin({ email: res.email, password: res.password });
                }}><KeyRound className="w-3.5 h-3.5" /> New password</button>
                <span className="text-xs font-semibold text-slate-600 pl-1">{s.status === 'active' ? 'Login on' : 'Login off'}</span>
                <Switch on={s.status === 'active'} disabled={busy} label={`Login for ${s.name}`} testId={`staff-login-${s.email}`} onChange={(on) => void run({ action: 'update_staff', uid: s.uid, status: on ? 'active' : 'suspended' }, on ? `${s.name} can sign in` : `${s.name} can no longer sign in`)} />
              </div>
            </div>
          ))}
          {!staff.length && <p className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-xs text-slate-500">No staff yet. {roles.length ? 'Click "Add staff" to create the first login.' : 'Start in the Roles tab: create a role, then add staff.'}</p>}
          {withoutLogin.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
              <p className="text-xs font-bold text-amber-950">Saved earlier as agents. They never had a login; create one here.</p>
              {withoutLogin.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 text-xs text-amber-950">
                  <span className="truncate">{a.name} · {a.email}</span>
                  <button type="button" onClick={() => newStaff(a)} className={plain}>Create login</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'roles' && (
        <div className="grid md:grid-cols-2 gap-4">
          {roles.map((r) => {
            const on = STAFF_MODULES.filter((m) => r.permissions?.[m.id]);
            const people = staff.filter((s) => s.staffRoleId === r.id).length;
            return (
              <div key={r.id} className={`bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3 ${r.active ? '' : 'opacity-70'}`} data-testid={`role-${r.name}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">{r.name}</h3>
                    <p className="text-xs text-slate-500">{r.description || 'No description'} · {people} staff</p>
                  </div>
                  <Switch on={r.active} disabled={busy} label={`Role ${r.name}`} testId={`role-switch-${r.name}`} onChange={(active) => void run({ action: 'save_role', roleId: r.id, name: r.name, description: r.description, permissions: r.permissions, active }, active ? `"${r.name}" is on` : `"${r.name}" is off. Its staff cannot open anything.`)} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {on.map((m) => <span key={m.id} className="px-2 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-[10px] font-medium">{m.label}: {LEVEL_LABELS[r.permissions[m.id]!]}</span>)}
                </div>
                <div className="flex gap-2 pt-2 border-t border-slate-100">
                  <button type="button" onClick={() => setRoleDraft({ ...r })} className={plain}><Edit3 className="w-3.5 h-3.5" /> Edit access</button>
                  <button type="button" disabled={busy || people > 0} title={people ? 'Move its staff to another role first' : ''} onClick={() => { if (window.confirm(`Delete the role "${r.name}"?`)) void run({ action: 'delete_role', roleId: r.id }, 'Role deleted'); }} className={plain}><Trash2 className="w-3.5 h-3.5" /> Delete</button>
                </div>
              </div>
            );
          })}
          {!roles.length && <p className="md:col-span-2 bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-xs text-slate-500">No roles yet. Click "Create role" and start from a ready-made one such as Order Manager.</p>}
        </div>
      )}

      {tab === 'attendance' && <AttendanceReport roles={roles} staff={staff} />}

      {roleDraft && (
        <Modal wide title={roleDraft.isNew ? 'Create role' : `Edit role: ${roleDraft.name}`} onClose={() => setRoleDraft(null)}>
          <form onSubmit={saveRole} className="flex flex-col min-h-0">
            <div className="p-6 overflow-y-auto space-y-4">
              {roleDraft.isNew && (
                <div>
                  <p className="text-xs font-semibold text-slate-700 mb-1.5">Start from a ready-made role (you can change everything)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {ROLE_PRESETS.map((p) => <button key={p.name} type="button" onClick={() => setRoleDraft({ ...roleDraft, name: p.name, description: p.description, permissions: { ...p.permissions } })} className={plain}>{p.name}</button>)}
                  </div>
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-700">Role name
                  <input required minLength={2} maxLength={60} value={roleDraft.name || ''} onChange={(e) => setRoleDraft({ ...roleDraft, name: e.target.value })} placeholder="e.g. Delivery Desk" className={`${field} mt-1 font-normal`} />
                </label>
                <label className="text-xs font-semibold text-slate-700">What they do
                  <input maxLength={200} value={roleDraft.description || ''} onChange={(e) => setRoleDraft({ ...roleDraft, description: e.target.value })} placeholder="Optional" className={`${field} mt-1 font-normal`} />
                </label>
              </div>
              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100">
                {STAFF_MODULES.map((m) => {
                  const level = roleDraft.permissions?.[m.id] || 'off';
                  return (
                    <div key={m.id} className="p-3 flex flex-wrap items-center gap-x-3 gap-y-2" data-testid={`perm-${m.id}`}>
                      <Switch on={level !== 'off'} label={m.label} onChange={(on) => setLevel(m.id, on ? 'view' : 'off')} />
                      <div className="flex-1 min-w-[160px]">
                        <p className="text-xs font-bold text-slate-900">{m.label}</p>
                        <p className="text-[11px] text-slate-500">{level === 'off' ? 'Hidden from this role' : levelsFor(m).slice(0, levelsFor(m).indexOf(level) + 1).map((l) => m[l]).join('. ')}</p>
                      </div>
                      {level !== 'off' && (
                        <div className="flex rounded-xl border border-slate-300 overflow-hidden" role="group" aria-label={`${m.label} access`}>
                          {levelsFor(m).map((l) => (
                            <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(m.id, l)} className={`px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${level === l ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{LEVEL_LABELS[l]}</button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">Only you can open store settings, API keys, commission, bank details, audit logs, app releases and this page. No role can be given these.</p>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setRoleDraft(null)} className={plain}>Cancel</button>
              <button type="submit" disabled={busy} className={primary}>{busy ? 'Saving…' : 'Save role'}</button>
            </div>
          </form>
        </Modal>
      )}

      {staffForm && (
        <Modal title={staffForm.uid ? `Edit ${staffForm.name}` : 'Add staff'} onClose={() => setStaffForm(null)}>
          <form onSubmit={saveStaff} className="p-6 space-y-3 overflow-y-auto">
            <label className="block text-xs font-semibold text-slate-700">Name
              <input required minLength={2} value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} className={`${field} mt-1 font-normal`} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Login email
              <input required type="email" disabled={Boolean(staffForm.uid)} value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} className={`${field} mt-1 font-normal`} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Mobile (optional)
              <input type="tel" value={staffForm.phone} onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })} className={`${field} mt-1 font-normal`} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Role
              <select required value={staffForm.roleId} onChange={(e) => setStaffForm({ ...staffForm, roleId: e.target.value })} className={`${field} mt-1 font-normal`}>
                <option value="">Choose a role</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}{r.active ? '' : ' (off)'}</option>)}
              </select>
            </label>
            {!staffForm.uid && (
              <label className="block text-xs font-semibold text-slate-700">Password
                <input value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} placeholder="Leave empty and we make one" autoComplete="off" className={`${field} mt-1 font-normal`} />
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setStaffForm(null)} className={plain}>Cancel</button>
              <button type="submit" disabled={busy} className={primary}>{busy ? 'Saving…' : staffForm.uid ? 'Save' : 'Create login'}</button>
            </div>
          </form>
        </Modal>
      )}

      {login && (
        <Modal title="Login ready" onClose={() => setLogin(null)}>
          <div className="p-6 space-y-3 text-xs" data-testid="staff-login-ready">
            <p className="text-slate-600">Send this to the staff member now. The password is not shown again.</p>
            <pre className="p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-900 whitespace-pre-wrap break-all">{loginText}</pre>
            <button type="button" className={primary} onClick={async () => {
              try { await navigator.clipboard.writeText(loginText); addToast('Login details copied', 'success'); } catch { addToast('Copying is blocked here. Select the text and copy it.', 'warning'); }
            }}><Copy className="w-4 h-4" /> Copy</button>
          </div>
        </Modal>
      )}
    </div>
  );
};

/** One month of attendance, by role and person, with a single day's times on request. */
const AttendanceReport: React.FC<{ roles: StaffRole[]; staff: UserProfile[] }> = ({ roles, staff }) => {
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const [day, setDay] = useState(istToday());
  const [roleId, setRoleId] = useState('');
  const [records, setRecords] = useState<StaffAttendanceRecord[]>([]);

  useEffect(() => {
    if (!month) return;
    return onSnapshot(
      query(collection(db, 'staff_attendance'), where('date', '>=', `${month}-01`), where('date', '<=', `${month}-31`)),
      (s) => setRecords(s.docs.map((d) => ({ id: d.id, ...d.data() }) as StaffAttendanceRecord)),
      () => setRecords([])
    );
  }, [month]);

  // Everyone employed now, plus anyone with records this month (for example, since moved to another role).
  const people = useMemo(() => {
    const rows = new Map<string, { uid: string; name: string; roleId: string; roleName: string; days: number; minutes: number }>();
    const add = (uid: string, name: string, rid: string, rname: string) => {
      const key = `${uid}_${rid}`;
      if (!rows.has(key)) rows.set(key, { uid, name, roleId: rid, roleName: rname, days: 0, minutes: 0 });
      return rows.get(key)!;
    };
    for (const s of staff) if (s.status === 'active') add(s.uid, s.name, s.staffRoleId || '', roles.find((r) => r.id === s.staffRoleId)?.name || 'No role');
    for (const r of records) {
      const row = add(r.uid, r.name, r.roleId, r.roleName || 'No role');
      row.days += 1;
      row.minutes += r.minutes || 0;
    }
    return [...rows.values()].filter((p) => !roleId || p.roleId === roleId).sort((a, b) => a.roleName.localeCompare(b.roleName) || a.name.localeCompare(b.name));
  }, [staff, roles, records, roleId]);

  const status = (p: { uid: string; roleId: string }) => {
    const rec = records.find((r) => r.uid === p.uid && r.date === day && r.roleId === p.roleId);
    if (!rec) return { text: records.some((r) => r.uid === p.uid && r.date === day) ? 'Worked in another role' : 'Absent', tone: 'text-slate-400', times: '—' };
    const open = !rec.sessions[rec.sessions.length - 1]?.out;
    return {
      text: open ? (day === istToday() ? 'Working now' : 'Check-out missing') : `Present · ${formatMinutes(rec.minutes)}`,
      tone: open && day !== istToday() ? 'text-amber-700' : 'text-emerald-700',
      times: rec.sessions.map((s) => `${formatTime(s.in)} – ${s.out ? formatTime(s.out) : '…'}`).join(', '),
    };
  };

  const pickDay = (value: string) => {
    if (!value) return;
    setDay(value);
    setMonth(value.slice(0, 7));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-700">Day
          <input type="date" value={day} max={istToday()} onChange={(e) => pickDay(e.target.value)} className={`${field} mt-1 font-normal`} />
        </label>
        <label className="text-xs font-semibold text-slate-700">Role
          <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className={`${field} mt-1 font-normal`}>
            <option value="">All roles</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
      </div>
      <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto shadow-sm">
        <table className="w-full text-left text-xs text-slate-600" data-testid="attendance-table">
          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
            <tr><th className="p-3">Role</th><th className="p-3">Name</th><th className="p-3">This day</th><th className="p-3">In – Out</th><th className="p-3 text-right">Days this month</th><th className="p-3 text-right">Hours this month</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {people.map((p) => {
              const s = status(p);
              return (
                <tr key={`${p.uid}_${p.roleId}`}>
                  <td className="p-3 font-semibold text-slate-900">{p.roleName}</td><td className="p-3">{p.name}</td>
                  <td className={`p-3 font-semibold ${s.tone}`}>{s.text}</td><td className="p-3 whitespace-nowrap">{s.times}</td>
                  <td className="p-3 text-right">{p.days}</td><td className="p-3 text-right">{formatMinutes(p.minutes)}</td>
                </tr>
              );
            })}
            {!people.length && <tr><td colSpan={6} className="p-8 text-center text-slate-400">No attendance to show.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-500">Days with a missing check-out count as a day, but no hours are added for that part.</p>
    </div>
  );
};
