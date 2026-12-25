import React, { useEffect, useState } from 'react';
import { collection, getCountFromServer, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ArrowRight, Clock, KeyRound, LogIn, LogOut } from 'lucide-react';
import { db, functions } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useStaffAccess } from '../../contexts/StaffAccessContext';
import { useApp } from '../../context/AppContext';
import { formatMinutes, formatTime, istToday, LEVEL_LABELS, SECTION_MODULE, STAFF_MODULES, StaffAttendanceRecord, StaffModule } from '../../utils/staffAccess';
import type { AdminSection } from './AdminLayout';

/** What is waiting in a feature right now. Count queries read no documents, so this stays cheap. */
const WAITING: Partial<Record<StaffModule, { label: string; collection: string; field: string; values: string[] }>> = {
  orders: { label: 'orders to process', collection: 'orders', field: 'status', values: ['confirmed', 'processing'] },
  approvals: { label: 'waiting for review', collection: 'vendor_catalog_submissions', field: 'status', values: ['PENDING_REVIEW', 'UNDER_REVIEW'] },
  vendors: { label: 'stores waiting for approval', collection: 'vendors', field: 'status', values: ['pending'] },
  messages: { label: 'unread messages', collection: 'contact_messages', field: 'status', values: ['unread'] },
  finance: { label: 'payouts to pay', collection: 'vendor_settlements', field: 'status', values: ['ready_for_payment'] },
};

const AttendanceCard: React.FC<{ uid: string }> = ({ uid }) => {
  const { addToast } = useApp();
  const [date, setDate] = useState(istToday());
  const [record, setRecord] = useState<StaffAttendanceRecord | null>(null);
  const [busy, setBusy] = useState(false);

  // A console left open overnight moves on to the new day.
  useEffect(() => {
    const t = setInterval(() => setDate(istToday()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(
    () => onSnapshot(
      query(collection(db, 'staff_attendance'), where('uid', '==', uid), where('date', '==', date)),
      (snap) => setRecord(snap.empty ? null : ({ id: snap.docs[0].id, ...snap.docs[0].data() } as StaffAttendanceRecord)),
      () => setRecord(null)
    ),
    [uid, date]
  );

  const last = record?.sessions[record.sessions.length - 1];
  const working = Boolean(last && !last.out);
  const mark = async (action: 'check_in' | 'check_out') => {
    setBusy(true);
    try {
      await httpsCallable(functions, 'staffAttendance')({ action });
      addToast(action === 'check_in' ? 'Checked in. Have a good day!' : 'Checked out. Your hours are saved.', 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not save attendance. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4" data-testid="attendance-card">
      <div className="flex items-center gap-3">
        <div className={`p-2.5 rounded-xl ${working ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}><Clock className="w-5 h-5" /></div>
        <div>
          <h2 className="font-bold text-sm text-slate-900">
            {working ? `Working since ${formatTime(last!.in)}` : record ? `Checked out at ${formatTime(last!.out!)}` : 'Not checked in today'}
          </h2>
          <p className="text-xs text-slate-500">{record && record.minutes > 0 ? `Saved today: ${formatMinutes(record.minutes)}` : 'Mark when you start and finish work each day.'}</p>
        </div>
      </div>
      <div className="flex gap-2">
        {!working && (
          <button type="button" disabled={busy} onClick={() => void mark('check_in')} className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer">
            <LogIn className="w-4 h-4" /> {record ? 'Check in again' : 'Check in'}
          </button>
        )}
        {/* Also offered with no record today: it closes a shift that ran past midnight. */}
        {(working || !record) && (
          <button type="button" disabled={busy} onClick={() => void mark('check_out')} className="px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer">
            <LogOut className="w-4 h-4" /> Check out
          </button>
        )}
      </div>
    </section>
  );
};

const NewPasswordCard: React.FC = () => {
  const { changePassword } = useAuth();
  const { addToast } = useApp();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) {
      addToast('New password needs at least 8 characters with letters and numbers.', 'warning');
      return;
    }
    setBusy(true);
    try {
      await changePassword(current, next); // shows its own success or error message
      await httpsCallable(functions, 'clearMustChangePassword')({});
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };

  const input = 'w-full p-2.5 bg-white border border-amber-300 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none';
  return (
    <form onSubmit={save} className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-3" data-testid="staff-new-password">
      <h2 className="font-bold text-sm text-amber-950 flex items-center gap-2"><KeyRound className="w-4 h-4" /> Set your own password</h2>
      <p className="text-xs text-amber-900">You are using the password the owner gave you. Choose one that only you know.</p>
      <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2">
        <input type="password" required autoComplete="current-password" aria-label="Current password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} />
        <input type="password" required autoComplete="new-password" aria-label="New password" placeholder="New password (8+ letters and numbers)" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
        <button type="submit" disabled={busy} className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer">{busy ? 'Saving…' : 'Save password'}</button>
      </div>
    </form>
  );
};

export const StaffDashboard: React.FC<{ onNavigate: (section: AdminSection) => void }> = ({ onNavigate }) => {
  const { userProfile } = useAuth();
  const { role, level, mustChangePassword } = useStaffAccess();
  const [counts, setCounts] = useState<Partial<Record<StaffModule, number>>>({});

  const mine = STAFF_MODULES.filter((m) => level(m.id) !== 'off');
  const mineKey = mine.map((m) => m.id).join(',');

  useEffect(() => {
    let live = true;
    setCounts({});
    for (const m of mine) {
      const w = WAITING[m.id];
      if (!w) continue;
      getCountFromServer(query(collection(db, w.collection), where(w.field, 'in', w.values)))
        .then((s) => { if (live) setCounts((c) => ({ ...c, [m.id]: s.data().count })); })
        .catch(() => undefined); // the tile simply shows no number
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mineKey]);

  const openModule = (id: StaffModule) => {
    const section = (Object.keys(SECTION_MODULE) as AdminSection[]).find((s) => SECTION_MODULE[s] === id);
    if (section) onNavigate(section);
  };

  return (
    <div className="space-y-6" data-testid="staff-dashboard">
      <div>
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">Welcome, {userProfile?.name}</h1>
        <p className="text-xs text-slate-500">{role?.name}{role?.description ? ` · ${role.description}` : ''}</p>
      </div>

      {mustChangePassword && <NewPasswordCard />}
      {userProfile && <AttendanceCard uid={userProfile.uid} />}

      <div>
        <h2 className="text-sm font-bold text-slate-900 mb-3">Your work</h2>
        {mine.length === 0 ? (
          <p className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center text-xs text-slate-500">No features are switched on for your role yet. Ask the BioCart owner.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {mine.map((m) => {
              const count = counts[m.id];
              return (
                <button key={m.id} type="button" onClick={() => openModule(m.id)} data-testid={`staff-tile-${m.id}`} className="text-left bg-white border border-slate-200 hover:border-emerald-400 rounded-2xl p-5 shadow-sm transition-colors cursor-pointer group">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900">{m.label}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">{LEVEL_LABELS[level(m.id)]}</span>
                  </div>
                  {count !== undefined && (
                    <p className="mt-3 text-slate-600 text-xs"><strong className="text-2xl text-slate-900 mr-1.5">{count}</strong>{WAITING[m.id]!.label}</p>
                  )}
                  <p className="mt-3 text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">Open <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" /></p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
