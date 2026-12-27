/**
 * Ledger + wallet writes. Every entry has a deterministic document id, so a
 * retried transaction or a duplicate webhook can never book the same money twice.
 *
 * Vendor wallet buckets (vendor_wallets/{vendorId}):
 *   pending     – earned on a paid order, not delivered yet
 *   available   – delivered (+ hold days) → will go into the next Tuesday cycle
 *   settling    – inside a settlement that is ready for payment
 *   paidOut     – paid to the vendor's bank (UTR recorded)
 *   adjustmentDue – refunds after settlement, deducted from the next cycle
 * Company wallet: company_wallet/main.
 */
import { Transaction } from 'firebase-admin/firestore';
import { db, FieldValue, nowIso, rupees } from './core';

export type EarningsState =
  | 'none' | 'pending' | 'awaiting_cod_remittance' | 'eligible' | 'in_settlement' | 'settled' | 'reversed';

const ledgerRef = (id: string) => db().collection('financial_ledger').doc(id.replace(/[\/]/g, '_'));
const walletRef = (vendorId: string) => db().collection('vendor_wallets').doc(vendorId);
const companyRef = () => db().collection('company_wallet').doc('main');

function entry(t: Transaction, id: string, data: Record<string, any>) {
  t.set(ledgerRef(id), { id, ...data, createdAt: nowIso() });
}

/** Book a confirmed (paid or COD-confirmed) order. Caller guarantees it runs once (financialsAllocated guard). */
export function bookOrderAllocation(t: Transaction, order: any, subOrders: Array<{ vendorId: string; data: any }>) {
  const orderId = order.id;
  for (const so of subOrders) {
    const v = so.data;
    entry(t, `${orderId}_${so.vendorId}_sale`, {
      orderId, orderNumber: orderId, vendorId: so.vendorId, account: `vendor:${so.vendorId}`,
      entryType: 'vendor_sale_credit', direction: 'credit', bucket: 'pending', status: 'pending',
      amountPaise: v.vendorPayablePaise,
      description: `Order ${orderId}: vendor share ₹${rupees(v.vendorPayablePaise)} (product value ₹${rupees(v.commissionBasePaise)}, commission ${v.commissionRateBps / 100}%)`,
      metadata: { subtotalPaise: v.subtotalPaise, commissionPaise: v.commissionPaise, commissionRateBps: v.commissionRateBps },
    });
    t.set(walletRef(so.vendorId), {
      vendorId: so.vendorId,
      pending: FieldValue.increment(v.vendorPayablePaise),
      pendingBalance: FieldValue.increment(v.vendorPayablePaise),
      lifetimeGross: FieldValue.increment(v.subtotalPaise),
      lifetimeCommission: FieldValue.increment(v.commissionPaise),
      updatedAt: nowIso(),
    }, { merge: true });

    if (v.commissionPaise > 0) {
      entry(t, `${orderId}_${so.vendorId}_commission`, {
        orderId, orderNumber: orderId, vendorId: so.vendorId, account: 'company',
        entryType: 'platform_commission_earned', direction: 'credit', status: 'settled',
        amountPaise: v.commissionPaise, description: `Order ${orderId}: commission from ${so.vendorId}`,
      });
    }
  }
  const shipping = order.shippingAmountPaise || 0;
  if (shipping > 0) {
    entry(t, `${orderId}_shipping`, {
      orderId, orderNumber: orderId, account: 'company', entryType: 'shipping_income', direction: 'credit',
      status: 'settled', amountPaise: shipping, description: `Order ${orderId}: shipping charge`,
    });
  }
  const subsidy = subOrders.reduce((s, so) => s + (so.data.platformFundedDiscountPaise || 0), 0);
  if (subsidy > 0) {
    entry(t, `${orderId}_coupon_subsidy`, {
      orderId, orderNumber: orderId, account: 'company', entryType: 'platform_coupon_subsidy', direction: 'debit',
      status: 'settled', amountPaise: subsidy, description: `Order ${orderId}: BioCart-funded coupon ${order.couponCode || ''}`,
    });
  }
  const commission = subOrders.reduce((s, so) => s + (so.data.commissionPaise || 0), 0);
  t.set(companyRef(), {
    commissionEarnedPaise: FieldValue.increment(commission),
    shippingIncomePaise: FieldValue.increment(shipping),
    couponSubsidyPaise: FieldValue.increment(subsidy),
    customerCollectionsPaise: FieldValue.increment(order.totalAmountPaise || 0),
    updatedAt: nowIso(),
  }, { merge: true });
}

