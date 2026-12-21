import { createMcpHonoApp } from '@modelcontextprotocol/hono';
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server';
import type { Hono } from 'hono';
import { SERVER_INFO } from '../info.ts';
import { createServer } from '../mcp/server.ts';
import type { Runtime } from '../runtime.ts';
import { registerPaymentPage } from './payment-page.ts';
import { registerReturnPages } from './return-pages.ts';

export interface HttpAppOptions {
  runtime: Runtime;
  /** Interface the server binds to. Loopback binds get Host and Origin validation automatically. */
  host: string;
  /** Hostnames accepted in the Host header. Needed when binding to a non-loopback interface. */
  allowedHosts?: string[];
  /** Hostnames accepted in the Origin header. */
  allowedOrigins?: string[];
}

export interface HttpApp {
  app: Hono;
  mcp: McpHttpHandler;
}

/**
 * Callers over HTTP are not authenticated yet, so they share one principal and
 * the unguessable cart and checkout IDs are what keeps their data apart.
 */
const HTTP_PRINCIPAL = 'guest';

function baseApp(options: Omit<HttpAppOptions, 'runtime'>): Hono {
  return createMcpHonoApp({
    host: options.host,
    ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
    ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
  });
}

/** Adds the pages a buyer can land on: the provider's return pages and, when payments are simulated, the payment page. */
function registerBuyerPages(app: Hono, runtime: Runtime): void {
  registerReturnPages(app);
  if (runtime.mockPayments) {
    registerPaymentPage(app, runtime.mockPayments);
  }
}

/** The HTTP surface: the MCP endpoint, a health check, and the buyer-facing pages. */
export function createHttpApp(options: HttpAppOptions): HttpApp {
  const { runtime } = options;
  const mcp = createMcpHandler(() =>
    createServer({ services: runtime.services, principal: HTTP_PRINCIPAL }),
  );

  const app = baseApp(options);
  app.get('/healthz', (c) =>
    c.json({ status: 'ok', name: SERVER_INFO.name, version: SERVER_INFO.version }),
  );
  app.all('/mcp', (c) => mcp.fetch(c.req.raw));
  registerBuyerPages(app, runtime);

  return { app, mcp };
}

/**
 * Only the buyer-facing pages. The stdio entry point serves this on loopback so
 * that payment links lead somewhere, without exposing MCP over HTTP.
 */
export function createBuyerApp(options: HttpAppOptions): Hono {
  const app = baseApp(options);
  registerBuyerPages(app, options.runtime);
  return app;
}
