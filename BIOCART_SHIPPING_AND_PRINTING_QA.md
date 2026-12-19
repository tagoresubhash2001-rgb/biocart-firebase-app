# BioCart — Shipping & Printing QA (19 Dec 2026)

**Scope rule from the owner:** shipping/courier (EKART) is being verified by the owner separately. **I did not change courier configuration, rate cards, EKART credentials or the booking flow.** I only checked that the data feeding it is correct.

## Data flow checked

| Step | What I checked | Result |
|---|---|---|
| Delivery address | Address is taken from the customer's saved/validated address at checkout, stored on the parent order and copied into each vendor sub-order's fulfilment block. | OK (money-flow e2e) |
| Vendor pickup address | EKART booking uses the vendor's pickup details helper (`vendorPickupDetails`) — kept during the merge with GitHub main. | OK (code review) |
| Courier charge | Rate card tests: 25/25 incl. volumetric weight, slabs, COD/RTO = ₹0 on current card. | PASS |
| Tracking sync → statuses | Shipment statuses map to the shared labels in `src/constants/orderStatus.ts` (pickup pending, in transit, out for delivery, delivered, RTO). | OK |
| Notifications on shipping events | Customer gets "shipped", "out for delivery", "delivered" notifications (one each, deduped). Vendor sees status live. | PASS (ROUTE-3V e2e) |
| Returns view | Cancelled / rejected / RTO / returned orders appear in the vendor's new **Returns & Cancellations** screen (web + Android). | Built; needs real order to see live |

## Printing (labels / invoices)

Label download uses the existing EKART label URL function (`getLabelUrl`) — unchanged. **Not verified this week:** an actual printed label from a real booking (requires a real EKART booking, which is the owner's courier check tomorrow).

## For the owner's courier check tomorrow

1. Place one real small COD order with products from **two different vendors**.
2. Each vendor should get only their own order (web + app notification).
3. Vendor accepts → packs → books EKART; confirm the label prints and the pickup address is right.
4. Watch the customer Dashboard: "Shipped" / "Out for delivery" / "Delivered" messages should appear by themselves.
