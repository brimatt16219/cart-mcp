import type { Minor } from '../domain/money.ts';
import type { Total } from '../domain/totals.ts';

export type PaymentSessionStatus = 'open' | 'paid' | 'expired' | 'canceled';

export interface PaymentSession {
  readonly id: string;
  /** The hosted page the buyer pays on. Contains no personal data. */
  readonly url: string;
  readonly status: PaymentSessionStatus;
  /** The amount the session was opened for, and when paid, the amount paid. */
  readonly amount: Minor;
  readonly currency: string;
  readonly expiresAt: string;
}

export interface CreatePaymentSessionInput {
  readonly checkoutId: string;
  readonly amount: Minor;
  readonly currency: string;
  /** Shown to the buyer on the hosted page. */
  readonly lines: readonly {
    readonly title: string;
    readonly unitPrice: Minor;
    readonly quantity: number;
  }[];
  readonly totals: readonly Total[];
  /** The hosted page collects the full address; it must be in this country. */
  readonly destinationCountry: string;
  readonly expiresAt: string;
  /** Repeating a call with the same key must return the same session. */
  readonly idempotencyKey: string;
}

/**
 * A provider that collects payment on a page it hosts. The server never sees
 * payment credentials: it opens a session for an exact amount, sends the buyer
 * to the session's URL, and later reads whether the session was paid.
 */
export interface PaymentProvider {
  /** For example "mock" or "stripe". */
  readonly id: string;
  createSession(input: CreatePaymentSessionInput): Promise<PaymentSession>;
  getSession(sessionId: string): Promise<PaymentSession | undefined>;
  /** Makes an open session unpayable. A no-op for sessions that are not open. */
  expireSession(sessionId: string): Promise<void>;
}
