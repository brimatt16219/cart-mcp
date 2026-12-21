import { describe, expect, it } from 'vitest';
import {
  type Checkout,
  type CheckoutLine,
  type CheckoutStatus,
  cancel,
  canTransition,
  completeWithOrder,
  confirmPayment,
  type EvaluationInput,
  evaluate,
  isExpired,
  isTerminal,
  type PaymentRef,
  resolveLines,
  revise,
  startPayment,
  voidPayment,
} from '../../src/domain/checkout.ts';
import { DomainError } from '../../src/domain/errors.ts';
import { DEFAULT_LIMITS } from '../../src/domain/limits.ts';
import { orderFromCheckout } from '../../src/domain/order.ts';
import type { FulfillmentOption } from '../../src/domain/pricing.ts';
import { catalog, LATER, NOW, variant } from './fixtures.ts';

const standard: FulfillmentOption = { id: 'standard', title: 'Standard shipping', amount: 500 };
const express: FulfillmentOption = { id: 'express', title: 'Express shipping', amount: 1500 };
const lines: CheckoutLine[] = [
  { id: 'li_1', variantId: 'mug', title: 'Trail Mug', unitPrice: 1800, quantity: 2 },
];
const destination = { country: 'US', region: 'CA', postalCode: '94107' };

const readyInput: EvaluationInput = {
  lines,
  destination,
  fulfillmentOptions: [standard, express],
  selectedFulfillmentOptionId: 'standard',
  discounts: [],
  taxRateBps: 850,
};

