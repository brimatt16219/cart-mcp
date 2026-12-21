import type { Client } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatMoney } from '../../src/domain/money.ts';
import type {
  CartOutput,
  CheckoutOutput,
  OrderOutput,
  ProductOutput,
  SearchResultOutput,
} from '../../src/mcp/schemas.ts';
import { createServer } from '../../src/mcp/server.ts';
import { PRODUCTS, sessionIdOf } from '../app/harness.ts';
import { BASE, call, createTestApp, type ElicitationSeen, type TestApp } from './harness.ts';

const CALIFORNIA = { country: 'US', region: 'CA', postal_code: '94107' };

/** Two mugs in a cart, taken to a checkout that is ready to pay for. */
async function readyCheckout(client: Client): Promise<CheckoutOutput> {
  const cart = await call<CartOutput>(client, 'update_cart_items', {
    items: [{ variant_id: 'mug', quantity: 2 }],
  });
  const created = await call<CheckoutOutput>(client, 'create_checkout', {
    cart_id: cart.data.id,
    destination: CALIFORNIA,
  });
  const updated = await call<CheckoutOutput>(client, 'update_checkout', {
    checkout_id: created.data.id,
    fulfillment_option_id: 'standard',
  });
  expect(updated.data.status).toBe('ready_for_complete');
  return updated.data;
}

function totalOf(checkout: CheckoutOutput): number {
  const total = checkout.totals.find((entry) => entry.type === 'total');
  if (!total) {
    throw new Error('The checkout has no total');
  }
  return total.amount;
}

