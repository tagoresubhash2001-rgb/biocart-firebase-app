// Star meanings and the two preset reason chips per star. Keep in step with functions/src/reviews.ts.
export const STAR_MEANING: Record<number, string> = { 1: 'Very poor', 2: 'Poor', 3: 'Average', 4: 'Good', 5: 'Excellent' };
export const STAR_REASONS: Record<number, [string, string]> = {
  1: ['Poor quality', 'Not as described'],
  2: ['Below expectations', 'Damaged packing'],
  3: ['Okay for the price', 'Slow results'],
  4: ['Good quality', 'Fast delivery'],
  5: ['Excellent results', 'Great value'],
};
