import { formatPaise } from '../../utils/sellerMoney';
import React, { useState } from 'react';
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  ShoppingBag,
  Users,
  Store,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
  Building2,
  Calendar,
  Layers,
  BarChart3,
  PieChart,
  HelpCircle,
  FileSpreadsheet,
  Download
} from 'lucide-react';
import { MarketplaceFinancialSummary } from '../../services/AnalyticsService';

interface FinancialControlCenterProps {
  summary: MarketplaceFinancialSummary;
  dateRangeLabel: string;
}

export const FinancialControlCenter: React.FC<FinancialControlCenterProps> = ({
  summary,
  dateRangeLabel
}) => {
  const [activeTab, setActiveTab] = useState<'all' | 'gmv' | 'revenue' | 'liabilities' | 'cash'>('all');

  const formatRupees = formatPaise;

  const metrics = [
    // 1. GMV
    {
      num: 1,
      name: 'Gross Merchandise Value (GMV)',
      value: formatRupees(summary.grossMerchandiseValuePaise),
      category: 'gmv',
      definition: 'Everything customers paid or confirmed on orders in this period, delivery fee included, before refunds. Unpaid checkouts are not counted.',
      status: 'Authoritative Total'
    },
    // 2. Total & completed orders
    {
      num: 2,
      name: 'Total & Completed Orders',
      value: `${summary.completedOrdersCount} / ${summary.totalOrdersCount}`,
      category: 'gmv',
      definition: 'Completed and delivered customer orders compared against total order volume placed.',
      status: `${((summary.completedOrdersCount / (summary.totalOrdersCount || 1)) * 100).toFixed(0)}% Completion`
    },
    // 3. Prepaid collections
    {
      num: 3,
      name: 'Successful Prepaid Collections',
      value: formatRupees(summary.prepaidCollectionsPaise),
      category: 'cash',
      definition: 'Actual funds captured upfront via online payment gateways (Cashfree, UPI, NetBanking, Cards).',
      status: 'Bank Settled / Captured'
    },
    // 4. COD collections
    {
      num: 4,
      name: 'Cash on Delivery (COD) Status',
      value: `${formatRupees(summary.codCollectedConfirmedPaise)} collected`,
      category: 'cash',
      definition: `COD amounts confirmed as collected by delivery carrier vs. pending collection (${formatRupees(summary.codAwaitingCollectionPaise)} in-transit).`,
      status: 'Carrier Confirmed'
    },
    // 5. Gross product sales
    {
      num: 5,
      name: 'Gross Product Sales',
      value: formatRupees(summary.grossProductSalesPaise),
      category: 'gmv',
      definition: 'Cumulative item catalog price subtotal across all basket items before delivery fee and coupons.',
      status: 'Catalog Subtotal'
    },
    // 6. Discounts & coupons split
    {
      num: 6,
      name: 'Discounts & Coupon Subsidies',
      value: formatRupees(summary.totalDiscountsPaise),
      category: 'cost',
      definition: `Promotional deductions split by responsibility: Vendor-Funded (${formatRupees(summary.vendorFundedDiscountsPaise)}) vs. Platform-Funded Subsidy (${formatRupees(summary.platformFundedDiscountsPaise)}).`,
      status: 'Dual-Party Funded'
    },
    // 7. Shipping collected
    {
      num: 7,
      name: 'Delivery Fees From Customers',
      value: formatRupees(summary.shippingCollectedPaise),
      category: 'cost',
      definition: 'The delivery fee customers paid on orders below the free-delivery limit. It belongs to BioCart.',
      status: 'BioCart'
    },
    // 8. Courier charges
    {
      num: 8,
      name: 'Courier Charges (EKART)',
      value: formatRupees(summary.courierChargesPaise),
      category: 'cost',
      definition: 'EKART charges for these orders, GST included. Taken from each seller\'s share, not from BioCart.',
      status: 'Paid by sellers'
    },
    // 9. Gateway processing fees
    {
      num: 9,
      name: 'Cashfree Payment Fees',
      value: formatRupees(summary.gatewayProcessingFeesPaise),
      category: 'cost',
      definition: `What Cashfree actually charged, GST on its fee included. Paid by BioCart, never by the seller.${summary.gatewayFeesPendingCount ? ` ${summary.gatewayFeesPendingCount} order(s) not yet reported by Cashfree.` : ''}`,
      status: 'Paid by BioCart'
    },
    // 10. Platform commission
    {
      num: 10,
      name: 'BioCart Commission',
      value: formatRupees(summary.platformCommissionRevenuePaise),
      category: 'revenue',
      definition: 'Commission on paid orders at each seller\'s own rate, without cancelled or refunded items. No GST is added.',
      status: 'BioCart income'
    },
    // 11. Refunds
    {
      num: 11,
      name: 'Refunds To Customers',
      value: formatRupees(summary.refundsAndChargebacksPaise),
      category: 'cost',
      definition: 'Money returned to customers on paid orders. Unpaid checkouts are not counted.',
      status: 'Returned'
    },
    // 12. Vendor earnings
    {
      num: 12,
      name: 'Sellers\' Earnings',
      value: formatRupees(summary.vendorEarningsAccruedPaise),
      category: 'liabilities',
      definition: 'What sellers get for these orders: items − their own coupon − commission − courier.',
      status: 'Sellers'
    },
    // 13. Owed to sellers now
    {
      num: 13,
      name: 'Owed To Sellers Now',
      value: formatRupees(summary.vendorWalletLiabilitiesPaise),
      category: 'liabilities',
      definition: 'All sellers\' wallets today: pending + available + this week\'s payout + on hold − amounts to deduct. All time, not only this period.',
      status: 'Balance today'
    },
    // 14. Payouts
    {
      num: 14,
      name: 'Paid To Sellers',
      value: formatRupees(summary.payoutsPaidPaise),
      category: 'liabilities',
      definition: `All time. To pay: ${formatRupees(summary.payoutsReadyPaise)} • On hold: ${formatRupees(summary.payoutsOnHoldPaise)} • On the way: ${formatRupees(summary.payoutsProcessingPaise)} • Needs review: ${formatRupees(summary.payoutsNeedsReviewPaise)} • Failed: ${formatRupees(summary.payoutsFailedPaise)}.`,
      status: 'Bank transfers'
    },
    // 15. Money left
    {
      num: 15,
      name: 'Customer Money Left',
      value: formatRupees(summary.availablePlatformFundsPaise),
      category: 'cash',
      definition: 'All time: customer payments received − refunds − Cashfree fees − seller payouts. EKART wallet recharges, onboarding fees and Cashfree transfer charges (see Payouts) are not included.',
      status: 'Calculated'
    }
  ];

  const filteredMetrics = activeTab === 'all' 
    ? metrics 
    : metrics.filter(m => m.category === activeTab);

  const exportCSV = () => {
    const headers = ['Metric Number', 'Financial Metric Name', 'Value (INR)', 'Category', 'Authoritative Definition', 'Status'];
    const rows = metrics.map(m => [
      m.num,
      `"${m.name}"`,
      `"${m.value}"`,
      m.category,
      `"${m.definition.replace(/"/g, '""')}"`,
      `"${m.status}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `BioCart_Financial_Position_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Top Controls & Navigation */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2 overflow-x-auto w-full md:w-auto">
          {[
            { id: 'all', label: 'All 15 Metrics' },
            { id: 'gmv', label: 'GMV & Volumes' },
            { id: 'revenue', label: 'Platform Revenue' },
            { id: 'liabilities', label: 'Vendor Liabilities' },
            { id: 'cash', label: 'Cash & Solvency' }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          onClick={exportCSV}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-colors shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-slate-600" />
          Export Financial Report (CSV)
        </button>
      </div>

      {/* 15 Financial Metric Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredMetrics.map((metric) => (
          <div
            key={metric.num}
            className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                  #{metric.num}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                  {metric.status}
                </span>
              </div>

              <h3 className="text-sm font-bold text-slate-900 mt-2">{metric.name}</h3>
              <div className="mt-2 text-2xl font-black text-slate-900 font-mono tracking-tight">
                {metric.value}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100">
              <p className="text-xs text-slate-500 leading-relaxed">
                {metric.definition}
              </p>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span>Period: {dateRangeLabel}</span>
                <span>Currency: INR (₹)</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
