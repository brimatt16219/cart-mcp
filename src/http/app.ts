import { createMcpHonoApp } from '@modelcontextprotocol/hono';
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server';
import type { Hono } from 'hono';
import { SERVER_INFO } from '../info.ts';
import { createServer } from '../mcp/server.ts';

export interface HttpAppOptions {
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

/** The HTTP surface: the MCP endpoint and a health check. */
export function createHttpApp(options: HttpAppOptions): HttpApp {
  const mcp = createMcpHandler(() => createServer());

  const app = createMcpHonoApp({
    host: options.host,
    ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
    ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
  });

  app.get('/healthz', (c) =>
    c.json({ status: 'ok', name: SERVER_INFO.name, version: SERVER_INFO.version }),
  );
  app.all('/mcp', (c) => mcp.fetch(c.req.raw));

  return { app, mcp };
}
