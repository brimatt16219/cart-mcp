import { createMcpHonoApp } from '@modelcontextprotocol/hono';
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server';
import type { Hono } from 'hono';
import { SERVER_INFO } from '../info.ts';
import { createServer } from '../mcp/server.ts';
import type { Runtime } from '../runtime.ts';
import { registerPaymentPage } from './payment-page.ts';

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

/** The HTTP surface: the MCP endpoint, a health check, and the simulated payment page. */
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
  if (runtime.mockPayments) {
    registerPaymentPage(app, runtime.mockPayments);
  }

  return { app, mcp };
}

/**
 * Only the simulated payment page. The stdio entry point serves this on
 * loopback so that continue_url leads somewhere, without exposing MCP over HTTP.
 */
export function createPaymentApp(options: HttpAppOptions): Hono | undefined {
  if (!options.runtime.mockPayments) {
    return undefined;
  }
  const app = baseApp(options);
  registerPaymentPage(app, options.runtime.mockPayments);
  return app;
}
