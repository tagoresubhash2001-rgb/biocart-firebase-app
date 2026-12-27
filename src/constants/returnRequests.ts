/** Keep RETURN_REASONS and RETURN_WINDOW_DAYS in step with functions/src/returns.ts. */
export const RETURN_REASONS = ['Damaged or leaking', 'Wrong product', 'Item missing', 'Quality problem'];
export const RETURN_WINDOW_DAYS = 7;

export const RETURN_STATUS: Record<string, string> = {
  requested: 'Waiting for BioCart',
  refunded: 'Accepted, refund started',
  replacement_approved: 'Accepted, replacement coming',
  rejected: 'Not accepted',
};

export const returnWindowOpen = (deliveredAt: unknown) => {
  const t = new Date(String(deliveredAt || '')).getTime();
  return Number.isFinite(t) && Date.now() - t <= RETURN_WINDOW_DAYS * 86400_000;
};
