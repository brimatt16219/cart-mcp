import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoryAuditLog,
  MemoryCartRepository,
  MemoryCheckoutRepository,
  MemoryOrderRepository,
} from '../../src/adapters/memory/repositories.ts';
import { openSqliteStore, type SqliteStore } from '../../src/adapters/sqlite/store.ts';
import type { Cart } from '../../src/domain/cart.ts';
import type { Checkout } from '../../src/domain/checkout.ts';
import type { Order } from '../../src/domain/order.ts';
import type {
  CartRepository,
  CheckoutRepository,
  OrderRepository,
} from '../../src/ports/repositories.ts';
import type { AuditEntry, AuditLog } from '../../src/ports/system.ts';
import { CALIFORNIA, createHarness, OWNER, START, sessionIdOf } from '../app/harness.ts';

interface Stores {
  carts: CartRepository;
  checkouts: CheckoutRepository;
  orders: OrderRepository;
  audit: AuditLog & { entries(): AuditEntry[] };
  close(): void;
}

const cart = (overrides: Partial<Cart> = {}): Cart => ({
  id: 'cart_1',
  owner: 'alice',
  currency: 'USD',
  lines: [{ variantId: 'mug', quantity: 2, unitPrice: 1800 }],
  createdAt: START,
  updatedAt: START,
  ...overrides,
});

const checkout = (overrides: Partial<Checkout> = {}): Checkout => ({
  id: 'chk_1',
  owner: 'alice',
  cartId: 'cart_1',
  currency: 'USD',
  status: 'incomplete',
  lines: [{ id: 'li_1', variantId: 'mug', title: 'Trail Mug', unitPrice: 1800, quantity: 2 }],
  fulfillmentOptions: [],
  discountCodes: [],
  failedDiscountAttempts: 0,
  totals: [
    { type: 'subtotal', amount: 3600 },
    { type: 'total', amount: 3600 },
  ],
  quotedTotal: 3600,
  messages: [],
  paymentAttempts: 0,
  expiresAt: '2026-12-20T18:00:00.000Z',
  createdAt: START,
  updatedAt: START,
  ...overrides,
});

const order = (overrides: Partial<Order> = {}): Order => ({
  id: 'ord_1',
  owner: 'alice',
  checkoutId: 'chk_1',
  label: 'CM-0001',
  status: 'paid',
  currency: 'USD',
  lines: [{ id: 'li_1', variantId: 'mug', title: 'Trail Mug', unitPrice: 1800, quantity: 2 }],
  totals: [
    { type: 'subtotal', amount: 3600 },
    { type: 'total', amount: 3600 },
  ],
  total: 3600,
  destination: { country: 'US', region: 'CA' },
  fulfillment: { id: 'standard', title: 'Standard shipping', amount: 0 },
  paymentSessionId: 'pay_1',
  createdAt: START,
  ...overrides,
});

const implementations: Record<string, () => Stores> = {
  memory: () => {
    const audit = new MemoryAuditLog();
    return {
      carts: new MemoryCartRepository(),
      checkouts: new MemoryCheckoutRepository(),
      orders: new MemoryOrderRepository(),
      audit,
      close() {},
    };
  },
  sqlite: () => openSqliteStore(':memory:'),
};

