import type { Minor } from './money.ts';

/** Cost categories, in UCP's vocabulary. */
export type TotalType =
  'subtotal' | 'items_discount' | 'discount' | 'fulfillment' | 'tax' | 'fee' | 'total';

/**
 * One entry of a pricing breakdown. Discounts are negative. A breakdown has
 * exactly one subtotal and exactly one total.
 */
export interface Total {
  readonly type: TotalType;
  readonly amount: Minor;
  readonly displayText?: string;
}

/** Reads the grand total out of a breakdown. */
export function grandTotal(totals: readonly Total[]): Minor {
  const total = totals.find((entry) => entry.type === 'total');
  if (!total) {
    throw new Error('A totals breakdown must contain a total entry');
  }
  return total.amount;
}
