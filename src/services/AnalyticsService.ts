/**
 * BioCart Central Analytics & Financial Aggregation Engine
 * 
 * Provides authoritative definitions, calculations, date-range filtering,
 * time-series aggregations, and comparison models for marketplace operations.
 * All financial arithmetic is computed in integer Paise to prevent floating-point drift.
 */

import { isConfirmedOrder, sellerOrderMoney } from '../utils/sellerMoney';

export type DateRangePreset = 
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'previous_week'
  | 'this_month'
  | 'previous_month'
  | 'this_year'
  | 'previous_year'
  | 'custom';

export interface DateRange {
  start: Date;
  end: Date;
  label: string;
}

export interface FinancialMetricItem {
  key: string;
  label: string;
  amountPaise: number;
  amountFormatted: string;
  definition: string;
  category: 'gmv' | 'revenue' | 'liability' | 'cost' | 'cash';
}

export interface MarketplaceFinancialSummary {
  // 1. GMV
  grossMerchandiseValuePaise: number;
  // 2. Order counts
  totalOrdersCount: number;
  completedOrdersCount: number;
  pendingOrdersCount: number;
  cancelledOrdersCount: number;
  refundedOrdersCount: number;
  // 3. Prepaid collections
  prepaidCollectionsPaise: number;
  // 4. COD collections
  codAwaitingCollectionPaise: number;
  codCollectedConfirmedPaise: number;
  // 5. Gross product sales
  grossProductSalesPaise: number;
  /** After coupons, without cancelled or refunded items. */
  netProductSalesPaise: number;
  // 6. Discounts & coupons split
  totalDiscountsPaise: number;
  vendorFundedDiscountsPaise: number;
  platformFundedDiscountsPaise: number;
  // 7. Shipping
  shippingCollectedPaise: number;
  // 8. EKART charges, paid by the sellers
  courierChargesPaise: number;
  // 9. Cashfree's actual fee including the GST on that fee, paid by BioCart
  gatewayProcessingFeesPaise: number;
  /** Online orders whose fee Cashfree has not reported yet. */
  gatewayFeesPendingCount: number;
  // 10. Platform commission
  platformCommissionRevenuePaise: number;
  // 11. Refunds & cancellations
  refundsAndChargebacksPaise: number;
  // 12. Vendor net earnings accrued
  vendorEarningsAccruedPaise: number;
  // 13. Vendor wallet liabilities
  vendorWalletLiabilitiesPaise: number;
  // 14. Payouts to pay, processing, paid, failed
  payoutsReadyPaise: number;
  payoutsOnHoldPaise: number;
  payoutsProcessingPaise: number;
  payoutsPaidPaise: number;
  payoutsFailedPaise: number;
  payoutsNeedsReviewPaise: number;
  // 15. Customer money received − refunds − Cashfree fees − seller payouts (all time)
  availablePlatformFundsPaise: number;
  // Average Order Value
  averageOrderValuePaise: number;
}

export interface VendorFinancialSummary {
  vendorId: string;
  storeName: string;
  status: 'registered' | 'onboarding_incomplete' | 'pending' | 'approved' | 'active' | 'suspended' | 'rejected';
  // Order counts
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  // Financial amounts (in Paise)
  gmvPaise: number;
  vendorFundedDiscountPaise: number;
  platformFundedDiscountPaise: number;
  platformCommissionPaise: number;
  courierChargesPaise: number;
  /** What the seller really gets: items − own coupon − commission − courier. */
  netEarningsPaise: number;
  // Wallet state
  walletPendingPaise: number;
  walletAvailablePaise: number;
  walletOnHoldPaise: number;
  /** Taken from the next payout (refund after payment, courier above the share). */
  walletAdjustmentDuePaise: number;
  walletSettlingPaise: number;
  walletPaidOutPaise: number;
  lifetimeGrossPaise: number;
  lifetimeCommissionPaise: number;
  lifetimeSettledPaise: number;
  // Payout history
  totalSuccessfullySettledPaise: number;
  failedPayoutAmountPaise: number;
  lastPayoutDate?: string;
  nextScheduledPayoutDate: string;
  // Beneficiary details
  bankName: string;
  accountNumberMasked: string;
  ifscCode: string;
  beneficiaryName: string;
  isBankVerified: boolean;
}

