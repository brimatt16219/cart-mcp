import type { Minor } from '../domain/money.ts';
import type { Destination, DiscountRule, FulfillmentOption } from '../domain/pricing.ts';

export interface TaxCalculator {
  /** Tax rate for the destination in basis points (850 is 8.5%). */
  rateFor(destination: Destination): Promise<number>;
}

export interface FulfillmentRates {
  /** Ways to deliver to the destination. Empty when it is not served. */
  optionsFor(
    destination: Destination,
    context: { readonly subtotal: Minor; readonly currency: string },
  ): Promise<readonly FulfillmentOption[]>;
}

export interface DiscountCatalog {
  /** Looks up a normalised (upper-case) code. */
  find(code: string): Promise<DiscountRule | undefined>;
}
