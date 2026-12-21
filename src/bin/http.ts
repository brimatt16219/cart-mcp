#!/usr/bin/env node
import { serve } from '@hono/node-server';
import { loadConfig, localOrigin } from '../config.ts';
import { createHttpApp } from '../http/app.ts';
import { createRuntime } from '../runtime.ts';

const config = loadConfig();
const runtime = createRuntime({
  payment: config.payment,
  ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
});
const { app, mcp } = createHttpApp({ ...config, runtime });

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  const origin = config.publicUrl ?? localOrigin(config.host, info.port);
  runtime.setPublicUrl(origin);
  console.error(`cart-mcp listening on ${origin}/mcp (payments: ${config.payment.provider})`);
});

async function shutdown(): Promise<void> {
  await mcp.close();
  server.close();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
