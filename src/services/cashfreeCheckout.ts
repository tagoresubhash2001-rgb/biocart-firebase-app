/**
 * Opens Cashfree's hosted checkout (JS SDK v3).
 *
 * Root cause note for UPI app handoff:
 *  - Inside Cashfree's `_modal` (an iframe), mobile browsers and Android WebViews cannot reliably
 *    launch external UPI app intents (PhonePe, Google Pay, Paytm, BHIM via `upi://` / `intent://`),
 *    so Cashfree falls back to showing a QR code on the same phone.
 *  - Using `redirectTarget: '_self'` opens Cashfree's full hosted payment page in the top-level
 *    browser context where UPI app intents hand off natively, while keeping QR/other methods as fallback.
 *  - Desktop browsers keep `_modal` by default so scanning the QR with a phone works seamlessly,
 *    with an explicit option (`preferFullPage`) to open full-page checkout on any device if desired.
 */
export interface CashfreeCheckoutResult {
  error?: { message?: string; code?: string };
  redirect?: boolean;
  paymentDetails?: unknown;
  mode?: 'full_page' | 'modal';
}

export interface OpenCashfreeOptions {
  /** Force full-page redirect checkout (recommended when user explicitly requests UPI app handoff). */
  preferFullPage?: boolean;
}

const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';

export function isPhoneOrTablet(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  // iPads / Android tablets requesting "Desktop site" still report touch + coarse pointer.
  if (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1) {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    const narrowViewport = window.matchMedia('(max-width: 900px)').matches;
    if (coarsePointer && narrowViewport) return true;
  }
  return false;
}

export function isCashfreeReady(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).Cashfree === 'function';
}

/** Ensures Cashfree JS SDK v3 is loaded (handles deferred script race and slow networks). */
export async function ensureCashfreeReady(timeoutMs = 8000): Promise<boolean> {
  if (isCashfreeReady()) return true;
  if (typeof document === 'undefined') return false;

  const existing = document.querySelector<HTMLScriptElement>(`script[src*="sdk.cashfree.com/js/v3/cashfree.js"]`);
  if (!existing) {
    const s = document.createElement('script');
    s.src = CASHFREE_SDK_URL;
    s.async = true;
    document.head.appendChild(s);
  }

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (isCashfreeReady()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return isCashfreeReady();
}

export async function openCashfreeCheckout(
  paymentSessionId: string,
  environment?: string,
  options?: OpenCashfreeOptions
): Promise<CashfreeCheckoutResult> {
  if (!paymentSessionId || typeof paymentSessionId !== 'string') {
    return { error: { message: 'Missing payment session. Please try again.' } };
  }
  const ready = await ensureCashfreeReady();
  if (!ready) {
    return { error: { message: 'The payment gateway could not load. Check your internet or ad-blocker and try again.' } };
  }

  const mode = environment === 'PRODUCTION' ? 'production' : 'sandbox';
  const fullPage = Boolean(options?.preferFullPage) || isPhoneOrTablet();

  try {
    const cashfree = (window as any).Cashfree({ mode });
    const result = await cashfree.checkout({
      paymentSessionId,
      redirectTarget: fullPage ? '_self' : '_modal',
    });
    if (result?.error) {
      return { error: result.error, mode: fullPage ? 'full_page' : 'modal' };
    }
    if (fullPage) {
      return { ...(result || {}), redirect: true, mode: 'full_page' };
    }
    return { ...(result || {}), mode: 'modal' };
  } catch (err: any) {
    return {
      error: { message: err?.message || 'Could not open Cashfree checkout. Please try again.' },
      mode: fullPage ? 'full_page' : 'modal',
    };
  }
}

/** Cashfree sends the customer back with ?payment=<our order id>. */
export function paymentReturnId(): string {
  if (typeof window === 'undefined') return '';
  const id = new URLSearchParams(window.location.search).get('payment') || '';
  return /^[A-Za-z0-9_-]{3,64}$/.test(id) ? id : '';
}

/** Removes ?payment= so a refresh does not check again. */
export function clearPaymentReturn(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.delete('payment');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
