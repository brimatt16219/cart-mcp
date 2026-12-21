#!/usr/bin/env node
import { serve } from '@hono/node-server';
import { loadConfig, localOrigin } from '../config.ts';
import { createHttpApp } from '../http/app.ts';
import { createRuntime } from '../runtime.ts';

const config = loadConfig();
const runtime = createRuntime({
  payment: config.payment,
  ...(config.databasePath ? { databasePath: config.databasePath } : {}),
  ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
});
const { app, mcp } = createHttpApp({ ...config, runtime });

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  const origin = config.publicUrl ?? localOrigin(config.host, info.port);
  runtime.setPublicUrl(origin);
  const storage = config.databasePath ? 'sqlite' : 'memory';
  console.error(
    `cart-mcp listening on ${origin}/mcp (payments: ${config.payment.provider}, storage: ${storage})`,
  );
});

async function shutdown(): Promise<void> {
  await mcp.close();
  server.close();
  runtime.close();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
