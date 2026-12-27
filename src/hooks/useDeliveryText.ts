import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';

/** The delivery charge in words, from the same setting that checkout uses. Empty until it is known. */
export const useDeliveryText = (): string => {
  const [text, setText] = useState('');
  useEffect(() => onSnapshot(doc(db, 'settings', 'financialPolicy'), (snap) => {
    const p: any = snap.data();
    // Same defaults as the server when a setting was never saved.
    const fee = Number(p?.shippingFeePaise ?? 9900);
    const free = Number(p?.freeShippingThresholdPaise ?? 149900);
    const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;
    if (!Number.isFinite(fee)) setText('');
    else if (fee === 0) setText('Free delivery on every order.');
    else if (p?.freeShippingEnabled !== false && free > 0) setText(`Delivery ${inr(fee)}. Free delivery on orders of ${inr(free)} and above.`);
    else setText(`Delivery ${inr(fee)} per order.`);
  }, () => setText('')), []);
  return text;
};

/** Sentences that older saved pages still hold; the charge they name is not the one checkout uses. */
const OLD_DELIVERY_TEXT = [
  'Free Express Dispatch on all certified organic input orders over ₹1,499 across India!',
  'Free express shipping on all domestic orders of ₹1,499 and above; ₹99 standard fee on smaller orders.',
];

/** Puts the real delivery charge wherever a page says {delivery}. */
export function fillDelivery<T>(value: T, deliveryText: string): T {
  if (typeof value === 'string') {
    let text: string = value;
    for (const old of OLD_DELIVERY_TEXT) text = text.replace(old, '{delivery}');
    return text.replaceAll('{delivery}', deliveryText || 'The delivery charge is shown at checkout.') as T;
  }
  if (Array.isArray(value)) return value.map((v) => fillDelivery(v, deliveryText)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillDelivery(v, deliveryText)])) as T;
  }
  return value;
}
