import { StaticCatalog } from './adapters/demo/catalog.ts';
import { DEMO_DISCOUNTS, DEMO_PRODUCTS } from './adapters/demo/data.ts';
import { demoFulfillment, demoTax, StaticDiscounts } from './adapters/demo/pricing.ts';
import {
  MemoryAuditLog,
  MemoryCartRepository,
  MemoryCheckoutRepository,
  MemoryOrderRepository,
} from './adapters/memory/repositories.ts';
import { MockPaymentProvider } from './adapters/payment/mock.ts';
import { createStripeClient, StripePaymentProvider } from './adapters/payment/stripe.ts';
import { openSqliteStore } from './adapters/sqlite/store.ts';
import { createProcessLocks, randomIds, systemClock } from './adapters/system/index.ts';
import { type CartService, createCartService } from './app/cart-service.ts';
import { type CatalogService, createCatalogService } from './app/catalog-service.ts';
import { type CheckoutService, createCheckoutService } from './app/checkout-service.ts';
import type { Dependencies } from './app/dependencies.ts';
import type { PaymentConfig } from './config.ts';
import { DEFAULT_LIMITS } from './domain/limits.ts';
import { SERVER_INFO } from './info.ts';

const HOUR_MS = 60 * 60 * 1000;

export interface Services {
  readonly catalog: CatalogService;
  readonly carts: CartService;
  readonly checkouts: CheckoutService;
}

/**
 * The composition root: one set of adapters and services shared by every
 * request. This is the only module that knows which adapters are in use.
 */
export interface Runtime {
  readonly services: Services;
  /** Present when payments are simulated, so the HTTP layer can serve the payment page. */
  readonly mockPayments?: MockPaymentProvider;
  /** Sets the origin that buyer-facing links are built from, once it is known. */
  setPublicUrl(url: string): void;
  /** Releases what the adapters hold open, such as the database file. */
  close(): void;
}

export interface RuntimeOptions {
  /** Origin that buyer-facing links are built from, for example "http://127.0.0.1:3000". */
  readonly publicUrl?: string;
  /** How buyers pay. Simulated unless Stripe is configured. */
  readonly payment?: PaymentConfig;
  /** SQLite file to keep carts, checkouts and orders in. Kept in memory when unset. */
  readonly databasePath?: string;
  /** Replaces any of the default adapters. Used by tests and by other entry points. */
  readonly overrides?: Partial<Dependencies>;
}

export function createRuntime(options: RuntimeOptions = {}): Runtime {
  let publicUrl = (options.publicUrl ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');

  const clock = options.overrides?.clock ?? systemClock;
  const baseUrl = (): string => publicUrl;
  const useStripe = options.payment?.provider === 'stripe' ? options.payment : undefined;
  const mockPayments =
    options.overrides?.payments || useStripe
      ? undefined
      : new MockPaymentProvider({ clock, baseUrl });
  const payments =
    options.overrides?.payments ??
    mockPayments ??
    (useStripe
      ? new StripePaymentProvider({
          client: createStripeClient(useStripe.secretKey, SERVER_INFO.version),
          clock,
          baseUrl,
        })
      : undefined);
  if (!payments) {
    throw new Error('No payment provider is configured');
  }

  const database = options.databasePath ? openSqliteStore(options.databasePath) : undefined;

  const deps: Dependencies = {
    catalog: new StaticCatalog(DEMO_PRODUCTS),
    carts: database?.carts ?? new MemoryCartRepository(),
    checkouts: database?.checkouts ?? new MemoryCheckoutRepository(),
    orders: database?.orders ?? new MemoryOrderRepository(),
    payments,
    tax: demoTax,
    fulfillment: demoFulfillment,
    discounts: new StaticDiscounts(DEMO_DISCOUNTS),
    clock,
    ids: randomIds,
    audit: database?.audit ?? new MemoryAuditLog(),
    locks: createProcessLocks(),
    settings: {
      limits: DEFAULT_LIMITS,
      defaultCurrency: 'USD',
      checkoutTtlMs: 6 * HOUR_MS,
      paymentTtlMs: HOUR_MS / 2,
    },
    ...options.overrides,
  };

  return {
    services: {
      catalog: createCatalogService(deps),
      carts: createCartService(deps),
      checkouts: createCheckoutService(deps),
    },
    ...(mockPayments ? { mockPayments } : {}),
    setPublicUrl(url) {
      publicUrl = url.replace(/\/+$/, '');
    },
    close() {
      database?.close();
    },
  };
}
