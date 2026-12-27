/** A seller's product submission as shown on seller and admin screens: BioCart's own edits win over the seller's values. */
export const submissionValues = (s: any): any => ({ ...s, ...(s.editedProduct || {}), image: s.editedProduct?.editedImage || s.image });

/** What a draft still needs before it can be sent for approval. Same rules as validateProduct in functions/src/catalog.ts. */
export function missingDetails(d: any): string[] {
  const positive = (v: unknown) => Number(v) > 0;
  return [
    !String(d.name || '').trim() && 'name',
    !d.category && 'category',
    !d.image ? 'photos' : !(d.images || []).length && 'one more photo',
    !positive(d.originalPrice) && 'original price',
    !positive(d.mrp) && 'MRP',
    !positive(d.price) && 'selling price',
    !(positive(d.weight) && d.unit) && 'pack quantity',
    !positive(d.stockQuantity) && 'stock',
  ].filter(Boolean) as string[];
}

export const SUBMISSION_LABEL: Record<string, string> = {
  DRAFT: 'Draft, not sent yet',
  PENDING_REVIEW: 'Waiting for BioCart approval',
  UNDER_REVIEW: 'BioCart is checking',
  REVISION_REQUIRED: 'BioCart asked for changes',
  APPROVED: 'Approved, goes live soon',
  REJECTED: 'Not approved',
};
