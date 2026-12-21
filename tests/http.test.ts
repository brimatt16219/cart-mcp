import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { createHttpApp, type HttpApp } from '../src/http/app.ts';
import { SERVER_INFO } from '../src/info.ts';

const BASE = 'http://127.0.0.1';

/**
 * Sends a request to the app in-process with the Host header a real HTTP
 * client would send. Without it the DNS-rebinding protection rejects the call.
 */
async function request(http: HttpApp, input: string | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('host', new URL(input).host);
  return http.app.request(input, { ...init, headers });
}

/** Connects a real MCP client to the app in-process: no port, no mock transport. */
async function connect(http: HttpApp): Promise<Client> {
  const client = new Client({ name: 'cart-mcp-tests', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    fetch: (input, init) => request(http, input, init),
  });
  await client.connect(transport);
  return client;
}

describe('HTTP app', () => {
  let http: HttpApp | undefined;
  let client: Client | undefined;

  afterEach(async () => {
    await client?.close();
    await http?.mcp.close();
    client = undefined;
    http = undefined;
  });

  it('answers the health check', async () => {
    http = createHttpApp({ host: '127.0.0.1' });
    const response = await request(http, `${BASE}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
    });
  });

  it('serves MCP to a real client', async () => {
    http = createHttpApp({ host: '127.0.0.1' });
    client = await connect(http);

    expect(client.getServerVersion()?.name).toBe(SERVER_INFO.name);
    expect(client.getInstructions()).toContain('complete_checkout');

    const { tools } = await client.listTools();
    expect(tools).toEqual([]);
  });

  it('rejects a foreign Origin on a loopback bind', async () => {
    http = createHttpApp({ host: '127.0.0.1' });
    const response = await request(http, `${BASE}/healthz`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
  });
});

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig({})).toEqual({ host: '127.0.0.1', port: 3000 });
  });

  it('parses lists and numbers', () => {
    expect(
      loadConfig({ HOST: '0.0.0.0', PORT: '8080', ALLOWED_HOSTS: 'shop.example, api.example' }),
    ).toEqual({ host: '0.0.0.0', port: 8080, allowedHosts: ['shop.example', 'api.example'] });
  });

  it('fails fast on a bad port', () => {
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow(/Invalid configuration/);
  });
});
