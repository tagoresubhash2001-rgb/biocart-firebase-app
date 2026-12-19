/**
 * BioCart order status vocabulary — the ONE list used by Customer, Vendor and Admin screens
 * (and mirrored in android-vendor Models.kt). Values are exactly what the Cloud Functions write:
 *   parent order  orders/{id}.status                       (functions/src/core.ts ORDER_STATUS)
 *   seller order  orders/{id}/vendor_orders/{vendorId}.status (functions/src/orders.ts VENDOR_TRANSITIONS)
 *   shipment      orders/{id}/vendor_orders/{vendorId}.shipmentStatus (functions/src/ekart.ts)
 *
 * State machine (seller order):
 *   awaiting_payment → new → accepted → processing → packed → shipped → delivered
 *   new|accepted → rejected (refund)      any unshipped → cancelled (refund)
 *   packed → shipped only by booking EKART; shipped → delivered only from EKART tracking.
 */

export const PARENT_ORDER_STATUS_LABEL: Record<string, string> = {
  awaiting_payment: 'Awaiting payment',
  confirmed: 'Confirmed',
  processing: 'Being packed',
  partially_shipped: 'Partly shipped',
  shipped: 'Shipped',
  partially_delivered: 'Partly delivered',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  payment_expired: 'Payment not completed',
};

/** Seller order (one per vendor in an order). Customer sees the friendly text, vendor/admin the short one. */
export const SELLER_ORDER_STATUS: Record<string, { short: string; customer: string }> = {
  awaiting_payment: { short: 'Awaiting payment', customer: 'Waiting for payment' },
  new: { short: 'New', customer: 'Sent to seller' },
  accepted: { short: 'Accepted', customer: 'Seller accepted' },
  processing: { short: 'Processing', customer: 'Being packed' },
  packed: { short: 'Packed', customer: 'Packed' },
  shipped: { short: 'Shipped', customer: 'Shipped' },
  delivered: { short: 'Delivered', customer: 'Delivered' },
  rejected: { short: 'Rejected', customer: 'Seller could not fulfil — refund' },
  cancelled: { short: 'Cancelled', customer: 'Cancelled' },
};

export const SHIPMENT_STATUS_LABEL: Record<string, string> = {
  packed: 'Ready for pickup',
  pickup_pending: 'Pickup scheduled',
  manifested: 'Pickup scheduled',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  rto: 'Returning to seller',
  cancelled: 'Shipment cancelled',
  booking_failed: 'Courier booking failed',
};

const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const parentOrderStatusLabel = (st?: string) =>
  PARENT_ORDER_STATUS_LABEL[String(st || '').toLowerCase()] || (st ? titleCase(String(st)) : 'Processing');

export const sellerOrderStatusLabel = (st?: string, audience: 'customer' | 'staff' = 'staff') => {
  const e = SELLER_ORDER_STATUS[String(st || '').toLowerCase()];
  return e ? (audience === 'customer' ? e.customer : e.short) : st ? titleCase(String(st)) : '—';
};

export const shipmentStatusLabel = (st?: string) =>
  SHIPMENT_STATUS_LABEL[String(st || '').toLowerCase()] || (st ? titleCase(String(st)) : '—');
