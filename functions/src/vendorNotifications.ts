import { createHash } from 'node:crypto';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { db, REGION } from './core';
import { LOW_STOCK_AT } from './policyAdmin';

function key(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 48);
}

async function vendorOwner(vendorId: string): Promise<string | null> {
  if (!vendorId) return null;
  const snap = await db().collection('vendors').doc(vendorId).get();
  if (!snap.exists || !['active', 'approved'].includes(String(snap.data()?.status))) return null;
  const uid = String(snap.data()?.ownerUid || snap.id);
  const user = await db().collection('users').doc(uid).get();
  return user.exists && user.data()?.role === 'vendor' && user.data()?.status === 'active' ? uid : null;
}

async function isAuthorizedVendorRecipient(vendorId: string, userId: string): Promise<boolean> {
  if (!vendorId || !userId) return false;
  const [vendorSnap, userSnap] = await Promise.all([
    db().collection('vendors').doc(vendorId).get(),
    db().collection('users').doc(userId).get(),
  ]);
  // Vendors in any lifecycle state still receive onboarding/approval/revision/suspension notifications
  // (order and stock alerts are still gated exclusively by vendorOwner() -> active/approved).
  const lifecycleStatuses = ['registered', 'onboarding_incomplete', 'pending', 'active', 'approved', 'rejected', 'suspended'];
  if (!vendorSnap.exists || !lifecycleStatuses.includes(String(vendorSnap.data()?.status || '').toLowerCase())) return false;
  if (!userSnap.exists || userSnap.data()?.role !== 'vendor' || userSnap.data()?.status !== 'active') return false;
  const v = vendorSnap.data()!;
  const u = userSnap.data()!;
  return vendorSnap.id === userId || v.ownerUid === userId || u.vendorId === vendorId;
}

function resolveNotificationTarget(n: Record<string, any>): { channelId: string; route: string } {
  const type = String(n.type || '');
  if (type.startsWith('catalog_') || type.startsWith('vendor_application_')) {
    return { channelId: 'biocart_vendor_catalog', route: 'catalog_history' };
  }
  if (type === 'vendor_low_stock' || type === 'vendor_out_of_stock') {
    return { channelId: 'biocart_vendor_inventory', route: 'inventory' };
  }
  if (type === 'settlement_ready' || type === 'payout_disbursed' || type.startsWith('settlement_')) {
    return { channelId: 'biocart_vendor_settlements', route: 'wallet' };
  }
  if (n.orderId) {
    return { channelId: 'biocart_vendor_orders', route: 'order_details' };
  }
  return { channelId: 'biocart_vendor_orders', route: 'notifications' };
}

async function createVendorNotification(orderId: string, vendorId: string, status: string) {
  const ownerUid = await vendorOwner(vendorId);
  if (!ownerUid) return;
  // Titles say what happened AND which order, so a vendor can tell alerts apart in the phone's tray.
  const labels: Record<string, [string, string]> = {
    new: [`🛒 New order ${orderId}`, `A customer placed order ${orderId}. Open it to accept and pack the items.`],
    accepted: [`Order ${orderId} accepted`, `You accepted order ${orderId}. Pack the items and book the EKART pickup.`],
    processing: [`Order ${orderId} in progress`, `Order ${orderId} is being prepared.`],
    packed: [`Order ${orderId} packed`, `Order ${orderId} is packed. Book the EKART pickup next.`],
    pickup_scheduled: [`Pickup booked · ${orderId}`, `EKART will collect order ${orderId} from your pickup address.`],
    picked_up: [`Picked up · ${orderId}`, `EKART has collected the parcel for order ${orderId}.`],
    in_transit: [`Out for delivery · ${orderId}`, `The parcel for order ${orderId} is out for delivery.`],
    delivered: [`✅ Delivered · ${orderId}`, `Order ${orderId} reached the customer. Your earning moves to the next Tuesday payout.`],
    cancelled: [`Order ${orderId} cancelled`, `Order ${orderId} was cancelled. Do not ship it.`],
    rejected: [`Order ${orderId} rejected`, `Order ${orderId} was rejected. The customer is refunded for these items.`],
    shipment_cancelled: [`Pickup cancelled · ${orderId}`, `The EKART shipment for order ${orderId} was cancelled.`],
  };
  const label = labels[status];
  if (!label) return;
  const id = key(`order:${orderId}:${vendorId}:${status}`);
  await db()
    .collection('notifications')
    .doc(`vendor_${id}`)
    .create({
      userId: ownerUid,
      vendorId,
      orderId,
      type: `vendor_order_${status}`,
      title: label[0],
      message: label[1],
      createdAt: new Date().toISOString(),
      read: false,
    });
}

