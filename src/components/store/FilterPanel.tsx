import React from 'react';
import { countFilters, NO_FILTERS, PRICE_BANDS, ShopFilters } from '../../utils/shopFilters';

const Row: React.FC<{ type: 'radio' | 'checkbox'; name?: string; checked: boolean; onChange: () => void; children: React.ReactNode }> = ({ type, name, checked, onChange, children }) => (
  <label className="flex items-center gap-2.5 min-h-10 lg:min-h-8 text-sm text-slate-800 cursor-pointer">
    <input type={type} name={name} checked={checked} onChange={onChange} className="w-4 h-4 accent-[#004643]" />
    <span className="truncate">{children}</span>
  </label>
);

export const FilterPanel: React.FC<{ filters: ShopFilters; brands: string[]; onChange: (f: ShopFilters) => void; idPrefix: string }> = ({ filters, brands, onChange, idPrefix }) => {
  const set = (part: Partial<ShopFilters>) => onChange({ ...filters, ...part });
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between min-h-8">
        <h2 className="text-base font-bold text-slate-900">Filters</h2>
        {countFilters(filters) > 0 && <button type="button" onClick={() => onChange(NO_FILTERS)} className="min-h-8 text-sm font-semibold text-[#004643] underline cursor-pointer">Clear all</button>}
      </div>
      <fieldset>
        <legend className="text-sm font-semibold text-slate-900 mb-1">Price</legend>
        <Row type="radio" name={`${idPrefix}-price`} checked={!filters.price} onChange={() => set({ price: '' })}>Any price</Row>
        {PRICE_BANDS.map((b) => <Row key={b.id} type="radio" name={`${idPrefix}-price`} checked={filters.price === b.id} onChange={() => set({ price: b.id })}>{b.label}</Row>)}
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold text-slate-900 mb-1">Show only</legend>
        <Row type="checkbox" checked={filters.inStock} onChange={() => set({ inStock: !filters.inStock })}>In stock</Row>
        <Row type="checkbox" checked={filters.offer} onChange={() => set({ offer: !filters.offer })}>On offer</Row>
        <Row type="checkbox" checked={filters.rated} onChange={() => set({ rated: !filters.rated })}>Rated 4 and above</Row>
      </fieldset>
      {brands.length > 1 && (
        <fieldset>
          <legend className="text-sm font-semibold text-slate-900 mb-1">Brand</legend>
          <div className="max-h-64 overflow-y-auto">
            {brands.map((b) => <Row key={b} type="checkbox" checked={filters.brands.includes(b)} onChange={() => set({ brands: filters.brands.includes(b) ? filters.brands.filter((x) => x !== b) : [...filters.brands, b] })}>{b}</Row>)}
          </div>
        </fieldset>
      )}
    </div>
  );
};
