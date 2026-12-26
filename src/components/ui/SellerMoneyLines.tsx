import React from 'react';
import { formatPaise, sellerOrderMoney } from '../../utils/sellerMoney';

/** One seller's money on one order. The seller and the admin see exactly these lines. */
export const SellerMoneyLines: React.FC<{ order: any }> = ({ order }) => {
  const m = sellerOrderMoney(order);
  const grams = order.courier?.actualBillableGrams ?? order.courier?.billableWeightGrams;
  const lines: Array<[string, number]> = [
    ['Items', m.itemsPaise],
    ...(m.sellerCouponPaise ? [['Seller coupon', -m.sellerCouponPaise] as [string, number]] : []),
    [`Commission${order.commissionPercent != null ? ` ${order.commissionPercent}%` : ''}`, -m.commissionPaise],
    [`Courier (EKART${grams ? ` ${(grams / 1000).toFixed(1)}kg` : ''})`, -m.courierPaise],
  ];
  return (
    <div className="text-[11px] space-y-0.5 min-w-[11rem]" data-testid="seller-money">
      {!m.reversed && lines.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 text-slate-600">
          <span>{label}</span>
          <span className="font-mono">{value < 0 ? '-' : ''}{formatPaise(Math.abs(value))}</span>
        </div>
      ))}
      <div className="flex justify-between gap-3 font-bold text-emerald-700">
        <span>Seller gets</span>
        <span className="font-mono">{formatPaise(m.payoutPaise)}</span>
      </div>
      {m.reversed && <p className="text-slate-500">Cancelled or refunded</p>}
      {m.owedPaise > 0 && <p className="text-rose-700">Courier {formatPaise(m.owedPaise)} comes off the next payout</p>}
    </div>
  );
};