/** What the vendor actually receives for a sub-order: their share minus the EKART courier charge(s). */
export function netPayablePaise(so: any): number {
  return Math.max(0, shareAfterCourierPaise(so));
}

/** Share minus courier charge(s). Below zero when the courier costs more than the seller's share. */
export function shareAfterCourierPaise(so: any): number {
  return (Number(so?.vendorPayablePaise) || 0) - (Number(so?.courierChargePaise) || 0);
}

/**
 * EKART courier charge (forward or RTO) is the vendor's cost: it is taken from the vendor's money for
 * this order, from whichever bucket that money is in now. Deterministic id = booked once.
 * shareBeforePaise = shareAfterCourierPaise() before this charge; needed once the order is delivered.
 */
export type CourierEntryKind = 'forward' | 'rto' | 'correction' | 'hold' | 'adjust' | 'release';
const COURIER_ENTRY: Record<CourierEntryKind, { type: string; label: string }> = {
  forward: { type: 'courier_charge', label: 'delivery charge' },
  rto: { type: 'courier_rto_charge', label: 'return (RTO) charge' },
  correction: { type: 'courier_charge', label: 'charge correction' },
  // held from the vendor's share the moment the order is paid (estimate from the rate card)
  hold: { type: 'courier_charge_held', label: 'delivery charge held (estimate)' },
  // estimate replaced by the real charge when the parcel is booked (+ = more held, − = given back)
  adjust: { type: 'courier_charge_adjusted', label: 'delivery charge adjusted to actual' },
  // order cancelled before it was shipped: the hold goes back to the vendor
  release: { type: 'courier_charge_released', label: 'delivery charge hold released' },
};

export function bookCourierCharge(t: Transaction, orderId: string, vendorId: string, kind: CourierEntryKind, amountPaise: number, state: EarningsState, idSuffix = '', shareBeforePaise = Math.max(0, amountPaise)) {
  if (!amountPaise) return;
  const w: Record<string, any> = { updatedAt: nowIso(), lifetimeCourierCharges: FieldValue.increment(amountPaise) };
  let bucket = 'pending';
  if (state === 'pending' || state === 'awaiting_cod_remittance') {
    w.pending = FieldValue.increment(-amountPaise); w.pendingBalance = FieldValue.increment(-amountPaise);
  } else if (state === 'eligible') {
    // `available` holds this order's share only down to zero; anything beyond that is owed from the next payout.
    const after = shareBeforePaise - amountPaise;
    const available = Math.max(0, after) - Math.max(0, shareBeforePaise);
    const owed = Math.max(0, -after) - Math.max(0, -shareBeforePaise);
    w.available = FieldValue.increment(available); w.availableBalance = FieldValue.increment(available); bucket = 'available';
    if (owed) w.adjustmentDue = FieldValue.increment(owed);
  } else {
    w.adjustmentDue = FieldValue.increment(amountPaise); bucket = 'adjustment_due';
  }
  t.set(walletRef(vendorId), w, { merge: true });
  entry(t, `${orderId}_${vendorId}_courier_${kind}${idSuffix}`, {
    orderId, orderNumber: orderId, vendorId, account: `vendor:${vendorId}`,
    entryType: COURIER_ENTRY[kind].type, direction: amountPaise > 0 ? 'debit' : 'credit', bucket, status: 'settled',
    amountPaise, description: `Order ${orderId}: EKART ${COURIER_ENTRY[kind].label} ₹${rupees(Math.abs(amountPaise))} (${amountPaise > 0 ? 'paid by seller' : 'returned to seller'})`,
  });
  t.set(companyRef(), { courierChargesFromVendorsPaise: FieldValue.increment(amountPaise), updatedAt: nowIso() }, { merge: true });
}

