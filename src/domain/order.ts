import type { Checkout, CheckoutLine } from './checkout.ts';
import { DomainError } from './errors.ts';
import type { Minor } from './money.ts';
import type { Destination, FulfillmentOption } from './pricing.ts';
import type { Total } from './totals.ts';

/** A paid checkout. Created exactly once per checkout. */
export interface Order {
  readonly id: string;
  readonly owner: string;
  readonly checkoutId: string;
  /** Short human-readable reference, for example "CM-1042". */
  readonly label: string;
  readonly status: 'paid';
  readonly currency: string;
  readonly lines: readonly CheckoutLine[];
  readonly totals: readonly Total[];
  readonly total: Minor;
  readonly destination: Destination;
  readonly fulfillment: FulfillmentOption;
  readonly paymentSessionId: string;
  readonly createdAt: string;
}

/** Builds the order for a checkout whose payment has just been confirmed. */
export function orderFromCheckout(
  checkout: Checkout,
  init: { id: string; label: string; now: string },
): Order {
  if (checkout.status !== 'complete_in_progress') {
    throw new DomainError(
      'invalid_state',
      `An order can only be created once payment is confirmed; the checkout is ${checkout.status}.`,
    );
  }
  const fulfillment = checkout.fulfillmentOptions.find(
    (option) => option.id === checkout.selectedFulfillmentOptionId,
  );
  if (!checkout.destination || !fulfillment || !checkout.payment) {
    throw new DomainError('invalid_state', 'The checkout is missing what an order needs.');
  }
  return {
    id: init.id,
    owner: checkout.owner,
    checkoutId: checkout.id,
    label: init.label,
    status: 'paid',
    currency: checkout.currency,
    lines: checkout.lines,
    totals: checkout.totals,
    total: checkout.payment.amount,
    destination: checkout.destination,
    fulfillment,
    paymentSessionId: checkout.payment.sessionId,
    createdAt: init.now,
  };
}
