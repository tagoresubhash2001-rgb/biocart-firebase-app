import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  Lock,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../context/AppContext';
import { AuthService, ConfirmationResult } from '../services/AuthService';
import { BioCartLogo } from '../components/ui/BioCartLogo';
import { opensAdminConsole, PortalIntent } from '../utils/authz';

interface PortalLoginPageProps {
  portal: PortalIntent;
}

export const PortalLoginPage: React.FC<PortalLoginPageProps> = ({ portal }) => {
  const {
    firebaseUser,
    isAuthenticated,
    isAuthenticating,
    userRole,
    authConflict,
    clearAuthConflict,
    setPortalIntent,
    loginWithEmail,
    registerWithEmail,
    loginWithGoogle,
    sendPhoneOtp,
    verifyPhoneOtp,
    resetPassword,
    logout,
  } = useAuth();
  const { setTab, setSubView, addToast } = useApp();

  const [mode, setMode] = useState<'login' | 'register' | 'phone' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [phoneStep, setPhoneStep] = useState<'input' | 'verify'>('input');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [byOtp, setByOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    setPortalIntent(portal);
    return () => {
      AuthService.clearRecaptcha('portal-recaptcha-container');
    };
  }, [portal, setPortalIntent]);

  // Direct authoritative redirect once authenticated without conflicts
  useEffect(() => {
    if (isAuthenticating || !isAuthenticated || authConflict) return;
    if (portal === 'admin' && opensAdminConsole(userRole)) {
      setSubView('admin');
      return;
    }
    if (portal === 'vendor' && userRole === 'vendor') {
      setSubView('vendor');
      return;
    }
    if (portal === 'customer') {
      if (opensAdminConsole(userRole)) setSubView('admin');
      else if (userRole === 'vendor') setSubView('vendor');
      else if (userRole === 'customer') setSubView('dashboard');
    }
  }, [isAuthenticating, isAuthenticated, authConflict, portal, userRole, setSubView]);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setBusy(true);
    try {
      setPortalIntent(portal);
      if (mode === 'forgot') {
        await resetPassword(email);
        setMode('login');
        return;
      }
      if (mode === 'register') {
        if (portal === 'admin') {
          setLocalError('Public registration is disabled for BioCart Administration.');
          return;
        }
        await registerWithEmail(email, password, name, undefined, undefined, portal);
        return;
      }
      await loginWithEmail(email, password, portal);
    } catch (err: any) {
      setLocalError(err?.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setLocalError('');
    setBusy(true);
    try {
      setPortalIntent(portal);
      const raw = phone.trim();
      const targetPhone = raw.startsWith('+') ? raw : `+91${raw.replace(/^0+/, '')}`;
      const res = await sendPhoneOtp(targetPhone, 'portal-recaptcha-container');
      setConfirmation(res);
      setPhoneStep('verify');
      setResendCooldown(45);
    } catch (err: any) {
      setLocalError(err?.message || 'Failed to send verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation) {
      setLocalError('OTP session expired. Request a new code.');
      setPhoneStep('input');
      return;
    }
    setLocalError('');
    setBusy(true);
    try {
      setPortalIntent(portal);
      await verifyPhoneOtp(confirmation, otp, portal);
      if (byOtp) addToast('You are signed in. Set a new password in your account settings, under Security.', 'success');
    } catch (err: any) {
      setLocalError(err?.message || 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const title =
    portal === 'admin'
      ? 'BioCart Admin Direct Login'
      : portal === 'vendor'
      ? 'BioCart Vendor Portal Sign-In'
      : 'Customer Account Sign-In';
  const subtitle =
    portal === 'admin'
      ? 'Owner, administrators and staff sign in here with their own email and password.'
      : portal === 'vendor'
      ? 'Sign in or create a dedicated Vendor account to complete onboarding and manage your store.'
      : 'Access your orders, saved addresses, and wishlist.';

  const wrongRoleSignedIn =
    isAuthenticated &&
    !isAuthenticating &&
    !authConflict &&
    ((portal === 'admin' && !opensAdminConsole(userRole)) ||
      (portal === 'vendor' && userRole !== 'vendor' && userRole !== 'admin' && userRole !== 'super_admin'));

  return (
    <div className="min-h-screen bg-[#f6faf7] flex items-center justify-center px-4 py-24">
      <div className="w-full max-w-md bg-white border border-emerald-100 rounded-3xl p-7 sm:p-8 shadow-xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <BioCartLogo size="md" showTagline={false} />
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
            {portal === 'admin' ? <ShieldCheck className="w-3.5 h-3.5" /> : portal === 'vendor' ? <Store className="w-3.5 h-3.5" /> : <User className="w-3.5 h-3.5" />}
            {portal === 'admin' ? 'Administrator Access' : portal === 'vendor' ? 'Vendor Partner Portal' : 'Customer Portal'}
          </span>
          <h1 className="font-display font-bold text-2xl text-slate-900">{title}</h1>
          <p className="text-xs text-slate-600 leading-relaxed">{subtitle}</p>
        </div>

        {(authConflict || wrongRoleSignedIn) && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3 text-xs text-amber-950" data-testid="portal-auth-conflict">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {authConflict
                    ? authConflict.status === 'unauthorized_admin'
                      ? 'Administrator Access Denied'
                      : 'Account Identity Conflict'
                    : portal === 'admin'
                    ? 'Signed in as non-administrator'
                    : 'Sell on BioCart with this account'}
                </p>
                <p className="mt-1 text-amber-900 leading-relaxed">
                  {authConflict
                    ? authConflict.message
                    : portal === 'admin'
                    ? `Currently signed in as ${firebaseUser?.email || firebaseUser?.phoneNumber} (${userRole}). Sign out to log in with an administrator account.`
                    : `Signed in as ${firebaseUser?.email || firebaseUser?.phoneNumber}. A shopper can also sell: tap "Become a seller" to open the seller form with this same account.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  clearAuthConflict();
                  await logout();
                }}
                className="px-3.5 py-2 bg-slate-900 text-white rounded-xl font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out &amp; Continue
              </button>
              {userRole === 'customer' && (
                <button
                  type="button"
                  onClick={() => setSubView('dashboard')}
                  className="px-3.5 py-2 bg-white border border-amber-300 text-amber-900 rounded-xl font-semibold cursor-pointer"
                >
                  Open Customer Account
                </button>
              )}
              {userRole === 'customer' && portal === 'vendor' && !authConflict && (
                <button
                  type="button"
                  onClick={() => { setSubView(null); setTab('vendor-onboarding'); }}
                  className="px-3.5 py-2 bg-[#004643] text-white rounded-xl font-bold cursor-pointer"
                >
                  Become a seller
                </button>
              )}
              {userRole === 'vendor' && (
                <button
                  type="button"
                  onClick={() => setSubView('vendor')}
                  className="px-3.5 py-2 bg-white border border-amber-300 text-amber-900 rounded-xl font-semibold cursor-pointer"
                >
                  Open Vendor Portal
                </button>
              )}
            </div>
          </div>
        )}

        {localError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
            {localError}
          </div>
        )}

        <div id="portal-recaptcha-container" />

        {mode === 'phone' && portal !== 'admin' ? (
          phoneStep === 'input' ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-700">Indian Mobile Number</label>
                <div className="mt-1 flex items-center bg-slate-50 border border-slate-200 rounded-xl overflow-hidden">
                  <span className="px-3 py-3 text-sm font-semibold text-slate-700 border-r border-slate-200">+91</span>
                  <input
                    type="tel"
                    required
                    placeholder="9876543210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/[^0-9\s-]/g, ''))}
                    className="w-full px-3 py-3 bg-transparent text-sm focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 bg-[#004643] hover:bg-[#003532] text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <span>{busy ? 'Sending OTP…' : 'Send Mobile OTP'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => { setMode('login'); setLocalError(''); }}
                className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center justify-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Use Email &amp; Password instead
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-700">Enter 6-digit SMS Code</label>
                <input
                  type="text"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••••"
                  className="mt-1 w-full py-3 px-4 text-center tracking-[0.45em] font-mono text-lg font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy || otp.length !== 6}
                className="w-full py-3 bg-[#004643] hover:bg-[#003532] text-white rounded-xl text-sm font-bold disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Verifying…' : 'Verify & Enter Portal'}
              </button>
              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void handleSendOtp()}
                  disabled={busy || resendCooldown > 0}
                  className="font-semibold text-[#004643] disabled:text-slate-400 hover:underline cursor-pointer disabled:cursor-not-allowed"
                >
                  {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
                </button>
                <button
                  type="button"
                  onClick={() => { setPhoneStep('input'); setOtp(''); setResendCooldown(0); }}
                  className="font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Change number
                </button>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed" data-testid="otp-help">
                No SMS after 1 minute? Check that the number is right and look in your phone's spam or blocked messages. You can also{' '}
                <button type="button" onClick={() => { setMode('login'); setPhoneStep('input'); setOtp(''); setLocalError(''); }} className="font-bold text-[#004643] underline cursor-pointer">sign in with Google or email</button>.
              </p>
            </form>
          )
        ) : (
          <form onSubmit={handleEmailSubmit} className="space-y-4">
            {mode === 'register' && portal !== 'admin' && (
              <div>
                <label className="text-xs font-semibold text-slate-700">Full Name / Contact Person</label>
                <div className="relative mt-1">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your Full Name"
                    className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
            )}
            <div>
              <label className="text-xs font-semibold text-slate-700">Email Address</label>
              <div className="relative mt-1">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={portal === 'admin' ? 'admin@biocart.in' : 'you@example.com'}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>
            {mode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">Password</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('forgot')}
                      className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative mt-1">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 bg-[#004643] hover:bg-[#003532] text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <span>
                {busy
                  ? 'Please wait…'
                  : mode === 'register'
                  ? (portal === 'vendor' ? 'Create Vendor Account' : 'Create Account')
                  : mode === 'forgot'
                  ? 'Send Reset Link'
                  : portal === 'admin'
                  ? 'Sign In to Admin Dashboard'
                  : portal === 'vendor'
                  ? 'Sign In to Vendor Portal'
                  : 'Sign In'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}

        {mode === 'forgot' && portal !== 'admin' && (
          <button
            type="button"
            onClick={() => { setMode('phone'); setPhoneStep('input'); setLocalError(''); setByOtp(true); }}
            className="w-full py-2.5 px-4 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-sm font-semibold text-emerald-900 inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Phone className="w-4 h-4" /> Use mobile OTP instead
          </button>
        )}

        {mode === 'login' && (
          <div className="space-y-2.5">
            <div className="relative flex items-center justify-center my-2">
              <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-200" /></div>
              <span className="relative px-3 bg-white text-[11px] font-semibold uppercase text-slate-400">or</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                setLocalError('');
                try {
                  setPortalIntent(portal);
                  await loginWithGoogle(portal);
                } catch (err: any) {
                  setLocalError(err?.message || 'Google sign-in failed.');
                }
              }}
              className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer"
            >
              Continue with Google
            </button>
            {portal !== 'admin' && (
              <button
                type="button"
                onClick={() => { setMode('phone'); setPhoneStep('input'); setLocalError(''); }}
                className="w-full py-2.5 px-4 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-xs font-semibold text-emerald-900 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Phone className="w-3.5 h-3.5" /> Sign in / Register with Mobile OTP
              </button>
            )}
          </div>
        )}

        <div className="pt-4 border-t border-slate-100 flex flex-col gap-2 text-center text-xs text-slate-500">
          {portal !== 'admin' && (
            <div>
              {mode === 'register' ? (
                <>
                  Already have an account?{' '}
                  <button type="button" onClick={() => setMode('login')} className="font-bold text-emerald-800 hover:underline cursor-pointer">
                    Sign In
                  </button>
                </>
              ) : (
                <>
                  {portal === 'vendor' ? 'New vendor partner?' : "Don't have an account?"}{' '}
                  <button type="button" onClick={() => setMode('register')} className="font-bold text-emerald-800 hover:underline cursor-pointer">
                    {portal === 'vendor' ? 'Register as Vendor' : 'Register'}
                  </button>
                </>
              )}
            </div>
          )}
          <div className="flex items-center justify-center gap-4 text-[11px]">
            {portal !== 'vendor' && (
              <button type="button" onClick={() => { setSubView(null); setTab('vendor-onboarding'); }} className="hover:text-emerald-800 font-semibold cursor-pointer">
                Vendor Onboarding
              </button>
            )}
            <button type="button" onClick={() => { setSubView(null); setTab('home'); }} className="hover:text-emerald-800 font-semibold cursor-pointer">
              Return to Store
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
