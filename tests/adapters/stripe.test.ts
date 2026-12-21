import { describe, expect, it } from 'vitest';
import {
  createStripeClient,
  type StripeClient,
  StripePaymentProvider,
  type StripeSession,
} from '../../src/adapters/payment/stripe.ts';
import { DomainError } from '../../src/domain/errors.ts';
import type { CreatePaymentSessionInput } from '../../src/ports/payment.ts';
import { CALIFORNIA, createHarness, FakeClock, MINUTE, OWNER, START } from '../app/harness.ts';

type CreateParams = Parameters<StripeClient['checkout']['sessions']['create']>[0];
type CouponParams = Parameters<StripeClient['coupons']['create']>[0];

interface StoredSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid';
  amount_total: number;
  currency: string;
  expires_at: number;
}

class StripeFailure extends Error {
  readonly type = 'StripeInvalidRequestError';
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Behaves like the parts of Stripe the adapter relies on: idempotency keys
 * replay the first response, sessions are priced from their line items and
 * coupon, and a session that is not open cannot be expired.
 */
class FakeStripe implements StripeClient {
  readonly sessionCalls: { params: CreateParams; idempotencyKey: string }[] = [];
  readonly couponCalls: { params: CouponParams; idempotencyKey: string }[] = [];
  readonly #sessions = new Map<string, StoredSession>();
  readonly #replies = new Map<string, StoredSession>();
  readonly #coupons = new Map<string, number>();
  /** When set, the next session is priced this much higher than asked. */
  overcharge = 0;

