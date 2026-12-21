import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { DomainError } from '../../domain/errors.ts';
import type { TotalType } from '../../domain/totals.ts';
import type {
  CreatePaymentSessionInput,
  PaymentProvider,
  PaymentSession,
  PaymentSessionStatus,
} from '../../ports/payment.ts';
import type { Clock } from '../../ports/system.ts';
import { STRIPE_TEST_KEY } from './keys.ts';

type SessionParams = Stripe.Checkout.SessionCreateParams;
type LineItem = NonNullable<SessionParams['line_items']>[number];
type AllowedCountry = NonNullable<
  SessionParams['shipping_address_collection']
>['allowed_countries'][number];

/** The fields of a Stripe Checkout Session this adapter reads. */
export interface StripeSession {
  readonly id: string;
  readonly url: string | null;
  readonly status: string | null;
  readonly payment_status: string;
  readonly amount_total: number | null;
  readonly currency: string | null;
  readonly expires_at: number;
  readonly lastResponse?: { readonly headers: Readonly<Record<string, string>> };
}

/**
 * The part of the Stripe SDK this adapter calls. A `Stripe` instance satisfies
 * it; tests pass a fake so that no network or account is needed.
 */
export interface StripeClient {
  readonly checkout: {
    readonly sessions: {
      create(params: SessionParams, options: { idempotencyKey: string }): Promise<StripeSession>;
      retrieve(id: string): Promise<StripeSession>;
      expire(id: string): Promise<StripeSession>;
    };
  };
  readonly coupons: {
    create(
      params: Stripe.CouponCreateParams,
      options: { idempotencyKey: string },
    ): Promise<{ readonly id: string }>;
  };
}

export interface StripePaymentOptions {
  readonly client: StripeClient;
  readonly clock: Clock;
  /** Origin of this server, where the buyer lands after the Stripe page. */
  readonly baseUrl: () => string;
}

const MINUTE_MS = 60_000;
/** Stripe accepts expiry times from 30 minutes to 24 hours ahead. */
const EXPIRY_STEP_MS = 30 * MINUTE_MS;

const CHARGE_LABELS: Readonly<Partial<Record<TotalType, string>>> = {
  fulfillment: 'Shipping',
  tax: 'Tax',
  fee: 'Fees',
};

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}

function isMissing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'resource_missing';
}

function isRefusal(error: unknown): error is { message: string } {
  const type = (error as { type?: unknown } | null)?.type;
  return type === 'StripeInvalidRequestError';
}

/**
 * Stripe Checkout in hosted mode. The buyer enters the card and the delivery
 * address on Stripe's page; this server only opens a session for an exact
 * amount and later reads whether it was paid. No webhook is involved: the
 * status is read when the agent comes back.
 */
export class StripePaymentProvider implements PaymentProvider {
  readonly id = 'stripe';
  readonly #client: StripeClient;
  readonly #clock: Clock;
  readonly #baseUrl: () => string;

  constructor(options: StripePaymentOptions) {
    this.#client = options.client;
    this.#clock = options.clock;
    this.#baseUrl = options.baseUrl;
  }

