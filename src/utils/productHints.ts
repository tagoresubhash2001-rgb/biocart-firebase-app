import type { Product } from '../types';
import { hasParcelDetails } from '../components/ui/ParcelFields';

/** What a live product still lacks. Each point is something shoppers look for, or the courier charge depends on. */
export function missingProductDetails(p: Partial<Product>): string[] {
  const photos = new Set([p.image, ...(p.images || [])].filter(Boolean)).size;
  const out: string[] = [];
  if (photos < 4) out.push(`${4 - photos} more photo${4 - photos > 1 ? 's' : ''}`);
  if ((p.description || '').trim().length < 60) out.push('a fuller description');
  if (!(Number(p.mrp) > 0)) out.push('MRP');
  if (!hasParcelDetails(p)) out.push('packed weight and box size');
  return out;
}
