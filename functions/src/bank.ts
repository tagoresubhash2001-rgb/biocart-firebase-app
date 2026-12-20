import { HttpsError } from 'firebase-functions/v2/https';

/** Bank-detail helpers shared by vendor onboarding, settings and admin commercials. */
export function maskedBank(s: any) {
  const acc = String(s?.accountNumber || '');
  return { bankName: s?.bankName || '', ifscCode: s?.ifscCode || '', beneficiaryName: s?.beneficiaryName || '', accountType: s?.accountType || '',
    accountNumberMasked: acc.length > 4 ? `•••• ${acc.slice(-4)}` : '', hasBankDetails: Boolean(acc && s?.ifscCode),
    verificationStatus: s?.verificationStatus || (acc && s?.ifscCode ? 'verified' : 'missing') };
}

/**
 * Bank fields from a form: blank fields are dropped (a blank "account number" box means "keep the saved one",
 * never "erase it"), and filled ones are validated.
 */
export function cleanSettlementInput(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const str = (v: any) => (typeof v === 'string' || typeof v === 'number') ? String(v).trim() : '';
  const beneficiaryName = str(raw.beneficiaryName).slice(0, 120);
  const bankName = str(raw.bankName).slice(0, 120);
  const accountNumber = str(raw.accountNumber).replace(/[\s-]/g, '');
  const ifscCode = str(raw.ifscCode).toUpperCase().replace(/\s/g, '');
  const accountType = str(raw.accountType).toLowerCase();
  const cycle = str(raw.cycle);
  if (accountNumber) {
    if (!/^\d{9,18}$/.test(accountNumber)) throw new HttpsError('invalid-argument', 'Account number must be 9 to 18 digits.');
    out.accountNumber = accountNumber;
  }
  if (ifscCode) {
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode)) throw new HttpsError('invalid-argument', 'IFSC must be 11 characters, like SBIN0001234.');
    out.ifscCode = ifscCode;
  }
  if (beneficiaryName) out.beneficiaryName = beneficiaryName;
  if (bankName) out.bankName = bankName;
  if (accountType && ['savings', 'current'].includes(accountType)) out.accountType = accountType;
  if (cycle && ['weekly', 'biweekly', 'monthly'].includes(cycle)) out.cycle = cycle;
  return out;
}

export function maskedForAudit(s: Record<string, string> | null) {
  if (!s) return null;
  const { accountNumber, ...rest } = s;
  return { ...rest, ...(accountNumber ? { accountNumberMasked: `•••• ${accountNumber.slice(-4)}` } : {}) };
}