/** Exported so the payment path uses the exact same de-duplicated notification as the trigger. */
export const createVendorOrderNotification = createVendorNotification;

/**
 * Customer-facing order updates. One notification per (order, seller shipment, event), deterministic id,
 * addressed only to the customer who placed the order. Written by the server; customers can only mark read.
 */
const CUSTOMER_LABELS: Record<string, [string, (o: string, seller: string) => string]> = {
  confirmed: ['Order confirmed', (o) => `Thank you! Your order ${o} is confirmed and sent to the seller.`],
  accepted: ['Seller accepted your order', (o, s) => `${s} accepted your order ${o} and is preparing it.`],
  packed: ['Order packed', (o, s) => `${s} has packed your items from order ${o}.`],
  shipped: ['Order shipped', (o, s) => `Your items from ${s} (order ${o}) are on the way.`],
  out_for_delivery: ['Out for delivery', (o, s) => `Your items from ${s} (order ${o}) are out for delivery today.`],
  delivered: ['Delivered', (o, s) => `Your items from ${s} (order ${o}) were delivered.`],
  rejected: ['Seller could not fulfil items', (o, s) => `${s} could not fulfil part of order ${o}. The amount for those items will be refunded to your original payment method.`],
  cancelled: ['Order cancelled', (o) => `Order ${o} was cancelled. Any amount paid will be refunded to your original payment method.`],
};

export async function createCustomerOrderNotification(orderId: string, vendorId: string, event: string, customerUid: string, sellerName: string) {
  const label = CUSTOMER_LABELS[event];
  if (!label || !customerUid) return;
  const id = key(`customer:${orderId}:${event === 'confirmed' ? '*' : vendorId}:${event}`);
  try {
    await db().collection('notifications').doc(`customer_${id}`).create({
      userId: customerUid,
      audience: 'customer',
      orderId,
      ...(event === 'confirmed' ? {} : { sellerVendorId: vendorId }),
      type: `customer_order_${event}`,
      title: label[0],
      message: label[1](orderId, sellerName || 'The seller'),
      createdAt: new Date().toISOString(),
      read: false,
    });
  } catch (error: any) {
    if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
  }
}

/** Tells the customer which items the seller could not supply, and what happens to their money. */
export async function createItemsRejectedNotification(orderId: string, vendorId: string, customerUid: string, itemNames: string[], amount: number, cod: boolean) {
  if (!customerUid) return;
  const money = amount <= 0 ? '' : cod ? ` You pay ₹${amount} less on delivery.` : ` ₹${amount} will be refunded to your original payment method.`;
  await db().collection('notifications').doc(`customer_${key(`customer:${orderId}:${vendorId}:items_rejected`)}`).set({
    userId: customerUid, audience: 'customer', orderId, sellerVendorId: vendorId, type: 'customer_order_items_rejected',
    title: 'Some items are not available',
    message: `${itemNames.join(', ')} from order ${orderId} could not be supplied.${money} The other items are on their way to being packed.`,
    createdAt: new Date().toISOString(), read: false,
  });
}

function customerEventFor(beforeData: any, afterData: any): string | null {
  const before = String(beforeData.status || ''), after = String(afterData.status || '');
  if (before !== after) {
    if (after === 'new') return 'confirmed';
    if (['accepted', 'packed', 'delivered', 'rejected', 'cancelled'].includes(after)) return after;
    if (after === 'shipped' || after === 'in_transit') return 'shipped';
  }
  const ob = String(beforeData.shipmentStatus || ''), oa = String(afterData.shipmentStatus || '');
  if (ob !== oa) {
    if (oa === 'in_transit') return 'shipped';
    if (oa === 'out_for_delivery') return 'out_for_delivery';
    if (oa === 'delivered') return 'delivered';
  }
  return null;
}

