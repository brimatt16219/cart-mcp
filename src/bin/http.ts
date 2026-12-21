#!/usr/bin/env node
import { serve } from '@hono/node-server';
import { loadConfig } from '../config.ts';
import { createHttpApp } from '../http/app.ts';

const config = loadConfig();
const { app, mcp } = createHttpApp(config);

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.error(`cart-mcp listening on http://${config.host}:${info.port}/mcp`);
});

async function shutdown(): Promise<void> {
  await mcp.close();
  server.close();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
