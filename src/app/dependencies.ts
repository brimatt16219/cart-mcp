import type { VariantLookup } from '../domain/catalog.ts';
import type { Limits } from '../domain/limits.ts';
import type { CatalogPort } from '../ports/catalog.ts';
import type { PaymentProvider } from '../ports/payment.ts';
import type { DiscountCatalog, FulfillmentRates, TaxCalculator } from '../ports/pricing.ts';
import type { CartRepository, CheckoutRepository, OrderRepository } from '../ports/repositories.ts';
import type { AuditEntry, AuditLog, Clock, IdGenerator, Locks } from '../ports/system.ts';

/** Everything the application services need from outside the process. */
export interface Dependencies {
  readonly catalog: CatalogPort;
  readonly carts: CartRepository;
  readonly checkouts: CheckoutRepository;
  readonly orders: OrderRepository;
  readonly payments: PaymentProvider;
  readonly tax: TaxCalculator;
  readonly fulfillment: FulfillmentRates;
  readonly discounts: DiscountCatalog;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly audit: AuditLog;
  readonly locks: Locks;
  readonly settings: Settings;
}

export interface Settings {
  readonly limits: Limits;
  /** Currency of a new cart when none of its first items resolves. */
  readonly defaultCurrency: string;
  /** How long a checkout stays open. UCP's default is six hours. */
  readonly checkoutTtlMs: number;
  /** How long a payment link stays payable. */
  readonly paymentTtlMs: number;
}

/** The lock that every change to a cart, or to a checkout of that cart, is made under. */
export function cartLock(owner: string, cartId: string): string {
  return `${owner}\u0000${cartId}`;
}

/** Fetches the current state of the given variants and returns a synchronous lookup over it. */
export async function lookupFor(
  catalog: CatalogPort,
  variantIds: readonly string[],
): Promise<VariantLookup> {
  const variants = await catalog.getVariants([...new Set(variantIds)]);
  return (variantId) => variants.get(variantId);
}

export function recordAudit(
  deps: Dependencies,
  principal: string,
  action: string,
  detail: Omit<AuditEntry, 'at' | 'principal' | 'action'> = {},
): Promise<void> {
  return deps.audit.record({ at: deps.clock.now(), principal, action, ...detail });
}