describe('tool surface', () => {
  let app: TestApp;

  beforeEach(() => {
    app = createTestApp();
  });
  afterEach(() => app.close());

  it('lists ten tools, each with an output schema and annotations', async () => {
    const { tools } = await (await app.legacyClient()).listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'cancel_checkout',
      'complete_checkout',
      'create_checkout',
      'get_cart',
      'get_checkout',
      'get_order',
      'get_product',
      'search_catalog',
      'update_cart_items',
      'update_checkout',
    ]);
    for (const tool of tools) {
      expect(tool.outputSchema, tool.name).toBeDefined();
      expect(tool.annotations?.idempotentHint, tool.name).toBe(true);
      expect(tool.description?.length, tool.name).toBeGreaterThan(40);
    }
    const readOnly = tools
      .filter((tool) => tool.annotations?.readOnlyHint)
      .map((tool) => tool.name);
    expect(readOnly.sort()).toEqual(['get_cart', 'get_order', 'get_product', 'search_catalog']);
  });

  it('has no input that could carry payment or contact details', async () => {
    const { tools } = await (await app.legacyClient()).listTools();
    const forbidden = /card|cvv|cvc|pan|iban|token|email|phone|street|address|name/i;
    const names = (schema: unknown): string[] => {
      if (typeof schema !== 'object' || schema === null) {
        return [];
      }
      const node = schema as { properties?: Record<string, unknown>; items?: unknown };
      return [
        ...Object.keys(node.properties ?? {}),
        ...Object.values(node.properties ?? {}).flatMap(names),
        ...names(node.items),
      ];
    };
    for (const tool of tools) {
      expect(
        names(tool.inputSchema).filter((name) => forbidden.test(name)),
        tool.name,
      ).toEqual([]);
    }
  });

  it('searches, pages and shows a product', async () => {
    const client = await app.legacyClient();

    const first = await call<SearchResultOutput>(client, 'search_catalog', { limit: 1 });
    expect(first.data.total_count).toBe(PRODUCTS.length);
    expect(first.data.products).toHaveLength(1);
    expect(first.data.next_cursor).toBeDefined();

    const second = await call<SearchResultOutput>(client, 'search_catalog', {
      limit: 1,
      cursor: first.data.next_cursor,
    });
    expect(second.data.products[0]?.id).not.toBe(first.data.products[0]?.id);
    expect(second.data.next_cursor).toBeUndefined();

    const tents = await call<SearchResultOutput>(client, 'search_catalog', { query: 'tent' });
    expect(tents.data.products.map((product) => product.id)).toEqual(['prod_tent']);
    expect(tents.data.products[0]?.variants.map((variant) => variant.in_stock)).toEqual([
      true,
      false,
    ]);
    expect(tents.text).toContain('[tent-2p]');

    const product = await call<ProductOutput>(client, 'get_product', { product_id: 'prod_mug' });
    expect(product.data.price_range).toEqual({ min: 1800, max: 1800 });
    expect(product.data.description).toBe('An enamel mug.');
  });

  it('reports refused requests as tool errors that say what to do', async () => {
    const client = await app.legacyClient();

    const cart = await call(client, 'get_cart', { cart_id: 'cart_nope' });
    expect(cart.isError).toBe(true);
    expect(cart.text).toContain('update_cart_items');

    const product = await call(client, 'get_product', { product_id: 'prod_nope' });
    expect(product.isError).toBe(true);
    expect(product.text).toContain('search_catalog');

    const cursor = await call(client, 'search_catalog', { cursor: 'not-a-cursor' });
    expect(cursor.isError).toBe(true);
    expect(cursor.text).toContain('next_cursor');
  });

  it('reports business outcomes through messages, not errors', async () => {
    const client = await app.legacyClient();
    const cart = await call<CartOutput>(client, 'update_cart_items', {
      items: [
        { variant_id: 'mug', quantity: 1 },
        { variant_id: 'tent-3p', quantity: 1 },
        { variant_id: 'nope', quantity: 1 },
      ],
    });
    expect(cart.isError).toBe(false);
    expect(cart.data.line_items.map((line) => line.item.id)).toEqual(['mug']);
    expect(cart.data.messages.map((message) => message.code)).toEqual([
      'out_of_stock',
      'unknown_item',
    ]);
    expect(cart.data.messages[0]?.severity).toBe('requires_buyer_review');
  });

  it('treats quantities as absolute', async () => {
    const client = await app.legacyClient();
    const items = [{ variant_id: 'mug', quantity: 2 }];
    const first = await call<CartOutput>(client, 'update_cart_items', { items });
    const again = await call<CartOutput>(client, 'update_cart_items', {
      cart_id: first.data.id,
      items,
    });
    expect(again.data.line_items[0]?.quantity).toBe(2);

    const removed = await call<CartOutput>(client, 'update_cart_items', {
      cart_id: first.data.id,
      items: [{ variant_id: 'mug', quantity: 0 }],
    });
    expect(removed.data.line_items).toEqual([]);
    expect(removed.text).toContain('The cart is empty.');
  });

  it('walks a checkout from missing details to ready', async () => {
    const client = await app.legacyClient();
    const cart = await call<CartOutput>(client, 'update_cart_items', {
      items: [{ variant_id: 'mug', quantity: 2 }],
    });

    const bare = await call<CheckoutOutput>(client, 'create_checkout', { cart_id: cart.data.id });
    expect(bare.data.status).toBe('incomplete');
    expect(bare.data.messages.map((message) => message.code)).toContain('missing_destination');

    const placed = await call<CheckoutOutput>(client, 'update_checkout', {
      checkout_id: bare.data.id,
      destination: CALIFORNIA,
      discount_codes: ['welcome10', 'BOGUS'],
    });
    expect(placed.data.fulfillment_options.map((option) => option.id)).toEqual([
      'standard',
      'express',
    ]);
    expect(placed.data.discount_codes).toEqual(['WELCOME10']);
    expect(placed.data.messages.map((message) => message.code)).toEqual(
      expect.arrayContaining(['missing_fulfillment_option', 'discount_code_invalid']),
    );

    const ready = await call<CheckoutOutput>(client, 'update_checkout', {
      checkout_id: bare.data.id,
      fulfillment_option_id: 'standard',
    });
    expect(ready.data.status).toBe('ready_for_complete');
    expect(ready.data.totals.map((total) => [total.type, total.amount])).toEqual([
      ['subtotal', 3600],
      ['discount', -360],
      ['fulfillment', 500],
      ['tax', 275],
      ['total', 4015],
    ]);
    expect(ready.text).toContain('Total: $40.15');

    // The same cart keeps the same checkout.
    const again = await call<CheckoutOutput>(client, 'create_checkout', { cart_id: cart.data.id });
    expect(again.data.id).toBe(bare.data.id);
    const seen = await call<CartOutput>(client, 'get_cart', { cart_id: cart.data.id });
    expect(seen.data.checkout_id).toBe(bare.data.id);
  });

  it('does not start payment when the total changed since it was shown', async () => {
    const client = await app.legacyClient();
    const checkout = await readyCheckout(client);
    app.catalog.setVariant('mug', { price: 2000 });

    const result = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(result.data.status).toBe('ready_for_complete');
    expect(result.data.continue_url).toBeUndefined();
    expect(result.data.messages.map((message) => message.code)).toContain('total_changed');
    expect(totalOf(result.data)).toBeGreaterThan(totalOf(checkout));
  });

  it('cancels a checkout and closes its payment link', async () => {
    const client = await app.legacyClient();
    const checkout = await readyCheckout(client);
    const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    const sessionId = sessionIdOf(pending.data.continue_url);

    const canceled = await call<CheckoutOutput>(client, 'cancel_checkout', {
      checkout_id: checkout.id,
    });
    expect(canceled.data.status).toBe('canceled');
    expect(canceled.data.continue_url).toBeUndefined();
    expect(app.payments.pay(sessionId)).toBe(false);
  });

  it('keeps one caller out of another caller’s cart', async () => {
    const guest = await app.legacyClient();
    const cart = await call<CartOutput>(guest, 'update_cart_items', {
      items: [{ variant_id: 'mug', quantity: 1 }],
    });

    // A second endpoint over the same stores, serving a different principal.
    const other = createMcpHandler(() =>
      createServer({ services: app.runtime.services, principal: 'someone-else' }),
    );
    const response = await other.fetch(
      new Request(`${BASE}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_cart', arguments: { cart_id: cart.data.id } },
        }),
      }),
    );
    const body = await response.text();
    expect(body).toContain('"isError":true');
    expect(body).toContain('No cart has the ID');
    await other.close();
  });
});

describe('payment hand-off', () => {
  let app: TestApp;

  beforeEach(() => {
    app = createTestApp();
  });
  afterEach(() => app.close());

  it('gives a 2025-era host a link, then places the order once the buyer has paid', async () => {
    const client = await app.legacyClient();
    const checkout = await readyCheckout(client);

    const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(pending.isError).toBe(false);
    expect(pending.data.status).toBe('requires_escalation');
    expect(pending.data.continue_url).toMatch(/^http:\/\/127\.0\.0\.1\/pay\/pay_/);
    expect(pending.text).toContain(`Payment page: ${pending.data.continue_url}`);

    // Asking again before the buyer pays changes nothing and reuses the link.
    const waiting = await call<CheckoutOutput>(client, 'get_checkout', {
      checkout_id: checkout.id,
    });
    expect(waiting.data.continue_url).toBe(pending.data.continue_url);
    expect(waiting.data.messages.map((message) => message.code)).toContain('payment_pending');
    const repeated = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(repeated.data.continue_url).toBe(pending.data.continue_url);

    // The buyer opens the page and presses Pay.
    const pageUrl = pending.data.continue_url ?? '';
    const page = await app.request(pageUrl);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(`Pay ${formatMoney(totalOf(checkout), 'USD')}`);
    const paid = await app.request(`${pageUrl}/pay`, { method: 'POST' });
    expect(paid.status).toBe(303);

    const done = await call<CheckoutOutput>(client, 'get_checkout', { checkout_id: checkout.id });
    expect(done.data.status).toBe('completed');
    expect(done.data.continue_url).toBeUndefined();
    expect(done.data.order?.label).toMatch(/^CM-/);

    const order = await call<OrderOutput>(client, 'get_order', {
      order_id: done.data.order?.id ?? '',
    });
    expect(order.data.status).toBe('paid');
    expect(order.data.checkout_id).toBe(checkout.id);
    expect(order.data.totals).toEqual(checkout.totals);
    expect(order.data.destination).toEqual({ country: 'US', region: 'CA' });

    // The order emptied the cart, and completing again does not charge again.
    const cart = await call<CartOutput>(client, 'get_cart', { cart_id: checkout.cart_id });
    expect(cart.data.line_items).toEqual([]);
    const again = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(again.data.order?.id).toBe(done.data.order?.id);
  });

  it('asks a 2026-era host to open the link and finishes in the same call', async () => {
    const seen: ElicitationSeen[] = [];
    const client = await app.modernClient({
      onPaymentLink(elicitation) {
        seen.push(elicitation);
        // The buyer pays on the page before the host retries the call.
        expect(app.payments.pay(sessionIdOf(elicitation.url))).toBe(true);
        return 'accept';
      },
    });
    const checkout = await readyCheckout(client);

    const done = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toMatch(/^http:\/\/127\.0\.0\.1\/pay\/pay_/);
    expect(seen[0]?.message).toContain(formatMoney(totalOf(checkout), 'USD'));
    expect(done.data.status).toBe('completed');
    expect(done.data.order?.label).toMatch(/^CM-/);
  });

  it('falls back to the link when the buyer leaves the page without paying', async () => {
    let asked = 0;
    const client = await app.modernClient({
      onPaymentLink() {
        asked += 1;
        return 'decline';
      },
    });
    const checkout = await readyCheckout(client);

    const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(asked).toBe(1);
    expect(pending.data.status).toBe('requires_escalation');
    expect(pending.data.continue_url).toBeDefined();
  });

  it('gives a 2026-era host that cannot open links the link instead', async () => {
    const client = await app.modernClient();
    const checkout = await readyCheckout(client);
    const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(pending.data.status).toBe('requires_escalation');
    expect(pending.data.continue_url).toBeDefined();
  });

  it('returns to a payable checkout when the buyer cancels on the page', async () => {
    const client = await app.legacyClient();
    const checkout = await readyCheckout(client);
    const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    const pageUrl = pending.data.continue_url ?? '';
    await app.request(`${pageUrl}/cancel`, { method: 'POST' });

    const closed = await app.request(pageUrl);
    expect(await closed.text()).toContain('no longer valid');

    const reopened = await call<CheckoutOutput>(client, 'get_checkout', {
      checkout_id: checkout.id,
    });
    expect(reopened.data.status).toBe('ready_for_complete');
    expect(reopened.data.messages.map((message) => message.code)).toContain('payment_expired');

    const retry = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.id,
    });
    expect(retry.data.continue_url).toBeDefined();
    expect(retry.data.continue_url).not.toBe(pageUrl);
  });
});
