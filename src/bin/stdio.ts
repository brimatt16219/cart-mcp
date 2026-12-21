#!/usr/bin/env node
import { serve } from '@hono/node-server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadConfig, localOrigin } from '../config.ts';
import { createBuyerApp } from '../http/app.ts';
import { createServer } from '../mcp/server.ts';
import { createRuntime } from '../runtime.ts';

const LOOPBACK = '127.0.0.1';

const config = loadConfig();
const runtime = createRuntime({
  payment: config.payment,
  ...(config.databasePath ? { databasePath: config.databasePath } : {}),
  ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
});

// Payment links have to lead somewhere a browser can open, so the buyer-facing
// pages are served on loopback next to the stdio transport.
const pages = createBuyerApp({ runtime, host: LOOPBACK });
serve({ fetch: pages.fetch, hostname: LOOPBACK, port: config.payPort }, (info) => {
  const origin = config.publicUrl ?? localOrigin(LOOPBACK, info.port);
  runtime.setPublicUrl(origin);
  // stdout carries the protocol, so diagnostics go to stderr.
  console.error(`cart-mcp buyer pages on ${origin} (payments: ${config.payment.provider})`);

  // The protocol starts only once the pages are reachable, so that no payment
  // link can be handed out before its address is known. One local user:
  // whoever started the process.
  serveStdio(() => createServer({ services: runtime.services, principal: 'local' }), {
    onerror: (error) => console.error(error),
  });
});
