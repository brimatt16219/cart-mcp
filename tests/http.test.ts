import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, localOrigin } from '../src/config.ts';
import { createBuyerApp } from '../src/http/app.ts';
import { SERVER_INFO } from '../src/info.ts';
import type { CartOutput, CheckoutOutput } from '../src/mcp/schemas.ts';
import { createRuntime } from '../src/runtime.ts';
import { BASE, call, createTestApp, type TestApp } from './mcp/harness.ts';

describe('HTTP app', () => {
  let app: TestApp;

  beforeEach(() => {
    app = createTestApp();
  });
  afterEach(() => app.close());

  it('answers the health check', async () => {
    const response = await app.request(`${BASE}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
    });
  });

  it('serves MCP to clients of both protocol eras', async () => {
    for (const client of [await app.legacyClient(), await app.modernClient()]) {
      expect(client.getServerVersion()?.name).toBe(SERVER_INFO.name);
      expect(client.getInstructions()).toContain('complete_checkout');
      expect((await client.listTools()).tools).toHaveLength(10);
    }
  });

  it('rejects a foreign Origin on a loopback bind', async () => {
    const response = await app.request(`${BASE}/healthz`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
  });
});

describe('simulated payment page', () => {
  let app: TestApp;

  afterEach(() => app.close());

  /** Takes a cart to the point where a payment link exists and returns the link. */
  async function paymentLink(variantId: string): Promise<string> {
    const client = await app.legacyClient();
    const cart = await call<CartOutput>(client, 'update_cart_items', {
      items: [{ variant_id: variantId, quantity: 1 }],
    });
    const checkout = await call<CheckoutOutput>(client, 'create_checkout', {
      cart_id: cart.data.id,
      destination: { country: 'US', region: 'CA' },
    });
    await call(client, 'update_checkout', {
      checkout_id: checkout.data.id,
      fulfillment_option_id: 'standard',
    });
    const pending = await call<CheckoutOutput>(client, 'complete_checkout', {
      checkout_id: checkout.data.id,
    });
    if (!pending.data.continue_url) {
      throw new Error('Expected a payment link');
    }
    return pending.data.continue_url;
  }

  it('shows the order, says it is simulated, and locks the page down', async () => {
    app = createTestApp();
    const response = await app.request(await paymentLink('mug'));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('Simulated payment page');
    expect(html).toContain('1 &times; Trail Mug');
    expect(html).toContain('<button class="pay" type="submit">Pay $');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('same-origin');
  });

  it('escapes catalog text', async () => {
    app = createTestApp([
      {
        id: 'prod_x',
        title: 'Mug "deluxe" & more',
        description: 'A mug.',
        category: 'Camp kitchen',
        currency: 'USD',
        variants: [{ id: 'x', productId: 'prod_x', title: 'One size', price: 1000, available: 5 }],
      },
    ]);
    const html = await (await app.request(await paymentLink('x'))).text();
    expect(html).toContain('Mug &quot;deluxe&quot; &amp; more');
  });

  it('accepts the form post a browser sends from the page itself', async () => {
    app = createTestApp();
    const link = await paymentLink('mug');

    // What a browser sends when the page's own Pay button is pressed.
    const response = await app.request(`${link}/pay`, {
      method: 'POST',
      headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(response.status).toBe(303);

    // With "Referrer-Policy: no-referrer" a browser sends "Origin: null" instead, which
    // is refused. The page must therefore never be served with that policy.
    const other = await paymentLink('mug');
    const refused = await app.request(`${other}/pay`, {
      method: 'POST',
      headers: { origin: 'null' },
    });
    expect(refused.status).toBe(403);
  });

  it('can be paid once and only once', async () => {
    app = createTestApp();
    const link = await paymentLink('mug');

    const first = await app.request(`${link}/pay`, { method: 'POST' });
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe(new URL(link).pathname);
    expect(await (await app.request(link)).text()).toContain('Payment received');

    await app.request(`${link}/cancel`, { method: 'POST' });
    expect(await (await app.request(link)).text()).toContain('Payment received');
  });

  it('answers 404 for links that do not exist', async () => {
    app = createTestApp();
    for (const path of ['/pay/pay_missing', '/pay/..%2Fhealthz', '/pay/<script>']) {
      expect((await app.request(`${BASE}${path}`)).status, path).toBe(404);
    }
    const post = await app.request(`${BASE}/pay/pay_missing/pay`, { method: 'POST' });
    expect(post.status).toBe(404);
  });

  it('refuses a cross-site form post', async () => {
    app = createTestApp();
    const link = await paymentLink('mug');
    const response = await app.request(`${link}/pay`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
    expect(await (await app.request(link)).text()).not.toContain('Payment received');
  });

  it('is served on its own for the stdio entry point, without the MCP endpoint', async () => {
    app = createTestApp();
    const pages = createBuyerApp({
      runtime: createRuntime({ publicUrl: BASE }),
      host: '127.0.0.1',
    });
    const get = (path: string) =>
      pages.request(`${BASE}${path}`, { headers: { host: '127.0.0.1' } });

    expect((await get('/pay/pay_missing')).status).toBe(404);
    expect((await get('/checkout/paid')).status).toBe(200);
    expect((await get('/mcp')).status).toBe(404);
  });
});

describe('return pages', () => {
  let app: TestApp;

  afterEach(() => app.close());

  it('tell the buyer to go back to the assistant, and change nothing', async () => {
    app = createTestApp();
    const paid = await app.request(`${BASE}/checkout/paid`);
    expect(paid.status).toBe(200);
    expect(await paid.text()).toContain('return to your assistant');
    expect(paid.headers.get('content-security-policy')).toContain("default-src 'none'");

    const notPaid = await app.request(`${BASE}/checkout/not-paid`);
    expect(await notPaid.text()).toContain('Nothing was charged');
  });
});

describe('configuration', () => {
  it('applies defaults', () => {
    expect(loadConfig({})).toEqual({
      host: '127.0.0.1',
      port: 3000,
      payPort: 0,
      payment: { provider: 'mock' },
    });
  });

  it('parses lists, numbers and the public URL', () => {
    expect(
      loadConfig({
        HOST: '0.0.0.0',
        PORT: '8080',
        ALLOWED_HOSTS: 'shop.example, api.example',
        PUBLIC_URL: 'https://shop.example',
        PAY_PORT: '4010',
      }),
    ).toEqual({
      host: '0.0.0.0',
      port: 8080,
      allowedHosts: ['shop.example', 'api.example'],
      publicUrl: 'https://shop.example',
      payPort: 4010,
      payment: { provider: 'mock' },
    });
  });

  it('fails fast on bad values', () => {
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow(/Invalid configuration/);
    expect(() => loadConfig({ PUBLIC_URL: 'javascript:alert(1)' })).toThrow(
      /Invalid configuration/,
    );
  });

  it('takes a Stripe test key, and refuses a live one or a missing one', () => {
    expect(
      loadConfig({ PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_abc123' }).payment,
    ).toEqual({ provider: 'stripe', secretKey: 'sk_test_abc123' });
    expect(() => loadConfig({ PAYMENT_PROVIDER: 'stripe' })).toThrow(
      /STRIPE_SECRET_KEY is required/,
    );
    expect(() =>
      loadConfig({ PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_live_abc123' }),
    ).toThrow(/test-mode key/);
    // A key alone does not switch providers.
    expect(loadConfig({ STRIPE_SECRET_KEY: 'sk_test_abc123' }).payment).toEqual({
      provider: 'mock',
    });
  });

  it('builds a reachable origin from the bound address', () => {
    expect(localOrigin('127.0.0.1', 3000)).toBe('http://127.0.0.1:3000');
    expect(localOrigin('0.0.0.0', 8080)).toBe('http://localhost:8080');
    expect(localOrigin('::1', 8080)).toBe('http://[::1]:8080');
  });
});

describe('server info', () => {
  it('reports the version in package.json', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(SERVER_INFO.version).toBe(manifest.version);
  });
});
