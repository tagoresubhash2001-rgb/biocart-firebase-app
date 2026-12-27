import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare, Square, X, RefreshCw } from 'lucide-react';
import { formatPaise } from '../../utils/sellerMoney';

const REASONS = ['Out of stock', 'Damaged stock', 'Not enough quantity', 'Cannot deliver on time'];

export type ItemsDecision =
  | { newStatus: 'accepted'; rejectedItems?: number[]; rejectionReason?: string }
  | { newStatus: 'rejected'; rejectionReason: string };

interface Props {
  order: any;
  onClose: () => void;
  /** Resolves true when the order was saved; the checklist then closes. */
  onSubmit: (decision: ItemsDecision) => Promise<boolean>;
}

/** New order: tick the items that can be sent. Unticked items are refunded to the customer. */
export const OrderItemsChecklist: React.FC<Props> = ({ order, onClose, onSubmit }) => {
  const items: any[] = order.items || [];
  const [accepted, setAccepted] = useState<boolean[]>(() => items.map(() => true));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const rejectedItems = items.map((_, i) => i).filter((i) => !accepted[i]);
  const yes = items.length - rejectedItems.length;
  const no = rejectedItems.length;
  const backPaise = rejectedItems.reduce((s, i) => s + Math.round(items[i].price * 100) * items[i].quantity - (Number(items[i].discountPaise) || 0), 0);
  const cod = order.paymentMethod === 'cod';

  const submit = async () => {
    const rejectionReason = reason.trim();
    setSaving(true);
    const saved = await onSubmit(no === 0 ? { newStatus: 'accepted' } : yes === 0 ? { newStatus: 'rejected', rejectionReason } : { newStatus: 'accepted', rejectedItems, rejectionReason });
    if (saved) onClose(); else setSaving(false);
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="Choose items to accept" data-testid="items-checklist">
      <div className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 p-5 border-b border-slate-100">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">Which items can you send?</h3>
            <p className="text-xs text-slate-500 mt-0.5 break-all">Order {order.orderNumber}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-2 text-slate-500 hover:bg-slate-100 rounded-xl cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto">
          <div className="flex gap-2">
            <button type="button" onClick={() => setAccepted(items.map(() => true))} className="px-3 py-2 text-xs font-bold rounded-xl border border-emerald-300 text-emerald-800 hover:bg-emerald-50 cursor-pointer">Accept all</button>
            <button type="button" onClick={() => setAccepted(items.map(() => false))} className="px-3 py-2 text-xs font-bold rounded-xl border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer">Reject all</button>
          </div>
          {items.map((it, i) => (
            <button
              key={i} type="button" role="checkbox" aria-checked={accepted[i]} data-testid={`item-check-${i}`}
              onClick={() => setAccepted((a) => a.map((v, j) => (j === i ? !v : v)))}
              className={`w-full flex items-center gap-3 p-3 rounded-2xl border text-left cursor-pointer ${accepted[i] ? 'border-emerald-300 bg-emerald-50' : 'border-red-200 bg-red-50'}`}
            >
              {accepted[i] ? <CheckSquare className="w-6 h-6 text-emerald-700 shrink-0" /> : <Square className="w-6 h-6 text-red-500 shrink-0" />}
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-900 break-words">{it.name}</span>
                <span className="block text-xs text-slate-600">Quantity {it.quantity} · {formatPaise(it.price * it.quantity * 100)}</span>
              </span>
              <span className={`text-xs font-bold shrink-0 ${accepted[i] ? 'text-emerald-800' : 'text-red-700'}`}>{accepted[i] ? 'Accept' : 'Reject'}</span>
            </button>
          ))}

          {no > 0 && (
            <div className="space-y-2 pt-1">
              <p className="text-xs font-bold text-slate-800">Why can't you send {no === 1 ? 'this item' : 'these items'}?</p>
              <div className="flex flex-wrap gap-2">
                {REASONS.map((r) => (
                  <button key={r} type="button" onClick={() => setReason(r)} className={`px-3 py-1.5 text-xs font-semibold rounded-full border cursor-pointer ${reason === r ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>{r}</button>
                ))}
              </div>
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Or write the reason" aria-label="Reason" className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-emerald-500" />
              <p className="text-xs text-slate-600">
                {cod ? `The customer pays ${formatPaise(backPaise)} less on delivery.` : `${formatPaise(backPaise)} goes back to the customer automatically.`} This cannot be undone.
              </p>
            </div>
          )}
        </div>

        <div className="p-5 border-t border-slate-100">
          <button
            type="button" onClick={submit} disabled={saving || (no > 0 && reason.trim().length < 3)} data-testid="items-submit"
            className={`w-full py-3 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer ${yes === 0 ? 'bg-red-700 hover:bg-red-800' : 'bg-emerald-700 hover:bg-emerald-800'}`}
          >
            {saving && <RefreshCw className="w-4 h-4 animate-spin" />}
            {no === 0 ? `Accept all ${items.length} items` : yes === 0 ? 'Reject the whole order' : `Accept ${yes}, reject ${no}`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
