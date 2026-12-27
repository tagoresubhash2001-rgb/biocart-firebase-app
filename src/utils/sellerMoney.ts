/**
 * One place that turns a seller's order (orders/{id}/vendor_orders/{vendorId}) and ledger lines into the
 * amounts shown on screen, so customer, seller and admin pages always show the same figures.
 * The amounts themselves are calculated by the server (functions/src/pricing.ts and ledger.ts).
 */
const paise = (v: unknown) => Math.round(Number(v) || 0);

export const formatPaise = (v: unknown) =>
  `${paise(v) < 0 ? '-' : ''}₹${(Math.abs(paise(v)) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface SellerOrderMoney {
  /** Products at selling price. */
  itemsPaise: number;
  /** Coupon the seller made, paid by the seller. */
  sellerCouponPaise: number;
  /** Coupon BioCart made, paid by BioCart: it does not change the seller's payout. */
  biocartCouponPaise: number;
  commissionPaise: number;
  courierPaise: number;
  /** items − seller coupon − commission − courier, never below zero. */
  payoutPaise: number;
  /** Courier cost above the seller's share; taken from the next payout. */
  owedPaise: number;
  /** Order cancelled or refunded: nothing is paid for it. */
  reversed: boolean;
}

export function sellerOrderMoney(so: any): SellerOrderMoney {
  const state = so?.earnings?.state;
  const reversed = state === 'reversed' || ['cancelled', 'rejected', 'payment_expired'].includes(String(so?.status || ''));
  const itemsPaise = paise(so?.subtotalPaise ?? Number(so?.subtotal) * 100);
  const sellerCouponPaise = paise(so?.vendorFundedDiscountPaise);
  const commissionPaise = paise(so?.commissionPaise ?? Number(so?.commissionAmount) * 100);
  // Before payment only an estimate exists; afterwards courierChargePaise is the total (delivery + return).
  const courierPaise = paise(so?.courierChargePaise ?? so?.courier?.estimatedChargePaise);
  const left = itemsPaise - sellerCouponPaise - commissionPaise - courierPaise;
  return {
    itemsPaise, sellerCouponPaise, biocartCouponPaise: paise(so?.platformFundedDiscountPaise), commissionPaise, courierPaise,
    payoutPaise: reversed ? 0 : Math.max(0, left),
    owedPaise: reversed ? courierPaise : Math.max(0, -left),
    reversed,
  };
}

/** A paid order, or a confirmed Cash on Delivery order. Checkouts that were never paid are not sales. */
export const isConfirmedOrder = (o: any) => o?.financialsAllocated === true;

/** BioCart's own lines (commission, gateway fee) carry the seller's id too; they are not the seller's money. */
export const isSellerLedgerLine = (e: any) => String(e?.account || '') !== 'company';

/** '+₹10.00' money in, '-₹10.00' money out, '₹10.00' when it only moves between the seller's own balances. */
export function ledgerAmountText(e: any): string {
  const sign = e?.direction === 'credit' ? '+' : e?.direction === 'debit' ? '-' : '';
  return `${sign}${formatPaise(Math.abs(paise(e?.amountPaise)))}`;
}