// Every store has to pass the same tests: the services cannot tell them apart.
describe.each(Object.entries(implementations))('%s stores', (_name, open) => {
  let stores: Stores;

  afterEach(() => stores.close());

  it('returns what was saved, and only to its owner', async () => {
    stores = open();
    await stores.carts.save(cart());
    await stores.checkouts.save(checkout());
    await stores.orders.insertIfAbsent(order());

    expect(await stores.carts.get('alice', 'cart_1')).toEqual(cart());
    expect(await stores.checkouts.get('alice', 'chk_1')).toEqual(checkout());
    expect(await stores.orders.get('alice', 'ord_1')).toEqual(order());

    expect(await stores.carts.get('bob', 'cart_1')).toBeUndefined();
    expect(await stores.checkouts.get('bob', 'chk_1')).toBeUndefined();
    expect(await stores.checkouts.findOpenByCart('bob', 'cart_1')).toBeUndefined();
    expect(await stores.orders.get('bob', 'ord_1')).toBeUndefined();
    expect(await stores.carts.get('alice', 'cart_missing')).toBeUndefined();
  });

  it('replaces a record when it is saved again', async () => {
    stores = open();
    await stores.carts.save(cart());
    await stores.carts.save(cart({ lines: [], updatedAt: '2026-12-20T13:00:00.000Z' }));
    expect((await stores.carts.get('alice', 'cart_1'))?.lines).toEqual([]);
  });

  it('hands out copies, not the stored record', async () => {
    stores = open();
    await stores.carts.save(cart());
    const first = await stores.carts.get('alice', 'cart_1');
    (first as { currency: string }).currency = 'EUR';
    expect((await stores.carts.get('alice', 'cart_1'))?.currency).toBe('USD');
  });

  it('finds a cart’s open checkout until it is completed or canceled', async () => {
    stores = open();
    await stores.checkouts.save(checkout());
    expect((await stores.checkouts.findOpenByCart('alice', 'cart_1'))?.id).toBe('chk_1');
    expect(await stores.checkouts.findOpenByCart('alice', 'cart_2')).toBeUndefined();

    await stores.checkouts.save(checkout({ status: 'requires_escalation' }));
    expect((await stores.checkouts.findOpenByCart('alice', 'cart_1'))?.status).toBe(
      'requires_escalation',
    );

    await stores.checkouts.save(checkout({ status: 'canceled' }));
    expect(await stores.checkouts.findOpenByCart('alice', 'cart_1')).toBeUndefined();

    // A new checkout for the same cart is then the open one.
    await stores.checkouts.save(checkout({ id: 'chk_2' }));
    expect((await stores.checkouts.findOpenByCart('alice', 'cart_1'))?.id).toBe('chk_2');
    expect((await stores.checkouts.get('alice', 'chk_1'))?.status).toBe('canceled');
  });

  it('keeps at most one order per checkout', async () => {
    stores = open();
    const first = await stores.orders.insertIfAbsent(order());
    const second = await stores.orders.insertIfAbsent(order({ id: 'ord_2', label: 'CM-0002' }));

    expect(first.id).toBe('ord_1');
    expect(second.id).toBe('ord_1');
    expect(await stores.orders.get('alice', 'ord_2')).toBeUndefined();

    // Another owner's checkout with the same ID is a different checkout.
    const other = await stores.orders.insertIfAbsent(order({ id: 'ord_3', owner: 'bob' }));
    expect(other.id).toBe('ord_3');
  });

  it('records audit entries in order', async () => {
    stores = open();
    await stores.audit.record({
      at: START,
      principal: 'alice',
      action: 'cart.create',
      cartId: 'cart_1',
    });
    await stores.audit.record({
      at: START,
      principal: 'alice',
      action: 'checkout.completed',
      checkoutId: 'chk_1',
      orderId: 'ord_1',
      total: 3600,
    });
    expect(stores.audit.entries().map((entry) => entry.action)).toEqual([
      'cart.create',
      'checkout.completed',
    ]);
    expect(stores.audit.entries()[1]).toMatchObject({ orderId: 'ord_1', total: 3600 });
  });

  it('carries a checkout from cart to paid order through the services', async () => {
    stores = open();
    const harness = createHarness({
      carts: stores.carts,
      checkouts: stores.checkouts,
      orders: stores.orders,
      audit: stores.audit,
    });
    const { carts, checkouts } = harness;

    const created = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 2 }]);
    const draft = await checkouts.create(OWNER, created.cart.id, { destination: CALIFORNIA });
    const ready = await checkouts.update(OWNER, draft.id, { fulfillmentOptionId: 'standard' });
    const handoff = await checkouts.complete(OWNER, ready.id);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));

    const done = await checkouts.get(OWNER, ready.id);
    expect(done.status).toBe('completed');
    expect((await checkouts.getOrder(OWNER, done.orderId ?? '')).total).toBe(ready.quotedTotal);
    expect((await carts.get(OWNER, created.cart.id)).cart.lines).toEqual([]);
    expect(stores.audit.entries().at(-1)?.action).toBe('checkout.completed');
  });
});

describe('sqlite store on disk', () => {
  let directory: string | undefined;
  let store: SqliteStore | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
      directory = undefined;
    }
  });

  it('keeps records across a restart', async () => {
    directory = mkdtempSync(join(tmpdir(), 'cart-mcp-'));
    const path = join(directory, 'cart.db');

    store = openSqliteStore(path);
    await store.carts.save(cart());
    await store.checkouts.save(checkout());
    await store.orders.insertIfAbsent(order());
    await store.audit.record({ at: START, principal: 'alice', action: 'cart.create' });
    store.close();

    store = openSqliteStore(path);
    expect(await store.carts.get('alice', 'cart_1')).toEqual(cart());
    expect((await store.checkouts.findOpenByCart('alice', 'cart_1'))?.id).toBe('chk_1');
    expect((await store.orders.insertIfAbsent(order({ id: 'ord_2' }))).id).toBe('ord_1');
    expect(store.audit.entries()).toHaveLength(1);
  });

  it('refuses a second open checkout for the same cart', async () => {
    store = openSqliteStore(':memory:');
    await store.checkouts.save(checkout());
    await expect(store.checkouts.save(checkout({ id: 'chk_2' }))).rejects.toThrow(/UNIQUE/);
  });

  it('refuses a database written by a newer version', () => {
    directory = mkdtempSync(join(tmpdir(), 'cart-mcp-'));
    const path = join(directory, 'cart.db');
    openSqliteStore(path).close();

    const sqlite = process.getBuiltinModule('node:sqlite');
    const raw = new sqlite.DatabaseSync(path);
    raw.exec('PRAGMA user_version = 99');
    raw.close();

    expect(() => openSqliteStore(path)).toThrow(/newer version/);
  });
});