/**
 * Move a delivered sub-order's earnings from pending → available (eligible for the next cycle).
 * When the courier cost more than the seller's share, nothing becomes available and the shortfall moves
 * from pending to adjustmentDue, so the next payout recovers it instead of leaving a minus in pending.
 */
export function bookEarningsEligible(t: Transaction, orderId: string, vendorId: string, sharePaise: number) {
  const payablePaise = Math.max(0, sharePaise);
  const shortfall = payablePaise - sharePaise;
  entry(t, `${orderId}_${vendorId}_eligible`, {
    orderId, orderNumber: orderId, vendorId, account: `vendor:${vendorId}`,
    entryType: 'pending_earnings_cleared', direction: 'transfer', bucket: 'available', status: 'settled',
    amountPaise: payablePaise,
    description: shortfall > 0
      ? `Order ${orderId}: delivered — courier cost ₹${rupees(shortfall)} more than the seller's share; deducted from the next payout`
      : `Order ${orderId}: delivered — earnings eligible for weekly settlement`,
  });
  t.set(walletRef(vendorId), {
    pending: FieldValue.increment(-sharePaise),
    pendingBalance: FieldValue.increment(-sharePaise),
    ...(shortfall > 0 ? { adjustmentDue: FieldValue.increment(shortfall) } : {}),
    available: FieldValue.increment(payablePaise),
    availableBalance: FieldValue.increment(payablePaise),
    updatedAt: nowIso(),
  }, { merge: true });
}

/** Reverse one vendor sub-order's money according to where its earnings currently sit. */
export function bookSubOrderReversal(
  t: Transaction, refundId: string, orderId: string, vendorId: string, so: any, state: EarningsState,
) {
  const share = so.vendorPayablePaise || 0;
  const courier = Number(so.courierChargePaise) || 0;
  const payable = share - courier; // what this order added to `pending`
  // After delivery `available` holds only what was above zero; a shortfall is already in adjustmentDue.
  const inWallet = Math.max(0, payable);
  const alreadyOwed = inWallet - payable;
  const commission = so.commissionPaise || 0;
  if (state === 'none' || state === 'reversed') return;
  const w: Record<string, any> = {
    updatedAt: nowIso(), lifetimeGross: FieldValue.increment(-(so.subtotalPaise || 0)), lifetimeCommission: FieldValue.increment(-commission),
    lifetimeReversedPaise: FieldValue.increment(share), reversedOrderCount: FieldValue.increment(1),
  };
  let bucket = 'pending';
  if (state === 'pending' || state === 'awaiting_cod_remittance') {
    w.pending = FieldValue.increment(-payable); w.pendingBalance = FieldValue.increment(-payable);
  } else if (state === 'eligible') {
    w.available = FieldValue.increment(-inWallet); w.availableBalance = FieldValue.increment(-inWallet); bucket = 'available';
  } else {
    bucket = 'adjustment_due'; // already inside a settlement or paid out → recover from the next cycle
  }
  // The courier was already used, so its charge stays the seller's cost even though the sale is reversed:
  // it is recovered from the next settlement.
  const owed = bucket === 'pending' ? courier : courier - alreadyOwed + (bucket === 'adjustment_due' ? inWallet : 0);
  if (owed !== 0) w.adjustmentDue = FieldValue.increment(owed);
  t.set(walletRef(vendorId), w, { merge: true });
  entry(t, `${refundId}_${vendorId}_reversal`, {
    orderId, orderNumber: orderId, vendorId, refundId, account: `vendor:${vendorId}`,
    entryType: 'refund_reversal', direction: 'debit', bucket, status: 'settled', amountPaise: inWallet,
    description: `Refund ${refundId}: vendor share reversed (${bucket === 'adjustment_due' ? 'deducted from next settlement' : 'removed from ' + bucket})`,
  });
  if (commission > 0) {
    entry(t, `${refundId}_${vendorId}_commission_reversal`, {
      orderId, orderNumber: orderId, vendorId, refundId, account: 'company', entryType: 'platform_commission_reversed',
      direction: 'debit', status: 'settled', amountPaise: commission, description: `Refund ${refundId}: commission reversed`,
    });
  }
  const subsidy = so.platformFundedDiscountPaise || 0;
  t.set(companyRef(), {
    commissionEarnedPaise: FieldValue.increment(-commission),
    couponSubsidyPaise: FieldValue.increment(-subsidy),
    updatedAt: nowIso(),
  }, { merge: true });
}