  async createSession(input: CreatePaymentSessionInput): Promise<PaymentSession> {
    if (input.amount <= 0) {
      throw new DomainError(
        'invalid_state',
        'This checkout has nothing to pay, and orders without a payment are not supported yet.',
      );
    }
    const { lineItems, discount } = this.#itemize(input);

    try {
      const coupon =
        discount.amount > 0
          ? await this.#client.coupons.create(
              {
                amount_off: discount.amount,
                currency: input.currency.toLowerCase(),
                duration: 'once',
                max_redemptions: 1,
                name: discount.label.slice(0, 40),
              },
              { idempotencyKey: `${input.idempotencyKey}:coupon:${digest(discount)}` },
            )
          : undefined;

      const params: SessionParams = {
        mode: 'payment',
        line_items: lineItems,
        ...(coupon ? { discounts: [{ coupon: coupon.id }] } : {}),
        shipping_address_collection: {
          allowed_countries: [input.destinationCountry as AllowedCountry],
        },
        client_reference_id: input.checkoutId,
        metadata: { checkout_id: input.checkoutId },
        success_url: `${this.#baseUrl()}/checkout/paid`,
        cancel_url: `${this.#baseUrl()}/checkout/not-paid`,
        expires_at: this.#expiry(),
      };

      // The key covers the parameters as well as the attempt. A retry of the same
      // attempt with the same parameters gets the same session back; if anything
      // differs, Stripe would refuse the reused key, so it gets a key of its own.
      const created = await this.#client.checkout.sessions.create(params, {
        idempotencyKey: `${input.idempotencyKey}:${digest(params)}`,
      });
      // A replayed response is a recording of the session as it was when created.
      const session =
        created.lastResponse?.headers['idempotent-replayed'] === 'true'
          ? await this.#client.checkout.sessions.retrieve(created.id)
          : created;

      if (session.amount_total !== input.amount) {
        await this.expireSession(session.id);
        throw new Error(
          `Stripe priced the session at ${session.amount_total}, expected ${input.amount}`,
        );
      }
      return this.#view(session);
    } catch (error) {
      if (isRefusal(error)) {
        throw new DomainError(
          'invalid_state',
          `The payment provider could not open a payment page for this checkout: ${error.message} Nothing was charged.`,
        );
      }
      throw error;
    }
  }

  async getSession(sessionId: string): Promise<PaymentSession | undefined> {
    try {
      return this.#view(await this.#client.checkout.sessions.retrieve(sessionId));
    } catch (error) {
      if (isMissing(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async expireSession(sessionId: string): Promise<void> {
    try {
      await this.#client.checkout.sessions.expire(sessionId);
    } catch (error) {
      // Stripe refuses to expire a session that is already paid or expired, which
      // is the outcome wanted here. The caller reads the status afterwards.
      if (!isMissing(error) && !isRefusal(error)) {
        throw error;
      }
    }
  }

  /**
   * Turns the checkout into Stripe line items that add up to exactly the
   * checkout's total: one per product line, one per positive charge such as
   * shipping and tax, and a single amount-off for all discounts together.
   */
  #itemize(input: CreatePaymentSessionInput): {
    lineItems: LineItem[];
    discount: { amount: number; label: string };
  } {
    const currency = input.currency.toLowerCase();
    const item = (name: string, amount: number, quantity = 1): LineItem => ({
      quantity,
      price_data: { currency, unit_amount: amount, product_data: { name: name.slice(0, 250) } },
    });

    const lineItems = input.lines.map((line) => item(line.title, line.unitPrice, line.quantity));
    let charged = input.lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
    let discounted = 0;
    const codes: string[] = [];

    for (const total of input.totals) {
      if (total.type === 'subtotal' || total.type === 'total' || total.amount === 0) {
        continue;
      }
      if (total.amount < 0) {
        discounted -= total.amount;
        if (total.displayText) {
          codes.push(total.displayText);
        }
        continue;
      }
      const label = CHARGE_LABELS[total.type] ?? 'Charge';
      lineItems.push(
        item(total.displayText ? `${label}: ${total.displayText}` : label, total.amount),
      );
      charged += total.amount;
    }

    if (charged - discounted !== input.amount) {
      throw new Error(
        `The checkout breakdown adds up to ${charged - discounted}, not its total of ${input.amount}`,
      );
    }
    return {
      lineItems,
      discount: { amount: discounted, label: codes.join(', ') || 'Discount' },
    };
  }

  /**
   * An expiry at least 31 minutes ahead, on a half-hour boundary so that a
   * retry a moment later sends the same value and reuses the session.
   */
  #expiry(): number {
    const earliest = Date.parse(this.#clock.now()) + EXPIRY_STEP_MS + MINUTE_MS;
    return (Math.ceil(earliest / EXPIRY_STEP_MS) * EXPIRY_STEP_MS) / 1000;
  }

  #view(session: StripeSession): PaymentSession {
    return {
      id: session.id,
      url: session.url ?? '',
      status: statusOf(session),
      amount: session.amount_total ?? 0,
      currency: (session.currency ?? '').toUpperCase(),
      expiresAt: new Date(session.expires_at * 1000).toISOString(),
    };
  }
}

function statusOf(session: StripeSession): PaymentSessionStatus {
  if (session.status === 'expired') {
    return 'expired';
  }
  if (session.status === 'complete') {
    // A completed session with payment still in flight (a bank debit, for
    // example) is not paid yet; it stays open until the money arrives.
    return session.payment_status === 'unpaid' ? 'open' : 'paid';
  }
  return 'open';
}

export function createStripeClient(secretKey: string, appVersion: string): StripeClient {
  if (!STRIPE_TEST_KEY.test(secretKey)) {
    throw new Error('STRIPE_SECRET_KEY must be a Stripe test-mode key (sk_test_… or rk_test_…)');
  }
  return new Stripe(secretKey, {
    maxNetworkRetries: 2,
    appInfo: { name: 'cart-mcp', version: appVersion },
  });
}