const orderTime = (o: any) => (o.createdAt?.seconds ? o.createdAt.seconds * 1000 : new Date(o.createdAt || 0).getTime());
const orderInRange = (o: any, range: DateRange) => {
  const t = orderTime(o);
  return t >= range.start.getTime() && t <= range.end.getTime();
};

export class AnalyticsService {
  /**
   * Resolves date boundaries strictly in Asia/Kolkata (IST = UTC+5:30)
   */
  static getDateRange(preset: DateRangePreset, customStart?: Date, customEnd?: Date): { current: DateRange; previous: DateRange } {
    const now = new Date();
    // Helper to get start/end of day in local time
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

    let cStart = startOfDay(now);
    let cEnd = endOfDay(now);
    let pStart = new Date(cStart.getTime() - 24 * 60 * 60 * 1000);
    let pEnd = new Date(cEnd.getTime() - 24 * 60 * 60 * 1000);
    let label = 'Today';

    switch (preset) {
      case 'today':
        label = 'Today';
        cStart = startOfDay(now);
        cEnd = endOfDay(now);
        pStart = new Date(cStart.getTime() - 24 * 60 * 60 * 1000);
        pEnd = new Date(cEnd.getTime() - 24 * 60 * 60 * 1000);
        break;

      case 'yesterday':
        label = 'Yesterday';
        cStart = new Date(startOfDay(now).getTime() - 24 * 60 * 60 * 1000);
        cEnd = new Date(endOfDay(now).getTime() - 24 * 60 * 60 * 1000);
        pStart = new Date(cStart.getTime() - 24 * 60 * 60 * 1000);
        pEnd = new Date(cEnd.getTime() - 24 * 60 * 60 * 1000);
        break;

      case 'this_week': {
        label = 'This Week';
        const day = now.getDay(); // 0 is Sunday
        const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday as start
        cStart = startOfDay(new Date(now.setDate(diff)));
        cEnd = endOfDay(new Date());
        const weekDuration = 7 * 24 * 60 * 60 * 1000;
        pStart = new Date(cStart.getTime() - weekDuration);
        pEnd = new Date(cEnd.getTime() - weekDuration);
        break;
      }

      case 'previous_week': {
        label = 'Previous Week';
        const day = now.getDay();
        const diff = now.getDate() - day - 6;
        cStart = startOfDay(new Date(now.setDate(diff)));
        cEnd = new Date(cStart.getTime() + 6 * 24 * 60 * 60 * 1000 + 86399999);
        const weekDuration = 7 * 24 * 60 * 60 * 1000;
        pStart = new Date(cStart.getTime() - weekDuration);
        pEnd = new Date(cEnd.getTime() - weekDuration);
        break;
      }

      case 'this_month': {
        label = 'This Month';
        cStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        cEnd = endOfDay(now);
        pStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
        pEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
        break;
      }

      case 'previous_month': {
        label = 'Previous Month';
        cStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
        cEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
        pStart = new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0, 0);
        pEnd = new Date(now.getFullYear(), now.getMonth() - 1, 0, 23, 59, 59, 999);
        break;
      }

      case 'this_year': {
        label = 'This Year';
        cStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
        cEnd = endOfDay(now);
        pStart = new Date(now.getFullYear() - 1, 0, 1, 0, 0, 0, 0);
        pEnd = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999);
        break;
      }