  readonly checkout = {
    sessions: {
      create: async (
        params: CreateParams,
        options: { idempotencyKey: string },
      ): Promise<StripeSession> => {
        this.sessionCalls.push({ params, idempotencyKey: options.idempotencyKey });
        const recorded = this.#replies.get(options.idempotencyKey);
        if (recorded) {
          return { ...recorded, lastResponse: { headers: { 'idempotent-replayed': 'true' } } };
        }
        const items = params.line_items ?? [];
        const gross = items.reduce(
          (sum, item) => sum + (item.price_data?.unit_amount ?? 0) * (item.quantity ?? 1),
          0,
        );
        const off = (params.discounts ?? []).reduce(
          (sum, discount) => sum + (this.#coupons.get(discount.coupon ?? '') ?? 0),
          0,
        );
        const id = `cs_test_${this.#sessions.size + 1}`;
        const session: StoredSession = {
          id,
          url: `https://checkout.stripe.test/${id}`,
          status: 'open',
          payment_status: 'unpaid',
          amount_total: gross - off + this.overcharge,
          currency: items[0]?.price_data?.currency ?? 'usd',
          expires_at: params.expires_at ?? 0,
        };
        this.#sessions.set(id, session);
        this.#replies.set(options.idempotencyKey, { ...session });
        return { ...session, lastResponse: { headers: {} } };
      },
      retrieve: async (id: string): Promise<StripeSession> => ({ ...this.#find(id) }),
      expire: async (id: string): Promise<StripeSession> => {
        const session = this.#find(id);
        if (session.status !== 'open') {
          throw new StripeFailure(
            'checkout_session_not_open',
            'Only open sessions can be expired.',
          );
        }
        session.status = 'expired';
        session.url = null;
        return { ...session };
      },
    },
  };

  readonly coupons = {
    create: async (params: CouponParams, options: { idempotencyKey: string }) => {
      this.couponCalls.push({ params, idempotencyKey: options.idempotencyKey });
      const id = `coupon_${options.idempotencyKey}`;
      this.#coupons.set(id, params.amount_off ?? 0);
      return { id };
    },
  };

  /** The buyer finishes on Stripe's page. */
  pay(id: string, paymentStatus: 'paid' | 'unpaid' = 'paid'): void {
    const session = this.#find(id);
    session.status = 'complete';
    session.payment_status = paymentStatus;
    session.url = null;
  }

  /** Money for an earlier bank payment arrives. */
  settle(id: string): void {
    this.#find(id).payment_status = 'paid';
  }

  #find(id: string): StoredSession {
    const session = this.#sessions.get(id);
    if (!session) {
      throw new StripeFailure('resource_missing', `No such checkout.session: ${id}`);
    }
    return session;
  }
}

function setup() {
  const stripe = new FakeStripe();
  const clock = new FakeClock();
  const provider = new StripePaymentProvider({
    client: stripe,
    clock,
    baseUrl: () => 'https://shop.test',
  });
  return { stripe, clock, provider };
}

const INPUT: CreatePaymentSessionInput = {
  checkoutId: 'chk_1',
  amount: 4015,
  currency: 'USD',
  lines: [{ title: 'Trail Mug', unitPrice: 1800, quantity: 2 }],
  totals: [
    { type: 'subtotal', amount: 3600 },
    { type: 'discount', amount: -360, displayText: 'WELCOME10' },
    { type: 'fulfillment', amount: 500, displayText: 'Standard shipping' },
    { type: 'tax', amount: 275 },
    { type: 'total', amount: 4015 },
  ],
  destinationCountry: 'US',
  expiresAt: new Date(Date.parse(START) + 30 * MINUTE).toISOString(),
  idempotencyKey: 'chk_1:1:4015',
};

describe('StripePaymentProvider', () => {
  it('opens a hosted session that adds up to exactly the checkout total', async () => {
    const { stripe, provider } = setup();
    const session = await provider.createSession(INPUT);

    expect(session).toMatchObject({
      id: 'cs_test_1',
      url: 'https://checkout.stripe.test/cs_test_1',
      status: 'open',
      amount: 4015,
      currency: 'USD',
    });

    const { params, idempotencyKey } = stripe.sessionCalls[0] ?? {};
    expect(idempotencyKey).toMatch(/^chk_1:1:4015:[0-9a-f]{24}$/);
    expect(params?.mode).toBe('payment');
    expect(
      params?.line_items?.map((item) => [
        item.price_data?.product_data?.name,
        item.price_data?.unit_amount,
        item.quantity,
        item.price_data?.currency,
      ]),
    ).toEqual([
      ['Trail Mug', 1800, 2, 'usd'],
      ['Shipping: Standard shipping', 500, 1, 'usd'],
      ['Tax', 275, 1, 'usd'],
    ]);
    expect(params?.shipping_address_collection).toEqual({ allowed_countries: ['US'] });
    expect(params?.client_reference_id).toBe('chk_1');
    expect(params?.success_url).toBe('https://shop.test/checkout/paid');
    expect(params?.cancel_url).toBe('https://shop.test/checkout/not-paid');

    // All discounts together become one single-use amount-off coupon.
    expect(stripe.couponCalls).toHaveLength(1);
    expect(stripe.couponCalls[0]?.params).toMatchObject({
      amount_off: 360,
      currency: 'usd',
      duration: 'once',
      max_redemptions: 1,
      name: 'WELCOME10',
    });
    expect(params?.discounts).toHaveLength(1);
  });

  it('creates no coupon when nothing is discounted', async () => {
    const { stripe, provider } = setup();
    await provider.createSession({
      ...INPUT,
      amount: 4406,
      totals: [
        { type: 'subtotal', amount: 3600 },
        { type: 'fulfillment', amount: 500, displayText: 'Standard shipping' },
        { type: 'tax', amount: 306 },
        { type: 'total', amount: 4406 },
      ],
    });
    expect(stripe.couponCalls).toEqual([]);
    expect(stripe.sessionCalls[0]?.params.discounts).toBeUndefined();
  });

  it('asks for an expiry Stripe accepts, on a half-hour boundary', async () => {
    const { stripe, clock, provider } = setup();
    clock.advance(7 * MINUTE);
    await provider.createSession(INPUT);

    const expiresAt = (stripe.sessionCalls[0]?.params.expires_at ?? 0) * 1000;
    const ahead = expiresAt - Date.parse(clock.now());
    expect(ahead).toBeGreaterThanOrEqual(31 * MINUTE);
    expect(ahead).toBeLessThanOrEqual(61 * MINUTE);
    expect(expiresAt % (30 * MINUTE)).toBe(0);
  });

  it('returns the same session when the same attempt is retried', async () => {
    const { stripe, clock, provider } = setup();
    const first = await provider.createSession(INPUT);
    clock.advance(MINUTE);
    const again = await provider.createSession(INPUT);

    expect(again.id).toBe(first.id);
    expect(stripe.sessionCalls[1]?.idempotencyKey).toBe(stripe.sessionCalls[0]?.idempotencyKey);
  });

  it('reads the current state of a replayed session, not the recording', async () => {
    const { provider } = setup();
    const first = await provider.createSession(INPUT);
    await provider.expireSession(first.id);

    const replayed = await provider.createSession(INPUT);
    expect(replayed.id).toBe(first.id);
    expect(replayed.status).toBe('expired');
  });

  it('uses a different key when the parameters differ, so Stripe does not refuse it', async () => {
    const { stripe, provider } = setup();
    await provider.createSession(INPUT);
    await provider.createSession({ ...INPUT, destinationCountry: 'CA' });

    expect(stripe.sessionCalls[1]?.idempotencyKey).not.toBe(stripe.sessionCalls[0]?.idempotencyKey);
  });

  it('refuses a breakdown that does not add up, before calling Stripe', async () => {
    const { stripe, provider } = setup();
    await expect(provider.createSession({ ...INPUT, amount: 4000 })).rejects.toThrow(/adds up to/);
    expect(stripe.sessionCalls).toEqual([]);
  });

  it('closes the session and fails if Stripe prices it differently', async () => {
    const { stripe, provider } = setup();
    stripe.overcharge = 1;
    await expect(provider.createSession(INPUT)).rejects.toThrow(/expected 4015/);
    expect((await provider.getSession('cs_test_1'))?.status).toBe('expired');
  });

  it('refuses a checkout with nothing to pay', async () => {
    const { provider } = setup();
    await expect(
      provider.createSession({
        ...INPUT,
        amount: 0,
        totals: [
          { type: 'subtotal', amount: 3600 },
          { type: 'discount', amount: -3600, displayText: 'FREE' },
          { type: 'total', amount: 0 },
        ],
      }),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it('reports paid, pending, expired and unknown sessions', async () => {
    const { stripe, provider } = setup();
    const session = await provider.createSession(INPUT);

    // A bank payment completes the page before the money arrives.
    stripe.pay(session.id, 'unpaid');
    expect((await provider.getSession(session.id))?.status).toBe('open');
    stripe.settle(session.id);
    expect(await provider.getSession(session.id)).toMatchObject({ status: 'paid', amount: 4015 });

    // Expiring a paid session is refused by Stripe and changes nothing.
    await provider.expireSession(session.id);
    expect((await provider.getSession(session.id))?.status).toBe('paid');

    expect(await provider.getSession('cs_test_missing')).toBeUndefined();
    await expect(provider.expireSession('cs_test_missing')).resolves.toBeUndefined();
  });

  it('turns a refusal from Stripe into an error the agent can read', async () => {
    const { stripe, provider } = setup();
    stripe.checkout.sessions.create = async () => {
      throw new StripeFailure('amount_too_small', 'The Checkout Session total is too small.');
    };
    await expect(provider.createSession(INPUT)).rejects.toThrow(
      /could not open a payment page.*too small.*Nothing was charged/,
    );
  });

  it('takes a checkout from ready to a paid order through the services', async () => {
    const stripe = new FakeStripe();
    const clock = new FakeClock();
    const harness = createHarness({
      clock,
      payments: new StripePaymentProvider({
        client: stripe,
        clock,
        baseUrl: () => 'https://shop.test',
      }),
    });
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 2 },
    ]);
    const created = await harness.checkouts.create(OWNER, cart.id, {
      destination: CALIFORNIA,
      discountCodes: ['WELCOME10', 'FREESHIP'],
    });
    const ready = await harness.checkouts.update(OWNER, created.id, {
      fulfillmentOptionId: 'express',
    });
    expect(ready.status).toBe('ready_for_complete');

    const handoff = await harness.checkouts.complete(OWNER, ready.id);
    expect(handoff.outcome).toBe('handoff');
    expect(handoff.checkout.payment?.url).toBe('https://checkout.stripe.test/cs_test_1');
    expect(handoff.checkout.payment?.amount).toBe(ready.quotedTotal);

    // Changing the checkout closes the Stripe session and the next attempt opens a new one.
    const changed = await harness.checkouts.update(OWNER, ready.id, {
      fulfillmentOptionId: 'standard',
    });
    expect((await harness.deps.payments.getSession('cs_test_1'))?.status).toBe('expired');
    const second = await harness.checkouts.complete(OWNER, changed.id);
    expect(second.checkout.payment?.sessionId).toBe('cs_test_2');

    stripe.pay('cs_test_2');
    const done = await harness.checkouts.get(OWNER, ready.id);
    expect(done.status).toBe('completed');
    const order = await harness.checkouts.getOrder(OWNER, done.orderId ?? '');
    expect(order.total).toBe(changed.quotedTotal);
    expect(order.paymentSessionId).toBe('cs_test_2');
  });
});

describe('createStripeClient', () => {
  it('accepts only test-mode keys', () => {
    expect(() => createStripeClient('sk_live_abc123', '0.0.0')).toThrow(/test-mode key/);
    expect(() => createStripeClient('', '0.0.0')).toThrow(/test-mode key/);
    expect(createStripeClient('sk_test_abc123', '0.0.0').checkout.sessions).toBeDefined();
  });
});