export const notifyCustomerOrderUpdate = onDocumentUpdated(
  { document: 'orders/{orderId}/vendor_orders/{vendorId}', region: REGION },
  async (event) => {
    const beforeData = event.data?.before.data() || {};
    const afterData = event.data?.after.data() || {};
    const ev = customerEventFor(beforeData, afterData);
    if (!ev) return;
    let customerUid = String(afterData.userId || '');
    if (!customerUid) customerUid = String((await db().collection('orders').doc(event.params.orderId).get()).data()?.userId || '');
    let seller = String(afterData.vendorName || '');
    if (!seller) seller = String((await db().collection('vendors').doc(event.params.vendorId).get()).data()?.storeName || '');
    await createCustomerOrderNotification(event.params.orderId, event.params.vendorId, ev, customerUid, seller);
  }
);

async function createStockNotification(
  productId: string,
  vendorId: string,
  productName: string,
  available: number,
  wasAvailable: number,
  updatedAt: string
) {
  if (!vendorId || vendorId === 'biocart') return;
  const isEmpty = available === 0 && wasAvailable > 0;
  const isLow = available > 0 && available <= LOW_STOCK_AT && wasAvailable > LOW_STOCK_AT;
  if (!isEmpty && !isLow) return;
  const ownerUid = await vendorOwner(vendorId);
  if (!ownerUid) return;

  const kind = isEmpty ? 'empty' : 'low';
  const id = key(`stock:${productId}:${kind}:${updatedAt || Math.floor(Date.now() / 60000)}`);
  const title = isEmpty ? `Out of stock · ${productName || 'A product'}` : `Low stock · ${productName || 'A product'}`;
  const message = isEmpty
    ? `${productName || 'A product'} has 0 left to sell. Customers see "Out of stock" until you add stock.`
    : `${productName || 'A product'} has only ${available} left to sell. Add stock in the Stock tab.`;

  try {
    await db()
      .collection('notifications')
      .doc(`stock_${id}`)
      .create({
        userId: ownerUid,
        vendorId,
        type: isEmpty ? 'vendor_out_of_stock' : 'vendor_low_stock',
        title,
        message,
        productId,
        createdAt: new Date().toISOString(),
        read: false,
      });
  } catch (error: any) {
    if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
  }
}