      case 'previous_year': {
        label = 'Previous Year';
        cStart = new Date(now.getFullYear() - 1, 0, 1, 0, 0, 0, 0);
        cEnd = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999);
        pStart = new Date(now.getFullYear() - 2, 0, 1, 0, 0, 0, 0);
        pEnd = new Date(now.getFullYear() - 2, 11, 31, 23, 59, 59, 999);
        break;
      }

      case 'custom': {
        label = 'Custom Range';
        cStart = customStart ? startOfDay(customStart) : startOfDay(now);
        cEnd = customEnd ? endOfDay(customEnd) : endOfDay(now);
        const duration = cEnd.getTime() - cStart.getTime();
        pStart = new Date(cStart.getTime() - duration);
        pEnd = new Date(cStart.getTime() - 1);
        break;
      }
    }

    return {
      current: { start: cStart, end: cEnd, label },
      previous: { start: pStart, end: pEnd, label: `Prior ${label}` }
    };
  }

  /**
   * Marketplace totals for one period, from paid orders, their per-seller parts and the wallets.
   *
   * Only confirmed orders count (paid online, or a confirmed COD order); checkouts that were never paid do not.
   * Wallet, payout and "money left" figures are always all-time balances, whatever the period is.
   */
  static aggregateMarketplaceFinancials(
    allOrders: any[],
    vendorOrders: any[],
    wallets: any[],
    settlements: any[],
    range?: DateRange
  ): MarketplaceFinancialSummary {
    const confirmed = allOrders.filter(isConfirmedOrder);
    const orders = range ? confirmed.filter((o) => orderInRange(o, range)) : confirmed;
    const orderIds = new Set(orders.map((o) => o.id));
    const sum = <T,>(list: T[], pick: (x: T) => number) => list.reduce((t, x) => t + (pick(x) || 0), 0);
    const n = (v: any) => Number(v) || 0;
    const status = (o: any) => String(o.status || o.orderStatus || '');
    const refunded = (o: any) => n(o.refundedAmountPaise);
    const isCod = (o: any) => o.paymentMethod === 'cod';
    const codReceived = (o: any) => o.codRemitted === true;

    const cancelled = orders.filter((o) => status(o) === 'cancelled' && refunded(o) === 0);
    const refundedOrders = orders.filter((o) => refunded(o) > 0);
    const completed = orders.filter((o) => status(o) === 'delivered' && refunded(o) === 0);

    // Seller parts of these orders. A cancelled or refunded part earns nobody anything.
    const parts = vendorOrders
      .filter((so) => orderIds.has(so.orderNumber))
      .map((so) => sellerOrderMoney(so))
      .filter((m) => !m.reversed);
    const vendorFunded = sum(parts, (m) => m.sellerCouponPaise);
    const platformFunded = sum(parts, (m) => m.biocartCouponPaise);

    const wallet = (w: any, key: string) => n(w[key]);
    const settlementTotal = (st: string) => sum(settlements.filter((s) => s.status === st), (s) => n(s.amountPaise));
    const paidOut = sum(wallets, (w) => wallet(w, 'paidOut'));
    const gmv = sum(orders, (o) => n(o.totalAmountPaise));

    const received = (list: any[]) => sum(list.filter((o) => !isCod(o) || codReceived(o)), (o) => n(o.totalAmountPaise));

    return {
      grossMerchandiseValuePaise: gmv,
      totalOrdersCount: orders.length,
      completedOrdersCount: completed.length,
      pendingOrdersCount: orders.length - completed.length - cancelled.length - refundedOrders.length,
      cancelledOrdersCount: cancelled.length,
      refundedOrdersCount: refundedOrders.length,
      prepaidCollectionsPaise: sum(orders.filter((o) => !isCod(o)), (o) => n(o.totalAmountPaise)),
      codAwaitingCollectionPaise: sum(orders.filter((o) => isCod(o) && !codReceived(o) && status(o) !== 'cancelled'), (o) => n(o.totalAmountPaise) - n(o.rejectedAmountPaise)),
      codCollectedConfirmedPaise: sum(orders.filter((o) => isCod(o) && codReceived(o)), (o) => n(o.totalAmountPaise) - n(o.rejectedAmountPaise)),
      grossProductSalesPaise: sum(orders, (o) => n(o.subtotalPaise)),
      netProductSalesPaise: sum(parts, (m) => m.itemsPaise - m.sellerCouponPaise - m.biocartCouponPaise),
      totalDiscountsPaise: vendorFunded + platformFunded,
      vendorFundedDiscountsPaise: vendorFunded,
      platformFundedDiscountsPaise: platformFunded,
      shippingCollectedPaise: sum(orders.filter((o) => o.shippingRefunded !== true), (o) => n(o.shippingAmountPaise)),
      courierChargesPaise: sum(parts, (m) => m.courierPaise),
      gatewayProcessingFeesPaise: sum(orders, (o) => n(o.financialSummary?.gatewayFeePaise)),
      gatewayFeesPendingCount: orders.filter((o) => !isCod(o) && o.financialSummary?.gatewayFeeStatus !== 'reconciled').length,
      platformCommissionRevenuePaise: sum(parts, (m) => m.commissionPaise),
      refundsAndChargebacksPaise: sum(orders, refunded),
      vendorEarningsAccruedPaise: sum(parts, (m) => m.payoutPaise),
      vendorWalletLiabilitiesPaise: sum(wallets, (w) => wallet(w, 'available') + wallet(w, 'pending') + wallet(w, 'settling') + wallet(w, 'onHold') - wallet(w, 'adjustmentDue')),
      payoutsReadyPaise: settlementTotal('ready_for_payment'),
      payoutsOnHoldPaise: settlementTotal('on_hold'),
      payoutsProcessingPaise: settlementTotal('processing'),
      payoutsPaidPaise: paidOut,
      payoutsFailedPaise: settlementTotal('failed'),
      payoutsNeedsReviewPaise: settlementTotal('needs_review'),
      availablePlatformFundsPaise: received(confirmed) - sum(confirmed, refunded) - sum(confirmed, (o) => n(o.financialSummary?.gatewayFeePaise)) - paidOut,
      averageOrderValuePaise: orders.length ? Math.round(gmv / orders.length) : 0
    };
  }

  /**
   * Build complete per-vendor financial breakdown combining vendor items,
   * wallets, order slices, and settlements.
   */
  static buildVendorFinancialSummaries(
    vendors: any[],
    vendorOrders: any[],
    wallets: any[],
    settlements: any[],
    range?: DateRange
  ): VendorFinancialSummary[] {
    const walletMap = new Map<string, any>();
    wallets.forEach(w => walletMap.set(w.id || w.vendorId, w));

    // Calculate next Tuesday date
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0 is Sunday, 2 is Tuesday
    let daysUntilTuesday = (2 - dayOfWeek + 7) % 7;
    if (daysUntilTuesday === 0 && now.getHours() >= 17) {
      daysUntilTuesday = 7;
    }
    const nextTuesday = new Date(now.getTime() + daysUntilTuesday * 24 * 60 * 60 * 1000);
    const nextTuesdayStr = `${nextTuesday.toISOString().split('T')[0]} (17:00 IST)`;

    return vendors.map((vendor) => {
      const vId = vendor.id;
      const wallet = walletMap.get(vId) || {};
      const settlementInfo = vendor.settlement || {};

      // This seller's own part of each paid order in the period (never the other sellers' items or the delivery fee)
      const mine = vendorOrders.filter((so) =>
        so.vendorId === vId && so.earnings?.state && so.earnings.state !== 'none' && (!range || orderInRange(so, range))
      );
      const active = mine.map((so) => sellerOrderMoney(so)).filter((m) => !m.reversed);
      const total = (key: 'itemsPaise' | 'sellerCouponPaise' | 'biocartCouponPaise' | 'commissionPaise' | 'courierPaise' | 'payoutPaise') =>
        active.reduce((t, m) => t + m[key], 0);
      const completed = mine.filter((so) => so.status === 'delivered' && so.earnings.state !== 'reversed').length;
      const cancelled = mine.filter((so) => sellerOrderMoney(so).reversed).length;

      // Settlements for this vendor
      const vSettlements = settlements.filter(s => s.vendorId === vId);
      let vSettledTotal = 0;
      let vFailedTotal = 0;
      let lastPayoutDate: string | undefined = undefined;

      for (const s of vSettlements) {
        const amt = Number(s.amountPaise || 0);
        if (s.status === 'paid') {
          vSettledTotal += amt;
          const pDate = s.paidAt?.toDate ? s.paidAt.toDate().toISOString().split('T')[0] : (s.scheduledAt?.split('T')[0] || s.createdAt?.split?.('T')[0]);
          if (!lastPayoutDate || (pDate && pDate > lastPayoutDate)) {
            lastPayoutDate = pDate;
          }
        } else if (s.status === 'failed' || s.status === 'needs_review') {
          vFailedTotal += amt;
        }
      }

      const accNum = settlementInfo.accountNumber || '';
      const ifsc = settlementInfo.ifscCode || '';
      const isBankVerified = settlementInfo.hasBankDetails !== undefined
        ? Boolean(settlementInfo.hasBankDetails) && settlementInfo.verificationStatus !== 'pending'
        : Boolean(accNum.length >= 8 && ifsc.length === 11);

      return {
        vendorId: vId,
        storeName: vendor.storeName || vendor.businessName || vId,
        status: vendor.status || 'active',
        totalOrders: mine.length,
        completedOrders: completed,
        pendingOrders: mine.length - completed - cancelled,
        cancelledOrders: cancelled,
        gmvPaise: total('itemsPaise'),
        vendorFundedDiscountPaise: total('sellerCouponPaise'),
        platformFundedDiscountPaise: total('biocartCouponPaise'),
        platformCommissionPaise: total('commissionPaise'),
        courierChargesPaise: total('courierPaise'),
        netEarningsPaise: total('payoutPaise'),
        walletPendingPaise: Number(wallet.pendingBalance ?? wallet.pending ?? 0),
        walletAvailablePaise: Number(wallet.availableBalance ?? wallet.available ?? 0),
        walletOnHoldPaise: Number(wallet.onHold ?? 0),
        walletAdjustmentDuePaise: Number(wallet.adjustmentDue ?? 0),
        walletSettlingPaise: Number(wallet.settling ?? 0),
        walletPaidOutPaise: Number(wallet.paidOut ?? wallet.lifetimeSettled ?? 0),
        lifetimeGrossPaise: Number(wallet.lifetimeGross ?? 0),
        lifetimeCommissionPaise: Number(wallet.lifetimeCommission ?? 0),
        lifetimeSettledPaise: Number(wallet.lifetimeSettled ?? 0),
        totalSuccessfullySettledPaise: vSettledTotal,
        failedPayoutAmountPaise: vFailedTotal,
        lastPayoutDate,
        nextScheduledPayoutDate: nextTuesdayStr,
        bankName: settlementInfo.bankName || 'Not Provided',
        accountNumberMasked: settlementInfo.accountNumberMasked || (accNum.length > 4 ? `•••• ${accNum.slice(-4)}` : '••••'),
        ifscCode: ifsc || 'Not Provided',
        beneficiaryName: settlementInfo.beneficiaryName || vendor.ownerName || vendor.storeName || 'Vendor',
        isBankVerified
      };
    });
  }

  /**
   * Generates time-series buckets (hourly, daily, weekly, monthly) for chart visualisations
   */
  static generateTimeSeriesData(
    orders: any[],
    vendorOrders: any[],
    range: DateRange,
    dimension: 'hourly' | 'daily' | 'monthly' = 'daily'
  ): Array<{ label: string; gmv: number; orders: number; commission: number; netSales: number }> {
    const buckets = new Map<string, { gmv: number; orders: number; commission: number; netSales: number }>();
    const startTime = range.start.getTime();
    const endTime = range.end.getTime();
    const byOrder = new Map<string, { commission: number; net: number }>();
    for (const so of vendorOrders) {
      const m = sellerOrderMoney(so);
      if (m.reversed) continue;
      const cur = byOrder.get(so.orderNumber) || { commission: 0, net: 0 };
      byOrder.set(so.orderNumber, { commission: cur.commission + m.commissionPaise, net: cur.net + m.itemsPaise - m.sellerCouponPaise - m.biocartCouponPaise });
    }

    // The chart reads left to right in time, so orders are taken oldest first.
    const timed = orders.filter(isConfirmedOrder)
      .map((order) => ({ order, orderDate: order.createdAt?.seconds ? new Date(order.createdAt.seconds * 1000) : new Date(order.createdAt || 0) }))
      .sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime());
    if (dimension === 'hourly') timed.sort((a, b) => a.orderDate.getHours() - b.orderDate.getHours());

    for (const { order, orderDate } of timed) {
      const time = orderDate.getTime();
      if (time < startTime || time > endTime) continue;

      let key = '';
      if (dimension === 'hourly') {
        key = `${orderDate.getHours().toString().padStart(2, '0')}:00`;
      } else if (dimension === 'daily') {
        key = orderDate.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
      } else {
        key = orderDate.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
      }

      const current = buckets.get(key) || { gmv: 0, orders: 0, commission: 0, netSales: 0 };
      const gmv = Number(order.totalAmountPaise ?? Math.round((order.totalAmount || 0) * 100)) / 100;
      const part = byOrder.get(order.id) || { commission: 0, net: 0 };

      buckets.set(key, {
        gmv: current.gmv + gmv,
        orders: current.orders + 1,
        commission: current.commission + part.commission / 100,
        netSales: current.netSales + part.net / 100
      });
    }

    return Array.from(buckets.entries()).map(([label, data]) => ({
      label,
      ...data
    }));
  }

  /**
   * Computes category sales and volume distribution
   */
  static aggregateCategoryPerformance(orders: any[], categories: any[]): Array<{
    category: string;
    gmv: number;
    orders: number;
    units: number;
    sharePercent: number;
  }> {
    const categoryTotals = new Map<string, { gmv: number; orders: number; units: number }>();
    let totalMarketplaceGmv = 0;

    for (const order of orders.filter(isConfirmedOrder)) {
      if (Array.isArray(order.items)) {
        for (const item of order.items) {
          if (item.rejected) continue; // the seller could not supply it; the customer did not pay for it
          const cat = item.category || 'Organic Fertilizers';
          const price = Number(item.price || (item.pricePaise ? item.pricePaise / 100 : 0));
          const qty = item.quantity || 1;
          const lineTotal = price * qty;
          totalMarketplaceGmv += lineTotal;

          const cur = categoryTotals.get(cat) || { gmv: 0, orders: 0, units: 0 };
          categoryTotals.set(cat, {
            gmv: cur.gmv + lineTotal,
            orders: cur.orders + 1,
            units: cur.units + qty
          });
        }
      }
    }

    return Array.from(categoryTotals.entries()).map(([category, stats]) => ({
      category,
      gmv: stats.gmv,
      orders: stats.orders,
      units: stats.units,
      sharePercent: totalMarketplaceGmv > 0 ? Number(((stats.gmv / totalMarketplaceGmv) * 100).toFixed(1)) : 0
    })).sort((a, b) => b.gmv - a.gmv);
  }

  /**
   * Computes top selling and low performing products
   */
  static aggregateProductPerformance(orders: any[], products: any[]): {
    topProducts: Array<{ name: string; sku: string; units: number; revenue: number }>;
    lowProducts: Array<{ name: string; sku: string; units: number; stock: number }>;
  } {
    const productMap = new Map<string, { name: string; sku: string; units: number; revenue: number }>();

    for (const order of orders.filter(isConfirmedOrder)) {
      if (Array.isArray(order.items)) {
        for (const item of order.items) {
          if (item.rejected) continue; // the seller could not supply it; the customer did not pay for it
          const id = item.productId || item.name || 'unknown';
          const cur = productMap.get(id) || {
            name: item.name || id,
            sku: item.sku || id,
            units: 0,
            revenue: 0
          };
          const price = Number(item.price || (item.pricePaise ? item.pricePaise / 100 : 0));
          const qty = item.quantity || 1;
          productMap.set(id, {
            name: item.name || cur.name,
            sku: item.sku || cur.sku,
            units: cur.units + qty,
            revenue: cur.revenue + (price * qty)
          });
        }
      }
    }

    const sorted = Array.from(productMap.values()).sort((a, b) => b.revenue - a.revenue);
    const topProducts = sorted.slice(0, 8);

    // Identify low performing products (active products with stock but 0 or low units sold)
    const lowProducts = products
      .filter(p => p.active !== false && p.stockQuantity > 0)
      .map(p => {
        const stats = productMap.get(p.id) || { units: 0, revenue: 0 };
        return {
          name: p.name,
          sku: p.sku || p.id,
          units: stats.units,
          stock: p.stockQuantity || 0
        };
      })
      .filter(p => p.units <= 1)
      .slice(0, 8);

    return { topProducts, lowProducts };
  }

  /**
   * Percentage change calculation with safe baseline protection
   */
  static calculatePercentageChange(current: number, previous: number): { change: number; trend: 'up' | 'down' | 'flat'; isNew: boolean } {
    if (previous <= 0) {
      if (current > 0) return { change: 100, trend: 'up', isNew: true };
      return { change: 0, trend: 'flat', isNew: false };
    }
    const diff = current - previous;
    const pct = Number(((diff / previous) * 100).toFixed(1));
    return {
      change: Math.abs(pct),
      trend: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
      isNew: false
    };
  }
}
