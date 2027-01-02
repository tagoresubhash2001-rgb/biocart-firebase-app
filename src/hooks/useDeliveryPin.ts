import { useSyncExternalStore } from 'react';
import { ShippingService } from '../services/ShippingService';

/** The PIN code the shopper typed, kept on this device and shared by every place that shows it. */
export interface DeliveryPin { pin: string; serviceable: boolean; cod: boolean; city: string; message: string }

const KEY = 'biocart-delivery-pin';
const listeners = new Set<() => void>();
let current: DeliveryPin | null = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    return /^\d{6}$/.test(saved?.pin) ? saved : null;
  } catch { return null; }
})();

const save = (next: DeliveryPin | null) => {
  current = next;
  try { if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* private window */ }
  listeners.forEach((l) => l());
};

/** Asks EKART whether it delivers there. Throws with a message for the shopper when that could not be checked. */
export async function checkDeliveryPin(pin: string): Promise<DeliveryPin> {
  if (!/^[1-9]\d{5}$/.test(pin)) throw new Error('Enter a 6-digit PIN code.');
  let r;
  try { r = await ShippingService.checkPincode(pin); } catch { throw new Error('Could not check this PIN code right now. Please try again.'); }
  if (!r.success) throw new Error(r.message || 'Enter a valid PIN code.');
  const next = { pin, serviceable: r.serviceable, cod: r.cod, city: r.city || '', message: r.message || '' };
  save(next);
  return next;
}

export const useDeliveryPin = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current);