/** Push only notifications whose server-written vendor and owner mapping agree. */
export const sendVendorPushNotification = onDocumentCreated(
  { document: 'notifications/{notificationId}', region: REGION },
  async (event) => {
    const n = event.data?.data();
    if (!n?.vendorId || !n?.userId) return;
    const vendorId = String(n.vendorId);
    const recipientUid = String(n.userId);
    if (!(await isAuthorizedVendorRecipient(vendorId, recipientUid))) return;

    const eventRef = db().collection('notification_events').doc(key(`push:${event.params.notificationId}`));
    const shouldSend = await db().runTransaction(async (tx) => {
      const snap = await tx.get(eventRef);
      if (snap.data()?.status === 'sent' || snap.data()?.status === 'sending') return false;
      tx.set(
        eventRef,
        {
          type: 'vendor_push',
          notificationId: event.params.notificationId,
          vendorId,
          userId: recipientUid,
          status: 'sending',
          startedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      return true;
    });
    if (!shouldSend) return;

    const tokenSnap = await db()
      .collection('vendor_push_tokens')
      .doc(recipientUid)
      .collection('tokens')
      .limit(500)
      .get();
    const tokens = tokenSnap.docs
      .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
      .filter((x) => x.token);
    if (!tokens.length) {
      await eventRef.set({ status: 'no_tokens', completedAt: new Date().toISOString() }, { merge: true });
      return;
    }

    const { channelId, route } = resolveNotificationTarget(n);
    try {
      const result = await getMessaging().sendEachForMulticast({
        tokens: tokens.map((x) => x.token),
        notification: {
          title: String(n.title || 'BioCart Vendor Update'),
          body: String(n.message || ''),
        },
        data: {
          notificationId: event.params.notificationId,
          type: String(n.type || ''),
          vendorId,
          route,
          ...(n.orderId ? { orderId: String(n.orderId) } : {}),
          ...(n.submissionId ? { submissionId: String(n.submissionId) } : {}),
          ...(n.productId ? { productId: String(n.productId) } : {}),
          ...(n.settlementId ? { settlementId: String(n.settlementId) } : {}),
        },
        android: {
          priority: 'high',
          notification: {
            channelId,
          },
        },
      });
      const batch = db().batch();
      result.responses.forEach((r, i) => {
        if (
          !r.success &&
          ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(
            String(r.error?.code)
          )
        ) {
          const docMatch = tokenSnap.docs.find((d) => d.id === tokens[i].id);
          if (docMatch) batch.delete(docMatch.ref);
        }
      });
      await batch.commit();
      await eventRef.set(
        {
          status: 'sent',
          successCount: result.successCount,
          failureCount: result.failureCount,
          completedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (error) {
      await eventRef.set(
        {
          status: 'failed',
          error: String((error as Error)?.message || error).slice(0, 300),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      throw error;
    }
  }
);

/** Parent-order subdocuments are the server-side source of vendor routing. */
export const notifyVendorNewOrder = onDocumentCreated(
  { document: 'orders/{orderId}/vendor_orders/{vendorId}', region: REGION },
  async (event) => {
    const so = event.data?.data();
    if (!so || so.status !== 'new' || String(so.vendorId || event.params.vendorId) !== event.params.vendorId) return;
    try {
      await createVendorNotification(event.params.orderId, event.params.vendorId, 'new');
    } catch (error: any) {
      if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
    }
  }
);

export const notifyVendorOrderStatus = onDocumentUpdated(
  { document: 'orders/{orderId}/vendor_orders/{vendorId}', region: REGION },
  async (event) => {
    const beforeData = event.data?.before.data() || {};
    const afterData = event.data?.after.data() || {};
    const before = String(beforeData.status || '');
    const after = String(afterData.status || '');
    if (before !== after) {
      try {
        await createVendorNotification(event.params.orderId, event.params.vendorId, after);
      } catch (error: any) {
        if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
      }
    }
    const oldShipment = String(beforeData.shipmentStatus || '');
    const newShipment = String(afterData.shipmentStatus || '');
    const shipmentLabels: Record<string, string> = {
      pickup_pending: 'pickup_scheduled',
      manifested: 'pickup_scheduled',
      in_transit: 'picked_up',
      out_for_delivery: 'in_transit',
      delivered: 'delivered',
      cancelled: 'shipment_cancelled',
    };
    if (oldShipment !== newShipment && shipmentLabels[newShipment]) {
      try {
        await createVendorNotification(event.params.orderId, event.params.vendorId, shipmentLabels[newShipment]);
      } catch (error: any) {
        if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
      }
    }
  }
);

export const notifyVendorShipmentUpdate = onDocumentUpdated(
  { document: 'shipments/{shipmentId}', region: REGION },
  async (event) => {
    const before = String(event.data?.before.data()?.status || '');
    const afterData = event.data?.after.data() || {};
    const after = String(afterData.status || '');
    if (before === after || !afterData.vendorId || !afterData.parentOrderId) return;
    const statusMap: Record<string, string> = {
      manifested: 'pickup_scheduled',
      in_transit: 'picked_up',
      out_for_delivery: 'in_transit',
      delivered: 'delivered',
      cancelled: 'shipment_cancelled',
    };
    const mapped = statusMap[after];
    if (!mapped) return;
    try {
      await createVendorNotification(String(afterData.parentOrderId), String(afterData.vendorId), mapped);
    } catch (error: any) {
      if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
    }
  }
);

export const notifyVendorStockChange = onDocumentUpdated(
  { document: 'products/{productId}', region: REGION },
  async (event) => {
    // Owner rule (20 Dec 2026): ONE stock alert, worked out from the live available quantity in
    // inventory/{id} (notifyVendorInventoryChange). This product trigger used to send a second,
    // differently-counted alert for the same change, so it no longer sends anything. It stays
    // exported so deploys do not delete and re-create the function.
    void event;
  }
);

export const notifyVendorInventoryChange = onDocumentUpdated(
  { document: 'inventory/{inventoryId}', region: REGION },
  async (event) => {
    const before = event.data?.before.data() || {};
    const after = event.data?.after.data() || {};
    const wasAvailable = Number(before.availableQuantity || 0);
    const available = Number(after.availableQuantity || 0);
    if (wasAvailable === available) return;
    const productId = String(after.productId || event.params.inventoryId);
    let name = String(after.name || '');
    if (!name) name = String((await db().collection('products').doc(productId).get()).data()?.name || 'A product');
    await createStockNotification(
      productId,
      String(after.vendorId || ''),
      name,
      available,
      wasAvailable,
      String(after.updatedAt || '')
    );
  }
);