export interface SubOrderMoney { subtotalPaise: number; platformFundedDiscountPaise: number; commissionPaise: number; vendorPayablePaise: number }

/**
 * The seller refused some items of a new order: takes that part of the sale back out.
 * New orders always have their money in `pending`. The courier hold is adjusted separately (bookCourierCharge).
 */
export function bookPartialReversal(t: Transaction, refundId: string, orderId: string, vendorId: string, part: SubOrderMoney) {
  t.set(walletRef(vendorId), {
    pending: FieldValue.increment(-part.vendorPayablePaise), pendingBalance: FieldValue.increment(-part.vendorPayablePaise),
    lifetimeGross: FieldValue.increment(-part.subtotalPaise), lifetimeCommission: FieldValue.increment(-part.commissionPaise),
    lifetimeReversedPaise: FieldValue.increment(part.vendorPayablePaise), updatedAt: nowIso(),
  }, { merge: true });
  entry(t, `${refundId}_${vendorId}_reversal`, {
    orderId, orderNumber: orderId, vendorId, refundId, account: `vendor:${vendorId}`,
    entryType: 'refund_reversal', direction: 'debit', bucket: 'pending', status: 'settled', amountPaise: part.vendorPayablePaise,
    description: `Refund ${refundId}: vendor share of the items the seller could not supply (removed from pending)`,
  });
  if (part.commissionPaise > 0) {
    entry(t, `${refundId}_${vendorId}_commission_reversal`, {
      orderId, orderNumber: orderId, vendorId, refundId, account: 'company', entryType: 'platform_commission_reversed',
      direction: 'debit', status: 'settled', amountPaise: part.commissionPaise, description: `Refund ${refundId}: commission reversed`,
    });
  }
  t.set(companyRef(), {
    commissionEarnedPaise: FieldValue.increment(-part.commissionPaise),
    couponSubsidyPaise: FieldValue.increment(-part.platformFundedDiscountPaise),
    updatedAt: nowIso(),
  }, { merge: true });
}

export function bookShippingReversal(t: Transaction, refundId: string, orderId: string, shippingPaise: number) {
  if (shippingPaise <= 0) return;
  entry(t, `${refundId}_shipping_reversal`, {
    orderId, orderNumber: orderId, refundId, account: 'company', entryType: 'shipping_income_reversed',
    direction: 'debit', status: 'settled', amountPaise: shippingPaise, description: `Refund ${refundId}: shipping refunded`,
  });
  t.set(companyRef(), { shippingIncomePaise: FieldValue.increment(-shippingPaise), updatedAt: nowIso() }, { merge: true });
}

export function bookCustomerRefund(t: Transaction, refundId: string, orderId: string, amountPaise: number, saleBooked: boolean) {
  // Money for an order that was already closed was never booked as a sale, so sending it back is no loss in the totals.
  if (saleBooked) t.set(companyRef(), {
    customerRefundsPaise: FieldValue.increment(amountPaise),
    updatedAt: nowIso(),
  }, { merge: true });
  entry(t, `${refundId}_customer_refund`, {
    orderId, orderNumber: orderId, refundId, account: 'company', entryType: 'customer_refund', direction: 'debit',
    status: 'pending', amountPaise, description: `Refund ${refundId}: ₹${rupees(amountPaise)} to customer`,
  });
}

export function bookGatewayFee(t: Transaction, orderId: string, feePaise: number, taxPaise: number, source: Record<string, any>) {
  entry(t, `${orderId}_gateway_fee`, {
    orderId, orderNumber: orderId, account: 'company', entryType: 'gateway_fee', direction: 'debit', status: 'settled',
    amountPaise: feePaise + taxPaise, metadata: { feePaise, taxPaise, ...source },
    description: `Order ${orderId}: actual Cashfree fee ₹${rupees(feePaise)} + tax ₹${rupees(taxPaise)} (borne by BioCart)`,
  });
  t.set(companyRef(), { gatewayFeesPaise: FieldValue.increment(feePaise + taxPaise), updatedAt: nowIso() }, { merge: true });
}
