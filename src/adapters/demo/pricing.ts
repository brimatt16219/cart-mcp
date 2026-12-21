import type { Minor } from '../../domain/money.ts';
import type { Destination, DiscountRule, FulfillmentOption } from '../../domain/pricing.ts';
import type { DiscountCatalog, FulfillmentRates, TaxCalculator } from '../../ports/pricing.ts';

/**
 * Flat demo tables. The rates are illustrative round numbers, not tax advice
 * and not real carrier prices. A real deployment replaces these adapters with
 * a tax service and a shipping rate provider.
 */

const TAX_BY_REGION: Readonly<Record<string, number>> = {
  'US-CA': 850,
  'US-NY': 800,
  'US-TX': 625,
  'US-WA': 650,
};

const TAX_BY_COUNTRY: Readonly<Record<string, number>> = {
  US: 0,
  CA: 500,
  GB: 2000,
  DE: 1900,
  FR: 2000,
  AU: 1000,
};

export const demoTax: TaxCalculator = {
  async rateFor(destination: Destination): Promise<number> {
    const regional = destination.region
      ? TAX_BY_REGION[`${destination.country}-${destination.region}`]
      : undefined;
    return regional ?? TAX_BY_COUNTRY[destination.country] ?? 0;
  },
};

const DOMESTIC = 'US';
const SERVED = new Set(['US', 'CA', 'GB', 'DE', 'FR', 'AU']);
/** Domestic standard shipping is free from this merchandise subtotal. */
const FREE_STANDARD_FROM: Minor = 7500;

export const demoFulfillment: FulfillmentRates = {
  async optionsFor(destination, context): Promise<readonly FulfillmentOption[]> {
    if (!SERVED.has(destination.country) || context.currency !== 'USD') {
      return [];
    }
    if (destination.country === DOMESTIC) {
      const free = context.subtotal >= FREE_STANDARD_FROM;
      return [
        {
          id: 'standard',
          title: free ? 'Standard shipping (free over $75)' : 'Standard shipping',
          amount: free ? 0 : 500,
          estimate: '3 to 5 business days',
        },
        {
          id: 'express',
          title: 'Express shipping',
          amount: 1500,
          estimate: '1 to 2 business days',
        },
      ];
    }
    return [
      {
        id: 'standard',
        title: 'International standard',
        amount: 1500,
        estimate: '7 to 14 business days',
      },
      {
        id: 'express',
        title: 'International express',
        amount: 3500,
        estimate: '3 to 5 business days',
      },
    ];
  },
};

/** Discount codes held in memory. */
export class StaticDiscounts implements DiscountCatalog {
  readonly #rules: ReadonlyMap<string, DiscountRule>;

  constructor(rules: readonly DiscountRule[]) {
    this.#rules = new Map(rules.map((rule) => [rule.code, rule]));
  }

  async find(code: string): Promise<DiscountRule | undefined> {
    return this.#rules.get(code);
  }
}
