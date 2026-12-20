import React from 'react';
import { formatQuantity, normalizeUnit } from '../../utils/productText';

/** Net quantity in one pack (e.g. 500 g, 1 L, 12 pcs) — shown to customers right under the price. */
export const QuantityFields: React.FC<{
  value: { netQuantity?: number | string; netUnit?: string; price?: number };
  onChange: (patch: { netQuantity?: number; netUnit?: string }) => void;
  required?: boolean;
}> = ({ value, onChange, required }) => {
  const label = formatQuantity(value.netQuantity, value.netUnit);
  return (
    <div className="grid grid-cols-2 gap-3" data-testid="quantity-fields">
      <div>
        <label className="block text-[#777777] mb-1">Quantity in one pack {required ? '*' : ''}</label>
        <input
          type="number"
          min="0"
          step="any"
          required={required}
          value={value.netQuantity ?? ''}
          onChange={(e) => onChange({ netQuantity: e.target.value === '' ? undefined : Number(e.target.value) })}
          placeholder="e.g. 500"
          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
        />
      </div>
      <div>
        <label className="block text-[#777777] mb-1">Unit {required ? '*' : ''}</label>
        <select
          required={required}
          value={normalizeUnit(value.netUnit) || ''}
          onChange={(e) => onChange({ netUnit: e.target.value })}
          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
        >
          <option value="">Select unit</option>
          <option value="g">g (grams)</option>
          <option value="kg">kg (kilograms)</option>
          <option value="ml">ml (millilitres)</option>
          <option value="L">L (litres)</option>
          <option value="pcs">pcs (pieces)</option>
          <option value="pack">pack</option>
        </select>
      </div>
      {label && (
        <p className="col-span-2 text-[11px] text-emerald-700 font-semibold">
          Customers see under the price: {label}
        </p>
      )}
    </div>
  );
};
