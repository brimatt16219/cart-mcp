import type { VariantLookup } from './catalog.ts';
import { DomainError } from './errors.ts';
import type { Limits } from './limits.ts';
import { errorMessage, hasError, type Message, warningMessage } from './messages.ts';
import { formatMoney, type Minor } from './money.ts';
import { type Destination, type DiscountRule, type FulfillmentOption, price } from './pricing.ts';
import { grandTotal, type Total } from './totals.ts';

/** UCP's checkout statuses. */
export type CheckoutStatus =
  | 'incomplete'
  | 'ready_for_complete'
  | 'requires_escalation'
  | 'complete_in_progress'
  | 'completed'
  | 'canceled';

const TRANSITIONS: Readonly<Record<CheckoutStatus, readonly CheckoutStatus[]>> = {
  incomplete: ['incomplete', 'ready_for_complete', 'canceled'],
  ready_for_complete: ['incomplete', 'ready_for_complete', 'requires_escalation', 'canceled'],
  requires_escalation: ['incomplete', 'ready_for_complete', 'complete_in_progress', 'canceled'],
  complete_in_progress: ['completed'],
  completed: [],
  canceled: [],
};

export function canTransition(from: CheckoutStatus, to: CheckoutStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Completed and canceled checkouts never change again. */
export function isTerminal(status: CheckoutStatus): boolean {
  return status === 'completed' || status === 'canceled';
}

/** A line as it will be charged: title and price fixed at the moment it was resolved. */
export interface CheckoutLine {
  readonly id: string;
  readonly variantId: string;
  readonly title: string;
  readonly unitPrice: Minor;
  readonly quantity: number;
  readonly imageUrl?: string;
}

/** An open session with the payment provider, for an exact amount. */
export interface PaymentRef {
  readonly sessionId: string;
  /** The hosted page the buyer pays on. */
  readonly url: string;
  readonly amount: Minor;
  readonly expiresAt: string;
  /** Which payment attempt on this checkout the session belongs to, counting from 1. */
  readonly attempt: number;
}

export interface Checkout {
  readonly id: string;
  readonly owner: string;
  readonly cartId: string;
  readonly currency: string;
  readonly status: CheckoutStatus;
  readonly lines: readonly CheckoutLine[];
  readonly destination?: Destination;
  readonly fulfillmentOptions: readonly FulfillmentOption[];
  readonly selectedFulfillmentOptionId?: string;
  readonly discountCodes: readonly string[];
  readonly failedDiscountAttempts: number;
  readonly totals: readonly Total[];
  /** The total in the last response sent to the caller. Completion requires it to still hold. */
  readonly quotedTotal: Minor;
  readonly messages: readonly Message[];
  readonly payment?: PaymentRef;
  /** How many payment sessions have been opened for this checkout so far. */
  readonly paymentAttempts: number;
  readonly orderId?: string;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LineInput {
  readonly variantId: string;
  readonly quantity: number;
  /** The price last shown for this line, used to notice changes. */
  readonly unitPrice: Minor;
}

export interface ResolvedLines {
  readonly lines: readonly CheckoutLine[];
  readonly messages: readonly Message[];
}

/**
 * Checks lines against the catalog as it is now. Unavailable lines are left
 * out, quantities are reduced to what can be sold, and prices are updated.
 * Each change is reported once through a message; the total-changed check at
 * completion makes sure the buyer sees the result before paying.
 */
export function resolveLines(
  inputs: readonly LineInput[],
  lookup: VariantLookup,
  limits: Limits,
  currency: string,
): ResolvedLines {
  const lines: CheckoutLine[] = [];
  const messages: Message[] = [];

  for (const input of inputs) {
    const variant = lookup(input.variantId);
    if (!variant || variant.available <= 0 || variant.currency !== currency) {
      messages.push(
        warningMessage(
          'out_of_stock',
          `${variant?.title ?? 'An item'} is no longer available and was left out of the checkout.`,
        ),
      );
      continue;
    }

    const path = `$.line_items[${lines.length}]`;
    const quantity = Math.min(input.quantity, variant.available, limits.maxQuantityPerLine);
    if (quantity < input.quantity) {
      messages.push(
        warningMessage(
          'quantity_adjusted',
          `${variant.title}: quantity reduced from ${input.quantity} to ${quantity}.`,
          path,
        ),
      );
    }
    if (variant.price !== input.unitPrice) {
      messages.push(
        warningMessage(
          'price_changed',
          `${variant.title} changed price from ${formatMoney(input.unitPrice, currency)} to ${formatMoney(variant.price, currency)}.`,
          path,
        ),
      );
    }

    lines.push({
      id: `li_${lines.length + 1}`,
      variantId: variant.id,
      title: variant.title,
      unitPrice: variant.price,
      quantity,
      ...(variant.imageUrl ? { imageUrl: variant.imageUrl } : {}),
    });
  }

  return { lines, messages };
}

export interface EvaluationInput {
  readonly lines: readonly CheckoutLine[];
  readonly destination?: Destination;
  /** Options available for the destination. Empty when there is no destination. */
  readonly fulfillmentOptions: readonly FulfillmentOption[];
  readonly selectedFulfillmentOptionId?: string;
  /** Eligible rules for the checkout's codes, in order. */
  readonly discounts: readonly DiscountRule[];
  /** Omit when there is no destination. */
  readonly taxRateBps?: number;
}

export interface Evaluation {
  readonly status: 'incomplete' | 'ready_for_complete';
  readonly totals: readonly Total[];
  readonly total: Minor;
  /** What still stands between this checkout and payment. */
  readonly messages: readonly Message[];
}

/** Prices the checkout and decides whether it is ready to be paid for. */
export function evaluate(input: EvaluationInput): Evaluation {
  const messages: Message[] = [];
  const selected = input.fulfillmentOptions.find(
    (option) => option.id === input.selectedFulfillmentOptionId,
  );

  if (input.lines.length === 0) {
    messages.push(
      errorMessage(
        'empty_cart',
        'recoverable',
        'There is nothing to buy. Add items with update_cart_items, then call create_checkout again.',
        '$.line_items',
      ),
    );
  }

  if (!input.destination) {
    messages.push(
      errorMessage(
        'missing_destination',
        'requires_buyer_input',
        'Ask the buyer which country and postal code to ship to, then call update_checkout with destination.',
        '$.destination',
      ),
    );
  } else if (input.fulfillmentOptions.length === 0) {
    messages.push(
      errorMessage(
        'destination_not_served',
        'requires_buyer_input',
        `Nothing ships to ${input.destination.country}. Ask the buyer for a different destination.`,
        '$.destination',
      ),
    );
  } else if (!selected) {
    messages.push(
      errorMessage(
        'missing_fulfillment_option',
        'recoverable',
        'Ask the buyer to pick one of fulfillment_options, then call update_checkout with fulfillment_option_id.',
        '$.selected_fulfillment_option_id',
      ),
    );
  }

  const totals = price({
    lines: input.lines,
    discounts: input.discounts,
    ...(selected ? { fulfillment: selected } : {}),
    ...(input.taxRateBps !== undefined ? { taxRateBps: input.taxRateBps } : {}),
  });

  return {
    status: hasError(messages) ? 'incomplete' : 'ready_for_complete',
    totals,
    total: grandTotal(totals),
    messages,
  };
}

function transition(checkout: Checkout, to: CheckoutStatus, action: string): void {
  if (!canTransition(checkout.status, to)) {
    throw new DomainError(
      'invalid_transition',
      `Cannot ${action}: the checkout is ${checkout.status}.`,
    );
  }
}

/** The editable fields of a checkout, replaced together when it is re-evaluated. */
export interface CheckoutRevision {
  readonly lines: readonly CheckoutLine[];
  readonly destination?: Destination;
  readonly fulfillmentOptions: readonly FulfillmentOption[];
  readonly selectedFulfillmentOptionId?: string;
  readonly discountCodes: readonly string[];
  readonly failedDiscountAttempts: number;
}

/**
 * Applies new inputs and their evaluation. Only for checkouts that are still
 * being prepared; an open payment session must be voided first.
 */
export function revise(
  checkout: Checkout,
  revision: CheckoutRevision,
  evaluation: Evaluation,
  notices: readonly Message[],
  now: string,
): Checkout {
  if (checkout.status !== 'incomplete' && checkout.status !== 'ready_for_complete') {
    throw new DomainError(
      'invalid_transition',
      `Cannot change the checkout: it is ${checkout.status}.`,
    );
  }
  const { destination: _d, selectedFulfillmentOptionId: _s, payment: _p, ...rest } = checkout;
  return {
    ...rest,
    lines: revision.lines,
    ...(revision.destination ? { destination: revision.destination } : {}),
    fulfillmentOptions: revision.fulfillmentOptions,
    ...(revision.selectedFulfillmentOptionId
      ? { selectedFulfillmentOptionId: revision.selectedFulfillmentOptionId }
      : {}),
    discountCodes: revision.discountCodes,
    failedDiscountAttempts: revision.failedDiscountAttempts,
    status: evaluation.status,
    totals: evaluation.totals,
    quotedTotal: evaluation.total,
    messages: [...evaluation.messages, ...notices],
    updatedAt: now,
  };
}

/** Opens the hand-off: the buyer now has to pay on the hosted page. */
export function startPayment(checkout: Checkout, payment: PaymentRef, now: string): Checkout {
  transition(checkout, 'requires_escalation', 'start payment');
  if (payment.amount !== checkout.quotedTotal) {
    throw new DomainError(
      'invalid_state',
      'The payment session amount does not match the checkout total.',
    );
  }
  if (payment.attempt <= checkout.paymentAttempts) {
    throw new DomainError('invalid_state', 'The payment session belongs to an earlier attempt.');
  }
  return {
    ...checkout,
    status: 'requires_escalation',
    payment,
    paymentAttempts: payment.attempt,
    updatedAt: now,
  };
}

/** Drops an open payment session so the checkout can be changed again. */
export function voidPayment(checkout: Checkout, now: string): Checkout {
  transition(checkout, 'ready_for_complete', 'void the payment session');
  const { payment: _payment, ...rest } = checkout;
  return { ...rest, status: 'ready_for_complete', updatedAt: now };
}

/** Records that the provider confirmed payment of exactly the expected amount. */
export function confirmPayment(checkout: Checkout, paidAmount: Minor, now: string): Checkout {
  transition(checkout, 'complete_in_progress', 'confirm payment');
  if (!checkout.payment || paidAmount !== checkout.payment.amount) {
    throw new DomainError(
      'invalid_state',
      'The amount paid does not match the amount the payment session was opened for.',
    );
  }
  return { ...checkout, status: 'complete_in_progress', messages: [], updatedAt: now };
}

export function completeWithOrder(checkout: Checkout, orderId: string, now: string): Checkout {
  transition(checkout, 'completed', 'complete');
  return { ...checkout, status: 'completed', orderId, messages: [], updatedAt: now };
}

/** Canceling a canceled checkout returns it unchanged. */
export function cancel(checkout: Checkout, now: string): Checkout {
  if (checkout.status === 'canceled') {
    return checkout;
  }
  transition(checkout, 'canceled', 'cancel');
  const { payment: _payment, ...rest } = checkout;
  return { ...rest, status: 'canceled', messages: [], updatedAt: now };
}

export function isExpired(checkout: Checkout, now: string): boolean {
  return !isTerminal(checkout.status) && Date.parse(checkout.expiresAt) <= Date.parse(now);
}
