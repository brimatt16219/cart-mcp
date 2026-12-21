import { type Minor, portion, sum, times } from './money.ts';
import type { Total } from './totals.ts';

/** Enough of an address to quote shipping and tax. Never a street address. */
export interface Destination {
  /** ISO 3166-1 alpha-2, upper case. */
  readonly country: string;
  readonly region?: string;
  readonly postalCode?: string;
}

export interface FulfillmentOption {
  readonly id: string;
  readonly title: string;
  readonly amount: Minor;
  /** For example "3 to 5 business days". */
  readonly estimate?: string;
}

export type DiscountKind = 'percent' | 'fixed' | 'free_shipping';

export interface DiscountRule {
  /** Upper-case code as the buyer would type it. */
  readonly code: string;
  readonly kind: DiscountKind;
  /** Basis points for percent, minor units for fixed, ignored for free_shipping. */
  readonly value: number;
  /** Merchandise subtotal required before the code applies. */
  readonly minSubtotal?: Minor;
  /** RFC 3339 instant after which the code no longer applies. */
  readonly expiresAt?: string;
}

/** Codes are compared without regard to case or surrounding space. */
export function normalizeDiscountCode(code: string): string {
  return code.trim().toUpperCase();
}

/** Returns why a rule does not apply, or undefined when it does. */
export function discountIneligibility(
  rule: DiscountRule,
  subtotal: Minor,
  now: string,
): string | undefined {
  if (rule.expiresAt !== undefined && Date.parse(rule.expiresAt) <= Date.parse(now)) {
    return 'it has expired';
  }
  if (rule.minSubtotal !== undefined && subtotal < rule.minSubtotal) {
    return 'the cart is below the minimum spend for it';
  }
  return undefined;
}

export interface PricingInput {
  readonly lines: readonly { readonly unitPrice: Minor; readonly quantity: number }[];
  /** Rules already checked for eligibility, in the order they should apply. */
  readonly discounts: readonly DiscountRule[];
  readonly fulfillment?: FulfillmentOption;
  /** Tax rate in basis points. Omit when the destination is not known yet. */
  readonly taxRateBps?: number;
}

export function merchandiseSubtotal(lines: PricingInput['lines']): Minor {
  return sum(lines.map((line) => times(line.unitPrice, line.quantity)));
}

/**
 * Computes the totals breakdown.
 *
 * - Merchandise discounts apply in order and together never exceed the subtotal.
 * - A free-shipping code cancels the fulfillment charge.
 * - Tax is charged on merchandise after discounts, not on shipping.
 *
 * The entries always sum to the total, and there is exactly one subtotal and
 * one total.
 */
export function price(input: PricingInput): Total[] {
  const subtotal = merchandiseSubtotal(input.lines);
  const totals: Total[] = [{ type: 'subtotal', amount: subtotal }];

  let remaining = subtotal;
  let freeShipping: DiscountRule | undefined;
  for (const rule of input.discounts) {
    if (rule.kind === 'free_shipping') {
      freeShipping ??= rule;
      continue;
    }
    const wanted = rule.kind === 'percent' ? portion(subtotal, rule.value) : rule.value;
    const applied = Math.min(wanted, remaining);
    if (applied > 0) {
      remaining -= applied;
      totals.push({ type: 'discount', amount: -applied, displayText: rule.code });
    }
  }

  let fulfillmentCharge = 0;
  if (input.fulfillment) {
    fulfillmentCharge = input.fulfillment.amount;
    totals.push({
      type: 'fulfillment',
      amount: fulfillmentCharge,
      displayText: input.fulfillment.title,
    });
    if (freeShipping && fulfillmentCharge > 0) {
      totals.push({ type: 'discount', amount: -fulfillmentCharge, displayText: freeShipping.code });
      fulfillmentCharge = 0;
    }
  }

  let tax = 0;
  if (input.taxRateBps !== undefined) {
    tax = portion(remaining, input.taxRateBps);
    totals.push({ type: 'tax', amount: tax });
  }

  totals.push({ type: 'total', amount: sum([remaining, fulfillmentCharge, tax]) });
  return totals;
}
