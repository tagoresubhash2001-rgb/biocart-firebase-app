import { createHash } from 'node:crypto';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { db, REGION } from './core';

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
  if (!vendorSnap.exists || !['active', 'approved'].includes(String(vendorSnap.data()?.status))) return false;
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
  const labels: Record<string, [string, string]> = {
    new: ['New Order Received', `Order ${orderId} is ready for you to accept and process.`],
    accepted: ['Order Processing', `Order ${orderId} has been accepted.`],
    processing: ['Order Processing', `Order ${orderId} is being processed.`],
    packed: ['Order Packed', `Order ${orderId} is packed and ready for EKART booking.`],
    pickup_scheduled: ['Pickup Scheduled', `Courier pickup scheduled for order ${orderId}.`],
    picked_up: ['Shipment Picked Up', `Shipment for order ${orderId} has been picked up.`],
    in_transit: ['Shipment In Transit', `Shipment for order ${orderId} is in transit.`],
    delivered: ['Delivered', `Order ${orderId} has been delivered.`],
    cancelled: ['Order Cancelled', `Order ${orderId} has been cancelled.`],
    rejected: ['Order Rejected', `Order ${orderId} has been rejected.`],
    shipment_cancelled: ['Shipment Cancelled', `Courier shipment for order ${orderId} was cancelled.`],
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
  const isLow = available > 0 && available <= 10 && wasAvailable > 10;
  if (!isEmpty && !isLow) return;
  const ownerUid = await vendorOwner(vendorId);
  if (!ownerUid) return;

  const kind = isEmpty ? 'empty' : 'low';
  const id = key(`stock:${productId}:${kind}:${updatedAt || Math.floor(Date.now() / 60000)}`);
  const title = isEmpty ? 'Out of Stock Alert' : 'Low Stock Alert';
  const message = isEmpty
    ? `${productName || 'A product'} is now out of stock.`
    : `${productName || 'A product'} has only ${available} unit(s) left.`;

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
    const before = event.data?.before.data() || {};
    const after = event.data?.after.data() || {};
    const wasAvailable = Number(before.stockQuantity || 0);
    const available = Number(after.stockQuantity || 0);
    if (wasAvailable === available) return;
    await createStockNotification(
      event.params.productId,
      String(after.vendorId || ''),
      String(after.name || 'A product'),
      available,
      wasAvailable,
      String(after.updatedAt || '')
    );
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
    await createStockNotification(
      productId,
      String(after.vendorId || ''),
      String(after.name || productId),
      available,
      wasAvailable,
      String(after.updatedAt || '')
    );
  }
);
