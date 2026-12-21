import { StaticCatalog } from '../../src/adapters/demo/catalog.ts';
import { demoFulfillment, demoTax, StaticDiscounts } from '../../src/adapters/demo/pricing.ts';
import {
  MemoryAuditLog,
  MemoryCartRepository,
  MemoryCheckoutRepository,
  MemoryOrderRepository,
} from '../../src/adapters/memory/repositories.ts';
import { MockPaymentProvider } from '../../src/adapters/payment/mock.ts';
import { createProcessLocks } from '../../src/adapters/system/index.ts';
import { type CartService, createCartService } from '../../src/app/cart-service.ts';
import { type CheckoutService, createCheckoutService } from '../../src/app/checkout-service.ts';
import type { Dependencies, Settings } from '../../src/app/dependencies.ts';
import type { Product } from '../../src/domain/catalog.ts';
import { DEFAULT_LIMITS } from '../../src/domain/limits.ts';
import type { DiscountRule } from '../../src/domain/pricing.ts';
import type { Clock, IdGenerator } from '../../src/ports/system.ts';

export const START = '2026-12-20T12:00:00.000Z';
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export const PRODUCTS: readonly Product[] = [
  {
    id: 'prod_mug',
    title: 'Trail Mug',
    description: 'An enamel mug.',
    category: 'Camp kitchen',
    currency: 'USD',
    variants: [{ id: 'mug', productId: 'prod_mug', title: 'One size', price: 1800, available: 40 }],
  },
  {
    id: 'prod_tent',
    title: 'Ridge Tent',
    description: 'A tent.',
    category: 'Shelter',
    currency: 'USD',
    variants: [
      { id: 'tent-2p', productId: 'prod_tent', title: '2 person', price: 24900, available: 2 },
      { id: 'tent-3p', productId: 'prod_tent', title: '3 person', price: 31900, available: 0 },
    ],
  },
];

export const DISCOUNTS: readonly DiscountRule[] = [
  { code: 'WELCOME10', kind: 'percent', value: 1000 },
  { code: 'SAVE5', kind: 'fixed', value: 500, minSubtotal: 2500 },
  { code: 'FREESHIP', kind: 'free_shipping', value: 0, minSubtotal: 5000 },
  { code: 'EXPIRED20', kind: 'percent', value: 2000, expiresAt: '2026-01-01T00:00:00Z' },
];

/** A clock the test moves by hand. */
export class FakeClock implements Clock {
  #ms: number;

  constructor(start: string = START) {
    this.#ms = Date.parse(start);
  }

  now(): string {
    return new Date(this.#ms).toISOString();
  }

  advance(ms: number): void {
    this.#ms += ms;
  }
}

/** Predictable IDs: cart_1, chk_1, ord_1 and so on. */
export function sequentialIds(): IdGenerator {
  const counters = new Map<string, number>();
  const bump = (name: string): number => {
    const next = (counters.get(name) ?? 0) + 1;
    counters.set(name, next);
    return next;
  };
  return {
    next: (prefix) => `${prefix}_${bump(prefix)}`,
    orderLabel: () => `CM-${String(bump('label')).padStart(4, '0')}`,
  };
}

export interface Harness {
  readonly deps: Dependencies;
  readonly carts: CartService;
  readonly checkouts: CheckoutService;
  readonly clock: FakeClock;
  readonly catalog: StaticCatalog;
  readonly payments: MockPaymentProvider;
  readonly audit: MemoryAuditLog;
}

export function createHarness(overrides: Partial<Dependencies> = {}): Harness {
  const clock = new FakeClock();
  const catalog = new StaticCatalog(PRODUCTS);
  const payments = new MockPaymentProvider({ clock, baseUrl: () => 'https://pay.test' });
  const audit = new MemoryAuditLog();
  const settings: Settings = {
    limits: DEFAULT_LIMITS,
    defaultCurrency: 'USD',
    checkoutTtlMs: 6 * HOUR,
    paymentTtlMs: 30 * MINUTE,
  };
  const deps: Dependencies = {
    catalog,
    carts: new MemoryCartRepository(),
    checkouts: new MemoryCheckoutRepository(),
    orders: new MemoryOrderRepository(),
    payments,
    tax: demoTax,
    fulfillment: demoFulfillment,
    discounts: new StaticDiscounts(DISCOUNTS),
    clock,
    ids: sequentialIds(),
    audit,
    locks: createProcessLocks(),
    settings,
    ...overrides,
  };
  return {
    deps,
    carts: createCartService(deps),
    checkouts: createCheckoutService(deps),
    clock,
    catalog,
    payments,
    audit,
  };
}

export const OWNER = 'alice';
export const CALIFORNIA = { country: 'US', region: 'CA', postalCode: '94107' };

/** A cart with two mugs, taken to a checkout that is ready to pay for. */
export async function readyCheckout(harness: Harness, owner: string = OWNER) {
  const { cart } = await harness.carts.updateItems(owner, undefined, [
    { variantId: 'mug', quantity: 2 },
  ]);
  const created = await harness.checkouts.create(owner, cart.id, { destination: CALIFORNIA });
  const checkout = await harness.checkouts.update(owner, created.id, {
    fulfillmentOptionId: 'standard',
  });
  return { cart, checkout };
}

/** Extracts the mock session ID from a payment URL. */
export function sessionIdOf(url: string | undefined): string {
  const id = url?.split('/pay/')[1];
  if (!id) {
    throw new Error(`Not a payment URL: ${url}`);
  }
  return id;
}
