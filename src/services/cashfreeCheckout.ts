/**
 * Opens Cashfree's hosted checkout.
 *
 * On phones and tablets it must be a full page: Cashfree lists PhonePe, Google Pay, Paytm and other UPI
 * apps only when its page is opened in the mobile browser itself. Inside the pop-up (an iframe) the
 * customer gets a QR code on the same phone that would have to scan it. On computers the pop-up stays,
 * because scanning the QR with a phone is the right flow there.
 */
export interface CashfreeCheckoutResult {
  error?: { message?: string };
  redirect?: boolean;
  paymentDetails?: unknown;
}

export function isPhoneOrTablet(): boolean {
  const ua = navigator.userAgent;
  // iPads identify themselves as Macs, but Macs have no touch screen.
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function isCashfreeReady(): boolean {
  return typeof (window as any).Cashfree === 'function';
}

export async function openCashfreeCheckout(paymentSessionId: string, environment?: string): Promise<CashfreeCheckoutResult> {
  const cashfree = (window as any).Cashfree({ mode: environment === 'PRODUCTION' ? 'production' : 'sandbox' });
  const fullPage = isPhoneOrTablet();
  const result = await cashfree.checkout({ paymentSessionId, redirectTarget: fullPage ? '_self' : '_modal' });
  return fullPage && !result?.error ? { ...result, redirect: true } : result || {};
}

/** Cashfree sends the customer back with ?payment=<our order id>. */
export function paymentReturnId(): string {
  const id = new URLSearchParams(window.location.search).get('payment') || '';
  return /^[A-Za-z0-9_-]{3,64}$/.test(id) ? id : '';
}

/** Removes ?payment= so a refresh does not check again. */
export function clearPaymentReturn(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('payment');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
