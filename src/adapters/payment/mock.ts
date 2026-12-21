import { randomBytes } from 'node:crypto';
import type {
  CreatePaymentSessionInput,
  PaymentProvider,
  PaymentSession,
  PaymentSessionStatus,
} from '../../ports/payment.ts';
import type { Clock } from '../../ports/system.ts';

interface StoredSession {
  readonly id: string;
  status: PaymentSessionStatus;
  readonly input: CreatePaymentSessionInput;
}

/** What the simulated payment page shows. */
export interface MockSessionDetails extends PaymentSession {
  readonly lines: CreatePaymentSessionInput['lines'];
  readonly totals: CreatePaymentSessionInput['totals'];
  readonly destinationCountry: string;
}

export interface MockPaymentOptions {
  readonly clock: Clock;
  /** Origin the payment page is served from, read when a session is created. */
  readonly baseUrl: () => string;
}

/**
 * A stand-in for a hosted payment provider. No money moves. Sessions live in
 * memory, and the page served for a session calls `pay` or `cancel` when the
 * buyer presses a button.
 *
 * It behaves like a real provider where it matters to the checkout flow: a
 * session is for an exact amount, is idempotent on its key, cannot be paid
 * once it has expired or been closed, and cannot be paid twice.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly id = 'mock';
  readonly #sessions = new Map<string, StoredSession>();
  readonly #byKey = new Map<string, string>();
  readonly #clock: Clock;
  readonly #baseUrl: () => string;

  constructor(options: MockPaymentOptions) {
    this.#clock = options.clock;
    this.#baseUrl = options.baseUrl;
  }

  async createSession(input: CreatePaymentSessionInput): Promise<PaymentSession> {
    const existingId = this.#byKey.get(input.idempotencyKey);
    const existing = existingId ? this.#current(existingId) : undefined;
    if (existing) {
      return this.#view(existing);
    }
    const session: StoredSession = {
      id: `pay_${randomBytes(16).toString('base64url')}`,
      status: 'open',
      input: structuredClone(input),
    };
    this.#sessions.set(session.id, session);
    this.#byKey.set(input.idempotencyKey, session.id);
    return this.#view(session);
  }

  async getSession(sessionId: string): Promise<PaymentSession | undefined> {
    const session = this.#current(sessionId);
    return session ? this.#view(session) : undefined;
  }

  async expireSession(sessionId: string): Promise<void> {
    const session = this.#current(sessionId);
    if (session?.status === 'open') {
      session.status = 'expired';
    }
  }

  /** Everything the payment page needs to show for a session. */
  describe(sessionId: string): MockSessionDetails | undefined {
    const session = this.#current(sessionId);
    if (!session) {
      return undefined;
    }
    return {
      ...this.#view(session),
      lines: session.input.lines,
      totals: session.input.totals,
      destinationCountry: session.input.destinationCountry,
    };
  }

  /** The buyer pressed Pay. Returns false when the session can no longer be paid. */
  pay(sessionId: string): boolean {
    const session = this.#current(sessionId);
    if (session?.status !== 'open') {
      return false;
    }
    session.status = 'paid';
    return true;
  }

  /** The buyer pressed Cancel. */
  cancel(sessionId: string): void {
    const session = this.#current(sessionId);
    if (session?.status === 'open') {
      session.status = 'canceled';
    }
  }

  /** Loads a session, expiring it first if its time is up. */
  #current(sessionId: string): StoredSession | undefined {
    const session = this.#sessions.get(sessionId);
    if (
      session?.status === 'open' &&
      Date.parse(session.input.expiresAt) <= Date.parse(this.#clock.now())
    ) {
      session.status = 'expired';
    }
    return session;
  }

  #view(session: StoredSession): PaymentSession {
    return {
      id: session.id,
      url: `${this.#baseUrl()}/pay/${session.id}`,
      status: session.status,
      amount: session.input.amount,
      currency: session.input.currency,
      expiresAt: session.input.expiresAt,
    };
  }
}
