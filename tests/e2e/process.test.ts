import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CartOutput,
  CheckoutOutput,
  OrderOutput,
  SearchResultOutput,
} from '../../src/mcp/schemas.ts';
import { call } from '../mcp/harness.ts';

/**
 * The real entry points as separate processes, driven by a real client over
 * the real transports, with payment made by an HTTP request to the page a
 * buyer would open. Nothing here is in-process or faked.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HTTP_ENTRY = join(ROOT, 'src/bin/http.ts');
const STDIO_ENTRY = join(ROOT, 'src/bin/stdio.ts');
const TIMEOUT = 30_000;

/** Search, cart, checkout, pay on the page, order. Returns the order. */
async function shop(client: Client): Promise<OrderOutput> {
  const search = await call<SearchResultOutput>(client, 'search_catalog', {
    query: 'mug',
    in_stock_only: true,
  });
  const variant = search.data.products[0]?.variants.find((entry) => entry.in_stock);
  expect(variant).toBeDefined();

  const cart = await call<CartOutput>(client, 'update_cart_items', {
    items: [{ variant_id: variant?.id, quantity: 2 }],
  });
  const draft = await call<CheckoutOutput>(client, 'create_checkout', {
    cart_id: cart.data.id,
    destination: { country: 'US', region: 'CA', postal_code: '94107' },
    discount_codes: ['WELCOME10'],
  });
  const ready = await call<CheckoutOutput>(client, 'update_checkout', {
    checkout_id: draft.data.id,
    fulfillment_option_id: draft.data.fulfillment_options[0]?.id,
  });
  expect(ready.data.status).toBe('ready_for_complete');

  const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
    checkout_id: ready.data.id,
  });
  expect(pending.data.status).toBe('requires_escalation');
  const link = pending.data.continue_url ?? '';
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/pay\/pay_/);

  // The buyer opens the link in a browser and presses Pay.
  const page = await fetch(link);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain('Simulated payment page');
  const paid = await fetch(`${link}/pay`, { method: 'POST', redirect: 'manual' });
  expect(paid.status).toBe(303);

  const done = await call<CheckoutOutput>(client, 'get_checkout', { checkout_id: ready.data.id });
  expect(done.data.status).toBe('completed');
  const order = await call<OrderOutput>(client, 'get_order', {
    order_id: done.data.order?.id ?? '',
  });
  expect(order.data.totals).toEqual(ready.data.totals);
  return order.data;
}

function startHttpServer(
  env: Record<string, string>,
): Promise<{ child: ChildProcess; url: string }> {
  const child = spawn(process.execPath, [HTTP_ENTRY], {
    env: { ...process.env, PORT: '0', ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let log = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      log += chunk.toString();
      const match = /listening on (http:\/\/\S+\/mcp)/.exec(log);
      if (match?.[1]) {
        resolve({ child, url: match[1] });
      }
    });
    child.once('exit', (code) => reject(new Error(`The server exited with ${code}:\n${log}`)));
    child.once('error', reject);
  });
}

function stop(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
  });
}

describe('the server as a process', () => {
  let child: ChildProcess | undefined;
  let client: Client | undefined;
  let directory: string | undefined;

  afterEach(async () => {
    await client?.close().catch(() => undefined);
    await stop(child);
    client = undefined;
    child = undefined;
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
      directory = undefined;
    }
  });

  it(
    'sells an order over stdio',
    async () => {
      client = new Client({ name: 'e2e-stdio', version: '0.0.0' });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [STDIO_ENTRY],
          stderr: 'ignore',
        }),
      );
      expect((await client.listTools()).tools).toHaveLength(10);

      const order = await shop(client);
      expect(order.status).toBe('paid');
      expect(order.label).toMatch(/^CM-[2-9A-HJ-NP-Z]{8}$/);
    },
    TIMEOUT,
  );

  it(
    'sells an order over HTTP, to a client on the 2026-07-28 protocol',
    async () => {
      const server = await startHttpServer({});
      child = server.child;
      client = new Client(
        { name: 'e2e-http', version: '0.0.0' },
        { versionNegotiation: { mode: 'auto' } },
      );
      await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));

      const order = await shop(client);
      expect(order.status).toBe('paid');
    },
    TIMEOUT,
  );

  it(
    'keeps an order in SQLite across a restart',
    async () => {
      directory = mkdtempSync(join(tmpdir(), 'cart-mcp-e2e-'));
      const env = { DATABASE_PATH: join(directory, 'cart.db') };

      let server = await startHttpServer(env);
      child = server.child;
      client = new Client({ name: 'e2e-sqlite', version: '0.0.0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
      const order = await shop(client);

      await client.close();
      await stop(child);

      server = await startHttpServer(env);
      child = server.child;
      client = new Client({ name: 'e2e-sqlite', version: '0.0.0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
      const again = await call<OrderOutput>(client, 'get_order', { order_id: order.id });
      expect(again.data).toEqual(order);
    },
    TIMEOUT,
  );
});
