import { describe, expect, it } from 'vitest';
import { DomainError } from '../../src/domain/errors.ts';
import type {
  CreatePaymentSessionInput,
  PaymentProvider,
  PaymentSession,
  PaymentSessionStatus,
} from '../../src/ports/payment.ts';
import { createHarness, HOUR, OWNER, readyCheckout, sessionIdOf } from './harness.ts';

/**
 * A provider the test drives by hand, for the situations a real provider can
 * produce and the simulated one cannot: a session that outlives the checkout,
 * a payment that lands while the session is being closed, and a payment in
 * flight that can no longer be withdrawn.
 */
class ManualPayments implements PaymentProvider {
  readonly id = 'manual';
  status: PaymentSessionStatus = 'open';
  /** False while a payment is in flight: the provider refuses to close the session. */
  closable = true;
  /** Runs once, just before the next attempt to close the session. */
  beforeClose: (() => void) | undefined;
  created = 0;
  #input: CreatePaymentSessionInput | undefined;

  async createSession(input: CreatePaymentSessionInput): Promise<PaymentSession> {
    this.created += 1;
    this.#input = input;
    this.status = 'open';
    return this.#view();
  }

  async getSession(): Promise<PaymentSession | undefined> {
    return this.#input ? this.#view() : undefined;
  }

  async expireSession(): Promise<void> {
    this.beforeClose?.();
    this.beforeClose = undefined;
    if (this.closable && this.status === 'open') {
      this.status = 'expired';
    }
  }

  #view(): PaymentSession {
    if (!this.#input) {
      throw new Error('No session has been created');
    }
    return {
      id: `manual_${this.created}`,
      url: `https://pay.test/manual_${this.created}`,
      status: this.status,
      amount: this.#input.amount,
      currency: this.#input.currency,
      // Outlives the checkout, as a Stripe session can.
      expiresAt: '2099-01-01T00:00:00.000Z',
    };
  }
}

async function handedOff() {
  const payments = new ManualPayments();
  const harness = createHarness({ payments });
  const { cart, checkout } = await readyCheckout(harness);
  const handoff = await harness.checkouts.complete(OWNER, checkout.id);
  expect(handoff.outcome).toBe('handoff');
  return { harness, payments, cart, checkout };
}

describe('the total the buyer was shown', () => {
  it('is still required after a payment link dies and prices change', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const first = await harness.checkouts.complete(OWNER, checkout.id);

    // The buyer cancels on the payment page, and then the price goes up.
    harness.payments.cancel(sessionIdOf(first.checkout.payment?.url));
    harness.catalog.setVariant('mug', { price: 2800 });

    // The next call re-prices while clearing the dead link. It must not open a
    // new link for a total nobody has been shown.
    const second = await harness.checkouts.complete(OWNER, checkout.id);
    expect(second.outcome).toBe('changed');
    expect(second.checkout.payment).toBeUndefined();
    expect(second.checkout.quotedTotal).toBeGreaterThan(checkout.quotedTotal);
    expect(second.checkout.messages.map((message) => message.code)).toEqual(
      expect.arrayContaining(['payment_expired', 'total_changed']),
    );

    // Once the new total has been returned, completing starts payment for it.
    const third = await harness.checkouts.complete(OWNER, checkout.id);
    expect(third.outcome).toBe('handoff');
    expect(third.checkout.payment?.amount).toBe(second.checkout.quotedTotal);
  });

  it('allows a new link straight away when nothing changed', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const first = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.cancel(sessionIdOf(first.checkout.payment?.url));

    const second = await harness.checkouts.complete(OWNER, checkout.id);
    expect(second.outcome).toBe('handoff');
    expect(second.checkout.payment?.amount).toBe(checkout.quotedTotal);
    expect(second.checkout.payment?.url).not.toBe(first.checkout.payment?.url);
  });
});

describe('a payment that can no longer be withdrawn', () => {
  it('stops the checkout from being canceled or changed, and still becomes an order', async () => {
    const { harness, payments, checkout } = await handedOff();
    payments.closable = false;

    for (const attempt of [
      () => harness.checkouts.cancel(OWNER, checkout.id),
      () => harness.checkouts.update(OWNER, checkout.id, { fulfillmentOptionId: 'express' }),
      () => harness.checkouts.create(OWNER, checkout.cartId),
    ]) {
      const refusal = await attempt().catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(DomainError);
      expect((refusal as DomainError).message).toMatch(/being processed/);
    }
    expect((await harness.deps.checkouts.get(OWNER, checkout.id))?.payment).toBeDefined();

    payments.status = 'paid';
    const done = await harness.checkouts.get(OWNER, checkout.id);
    expect(done.status).toBe('completed');
    expect((await harness.checkouts.getOrder(OWNER, done.orderId ?? '')).total).toBe(
      checkout.quotedTotal,
    );
  });

  it('is settled, not lost, when it lands while the checkout is being canceled', async () => {
    const { harness, payments, checkout } = await handedOff();
    payments.beforeClose = () => {
      payments.status = 'paid';
    };

    await expect(harness.checkouts.cancel(OWNER, checkout.id)).rejects.toThrow(/already paid/);
    const done = await harness.checkouts.get(OWNER, checkout.id);
    expect(done.status).toBe('completed');
    expect(done.orderId).toBeDefined();
  });
});

describe('a checkout whose time is up', () => {
  it('is canceled once its payment session is confirmed closed', async () => {
    const { harness, payments, checkout } = await handedOff();
    harness.clock.advance(7 * HOUR);

    const expired = await harness.checkouts.get(OWNER, checkout.id);
    expect(expired.status).toBe('canceled');
    expect(expired.payment).toBeUndefined();
    expect(payments.status).toBe('expired');
  });

  it('becomes an order if the payment lands while it is being closed', async () => {
    const { harness, payments, checkout } = await handedOff();
    harness.clock.advance(7 * HOUR);
    payments.beforeClose = () => {
      payments.status = 'paid';
    };

    const done = await harness.checkouts.get(OWNER, checkout.id);
    expect(done.status).toBe('completed');
    expect(done.orderId).toBeDefined();
  });

  it('waits for a payment in flight instead of dropping it', async () => {
    const { harness, payments, checkout } = await handedOff();
    harness.clock.advance(7 * HOUR);
    payments.closable = false;

    const waiting = await harness.checkouts.get(OWNER, checkout.id);
    expect(waiting.status).toBe('requires_escalation');
    expect(waiting.payment).toBeDefined();

    payments.status = 'paid';
    const done = await harness.checkouts.get(OWNER, checkout.id);
    expect(done.status).toBe('completed');
  });
});

describe('placing an order', () => {
  it('takes what was bought out of the cart and leaves what was added later', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);

    // While the payment link is open, the buyer adds a tent and a third mug.
    await harness.carts.updateItems(OWNER, cart.id, [
      { variantId: 'tent-2p', quantity: 1 },
      { variantId: 'mug', quantity: 3 },
    ]);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));

    const done = await harness.checkouts.get(OWNER, checkout.id);
    const order = await harness.checkouts.getOrder(OWNER, done.orderId ?? '');
    expect(order.lines.map((line) => [line.variantId, line.quantity])).toEqual([['mug', 2]]);

    const left = await harness.carts.get(OWNER, cart.id);
    expect(left.cart.lines.map((line) => [line.variantId, line.quantity])).toEqual([
      ['mug', 1],
      ['tent-2p', 1],
    ]);
  });
});