function checkout(overrides: Partial<Checkout> = {}): Checkout {
  const evaluation = evaluate(readyInput);
  return {
    id: 'chk_1',
    owner: 'local',
    cartId: 'cart_1',
    currency: 'USD',
    status: evaluation.status,
    lines,
    destination,
    fulfillmentOptions: [standard, express],
    selectedFulfillmentOptionId: 'standard',
    discountCodes: [],
    failedDiscountAttempts: 0,
    totals: evaluation.totals,
    quotedTotal: evaluation.total,
    messages: [],
    paymentAttempts: 0,
    expiresAt: '2026-12-20T18:00:00.000Z',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function paymentFor(target: Checkout): PaymentRef {
  return {
    sessionId: 'pay_1',
    url: 'https://pay.example/pay_1',
    amount: target.quotedTotal,
    expiresAt: '2026-12-20T13:00:00.000Z',
    attempt: target.paymentAttempts + 1,
  };
}

describe('resolveLines', () => {
  const mug = variant({ id: 'mug', title: 'Trail Mug', price: 1800, available: 5 });

  it('snapshots titles and current prices', () => {
    const { lookup } = catalog(mug);
    const result = resolveLines(
      [{ variantId: 'mug', quantity: 2, unitPrice: 1800 }],
      lookup,
      DEFAULT_LIMITS,
      'USD',
    );
    expect(result.messages).toEqual([]);
    expect(result.lines).toEqual(lines);
  });

  it('leaves out unavailable lines and renumbers the rest', () => {
    const { lookup } = catalog(mug, variant({ id: 'gone', available: 0 }));
    const result = resolveLines(
      [
        { variantId: 'gone', quantity: 1, unitPrice: 1000 },
        { variantId: 'missing', quantity: 1, unitPrice: 1000 },
        { variantId: 'mug', quantity: 1, unitPrice: 1800 },
      ],
      lookup,
      DEFAULT_LIMITS,
      'USD',
    );
    expect(result.lines.map((line) => [line.id, line.variantId])).toEqual([['li_1', 'mug']]);
    expect(result.messages.map((message) => message.code)).toEqual([
      'out_of_stock',
      'out_of_stock',
    ]);
  });

  it('reduces quantities to stock and reports price changes', () => {
    const { lookup } = catalog(mug);
    const result = resolveLines(
      [{ variantId: 'mug', quantity: 9, unitPrice: 1500 }],
      lookup,
      DEFAULT_LIMITS,
      'USD',
    );
    expect(result.lines[0]).toMatchObject({ quantity: 5, unitPrice: 1800 });
    expect(result.messages).toMatchObject([
      { code: 'quantity_adjusted', path: '$.line_items[0]' },
      { code: 'price_changed', path: '$.line_items[0]' },
    ]);
  });
});

describe('evaluate', () => {
  it('is ready when lines, destination and a fulfillment option are set', () => {
    const result = evaluate(readyInput);
    expect(result.status).toBe('ready_for_complete');
    expect(result.messages).toEqual([]);
    expect(result.total).toBe(3600 + 500 + 306);
  });

  it('asks for a destination first', () => {
    const result = evaluate({ lines, fulfillmentOptions: [], discounts: [] });
    expect(result.status).toBe('incomplete');
    expect(result.messages).toMatchObject([
      { type: 'error', code: 'missing_destination', severity: 'requires_buyer_input' },
    ]);
    expect(result.totals.some((entry) => entry.type === 'tax')).toBe(false);
  });

  it('says when nothing ships to the destination', () => {
    const result = evaluate({
      lines,
      destination: { country: 'AQ' },
      fulfillmentOptions: [],
      discounts: [],
      taxRateBps: 0,
    });
    expect(result.messages).toMatchObject([
      { code: 'destination_not_served', severity: 'requires_buyer_input' },
    ]);
  });

  it('asks for a fulfillment option when none, or an unknown one, is selected', () => {
    const { selectedFulfillmentOptionId: _selected, ...unselected } = readyInput;
    for (const input of [unselected, { ...readyInput, selectedFulfillmentOptionId: 'drone' }]) {
      const result = evaluate(input);
      expect(result.status).toBe('incomplete');
      expect(result.messages).toMatchObject([
        { code: 'missing_fulfillment_option', severity: 'recoverable' },
      ]);
      expect(result.totals.some((entry) => entry.type === 'fulfillment')).toBe(false);
    }
  });

  it('is incomplete with no lines', () => {
    const result = evaluate({ ...readyInput, lines: [] });
    expect(result.status).toBe('incomplete');
    expect(result.messages.map((message) => message.code)).toEqual(['empty_cart']);
  });
});

describe('state machine', () => {
  const all: CheckoutStatus[] = [
    'incomplete',
    'ready_for_complete',
    'requires_escalation',
    'complete_in_progress',
    'completed',
    'canceled',
  ];

  it('treats completed and canceled as terminal', () => {
    for (const status of all) {
      const terminal = status === 'completed' || status === 'canceled';
      expect(isTerminal(status)).toBe(terminal);
      if (terminal) {
        expect(all.some((to) => canTransition(status, to))).toBe(false);
      }
    }
  });

  it('only reaches completed through confirmed payment', () => {
    expect(all.filter((from) => canTransition(from, 'completed'))).toEqual([
      'complete_in_progress',
    ]);
    expect(all.filter((from) => canTransition(from, 'complete_in_progress'))).toEqual([
      'requires_escalation',
    ]);
    expect(all.filter((from) => canTransition(from, 'requires_escalation'))).toEqual([
      'ready_for_complete',
    ]);
  });

  it('walks the happy path to an order', () => {
    const ready = checkout();
    const escalated = startPayment(ready, paymentFor(ready), LATER);
    expect(escalated.status).toBe('requires_escalation');
    expect(escalated.payment?.url).toBe('https://pay.example/pay_1');

    const paid = confirmPayment(escalated, ready.quotedTotal, LATER);
    expect(paid.status).toBe('complete_in_progress');

    const order = orderFromCheckout(paid, { id: 'ord_1', label: 'CM-1001', now: LATER });
    expect(order).toMatchObject({
      id: 'ord_1',
      checkoutId: 'chk_1',
      owner: 'local',
      status: 'paid',
      total: ready.quotedTotal,
      fulfillment: standard,
      paymentSessionId: 'pay_1',
    });

    const done = completeWithOrder(paid, order.id, LATER);
    expect(done.status).toBe('completed');
    expect(done.orderId).toBe('ord_1');
  });

  it('refuses to start payment unless the checkout is ready', () => {
    const incomplete = checkout({ status: 'incomplete' });
    expect(() => startPayment(incomplete, paymentFor(incomplete), LATER)).toThrow(DomainError);
  });

  it('refuses a payment session for a different amount', () => {
    const ready = checkout();
    const wrong = { ...paymentFor(ready), amount: ready.quotedTotal - 1 };
    expect(() => startPayment(ready, wrong, LATER)).toThrow(/does not match/);
  });

  it('counts payment attempts and refuses a session from an earlier one', () => {
    const ready = checkout();
    const first = startPayment(ready, paymentFor(ready), LATER);
    expect(first.paymentAttempts).toBe(1);

    const reopened = voidPayment(first, LATER);
    expect(reopened.paymentAttempts).toBe(1);
    expect(() => startPayment(reopened, { ...paymentFor(ready), attempt: 1 }, LATER)).toThrow(
      /earlier attempt/,
    );
    expect(startPayment(reopened, paymentFor(reopened), LATER).paymentAttempts).toBe(2);
  });

  it('refuses to confirm a payment of the wrong amount', () => {
    const ready = checkout();
    const escalated = startPayment(ready, paymentFor(ready), LATER);
    expect(() => confirmPayment(escalated, ready.quotedTotal - 1, LATER)).toThrow(/does not match/);
  });

  it('refuses to build an order before payment is confirmed', () => {
    const ready = checkout();
    const escalated = startPayment(ready, paymentFor(ready), LATER);
    for (const target of [ready, escalated]) {
      expect(() => orderFromCheckout(target, { id: 'ord_1', label: 'CM-1', now: LATER })).toThrow(
        DomainError,
      );
    }
  });

  it('voids a payment session so the checkout can change again', () => {
    const ready = checkout();
    const escalated = startPayment(ready, paymentFor(ready), LATER);
    const voided = voidPayment(escalated, LATER);
    expect(voided.status).toBe('ready_for_complete');
    expect(voided.payment).toBeUndefined();
  });

  it('refuses to revise while a payment session is open or after the end', () => {
    const ready = checkout();
    const escalated = startPayment(ready, paymentFor(ready), LATER);
    const canceled = cancel(ready, LATER);
    const revision = {
      lines,
      fulfillmentOptions: [],
      discountCodes: [],
      failedDiscountAttempts: 0,
    };
    for (const target of [escalated, canceled]) {
      expect(() => revise(target, revision, evaluate(readyInput), [], LATER)).toThrow(DomainError);
    }
  });

  it('revises inputs, replacing optional fields rather than merging them', () => {
    const ready = checkout();
    const evaluation = evaluate({ lines, fulfillmentOptions: [], discounts: [] });
    const revised = revise(
      ready,
      { lines, fulfillmentOptions: [], discountCodes: ['WELCOME10'], failedDiscountAttempts: 1 },
      evaluation,
      [{ type: 'warning', code: 'discount_code_invalid', content: 'No such code.' }],
      LATER,
    );
    expect(revised.status).toBe('incomplete');
    expect(revised.destination).toBeUndefined();
    expect(revised.selectedFulfillmentOptionId).toBeUndefined();
    expect(revised.quotedTotal).toBe(3600);
    expect(revised.discountCodes).toEqual(['WELCOME10']);
    expect(revised.messages.map((message) => message.code)).toEqual([
      'missing_destination',
      'discount_code_invalid',
    ]);
  });

  it('cancels from any open status and drops the payment session', () => {
    const ready = checkout();
    const escalated = startPayment(ready, paymentFor(ready), LATER);
    for (const target of [checkout({ status: 'incomplete' }), ready, escalated]) {
      const canceled = cancel(target, LATER);
      expect(canceled.status).toBe('canceled');
      expect(canceled.payment).toBeUndefined();
    }
  });

  it('treats canceling a canceled checkout as a no-op', () => {
    const canceled = cancel(checkout(), LATER);
    expect(cancel(canceled, '2026-12-21T00:00:00.000Z')).toBe(canceled);
  });

  it('refuses to cancel once payment is confirmed or the order exists', () => {
    const ready = checkout();
    const paid = confirmPayment(
      startPayment(ready, paymentFor(ready), LATER),
      ready.quotedTotal,
      LATER,
    );
    const done = completeWithOrder(paid, 'ord_1', LATER);
    expect(() => cancel(paid, LATER)).toThrow(DomainError);
    expect(() => cancel(done, LATER)).toThrow(DomainError);
  });

  it('expires open checkouts only', () => {
    const after = '2026-12-20T18:00:00.000Z';
    expect(isExpired(checkout(), NOW)).toBe(false);
    expect(isExpired(checkout(), after)).toBe(true);
    expect(isExpired(cancel(checkout(), NOW), after)).toBe(false);
  });
});
