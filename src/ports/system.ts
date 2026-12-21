export interface Clock {
  /** The current instant as an RFC 3339 string. */
  now(): string;
}

export type IdPrefix = 'cart' | 'chk' | 'ord';

export interface IdGenerator {
  /** An unguessable identifier such as "cart_…", with at least 128 bits of randomness. */
  next(prefix: IdPrefix): string;
  /** A short reference a person can read out, such as "CM-7K2Q9D". */
  orderLabel(): string;
}

export interface AuditEntry {
  readonly at: string;
  /** Who made the call. */
  readonly principal: string;
  /** The operation, for example "checkout.complete". */
  readonly action: string;
  readonly cartId?: string;
  readonly checkoutId?: string;
  readonly orderId?: string;
  /** Resulting checkout status, when the action concerns a checkout. */
  readonly status?: string;
  /** Resulting total in minor units, when there is one. */
  readonly total?: number;
  readonly detail?: string;
}

/**
 * Runs one task at a time for each key. The services use it so that two calls
 * about the same cart cannot interleave their reads and writes.
 */
export interface Locks {
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
}

/** An append-only record of every state-changing call. */
export interface AuditLog {
  record(entry: AuditEntry): Promise<void>;
}
