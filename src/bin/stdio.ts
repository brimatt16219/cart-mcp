#!/usr/bin/env node
import { serve } from '@hono/node-server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadConfig, localOrigin } from '../config.ts';
import { createPaymentApp } from '../http/app.ts';
import { createServer } from '../mcp/server.ts';
import { createRuntime } from '../runtime.ts';

const LOOPBACK = '127.0.0.1';

const config = loadConfig();
const runtime = createRuntime(config.publicUrl ? { publicUrl: config.publicUrl } : {});

// stdout carries the protocol, so diagnostics go to stderr.

// continue_url has to lead somewhere a browser can open, so the simulated
// payment page is served on loopback next to the stdio transport.
const payments = createPaymentApp({ runtime, host: LOOPBACK });
if (payments) {
  serve({ fetch: payments.fetch, hostname: LOOPBACK, port: config.payPort }, (info) => {
    const origin = config.publicUrl ?? localOrigin(LOOPBACK, info.port);
    runtime.setPublicUrl(origin);
    console.error(`cart-mcp payment page on ${origin}`);
  });
}

// One local user: whoever started the process.
serveStdio(() => createServer({ services: runtime.services, principal: 'local' }), {
  onerror: (error) => console.error(error),
});
