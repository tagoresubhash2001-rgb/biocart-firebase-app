/** What the courier booking screens offer first: the parcel worked out from the ordered products when the order was placed. */
export interface ParcelSuggestion {
  weightGrams: number;
  /** "30x20x12", or null when a product in the order has no box size on record */
  size: string | null;
}

export function suggestParcel(order: any): ParcelSuggestion {
  const courier = order?.courier || {};
  const products = Math.round(Number(order?.totalWeightGrams) || 0);
  // estimatedGrams includes the packing material; it is a plain guess when a product had no weight on record.
  const packed = courier.weightIncomplete ? 0 : Math.round(Number(courier.estimatedGrams) || 0);
  const box = courier.suggestedBoxCm;
  const sides = [box?.lengthCm, box?.widthCm, box?.heightCm].map(Number);
  return {
    weightGrams: Math.max(products, packed),
    size: sides.every((n) => n > 0) ? sides.join('x') : null,
  };
}
