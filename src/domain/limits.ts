import type { Minor } from './money.ts';

/** Bounds on what a caller can assemble, enforced whenever a cart or checkout changes. */
export interface Limits {
  readonly maxQuantityPerLine: number;
  readonly maxLines: number;
  /** Highest merchandise subtotal a cart may reach, in minor units. */
  readonly maxCartValue: Minor;
  /** Failed discount codes allowed on one checkout before further codes are refused. */
  readonly maxFailedDiscountAttempts: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxQuantityPerLine: 10,
  maxLines: 50,
  maxCartValue: 1_000_000,
  maxFailedDiscountAttempts: 5,
};
