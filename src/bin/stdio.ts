#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from '../mcp/server.ts';

// stdout carries the protocol, so diagnostics go to stderr.
serveStdio(() => createServer(), {
  onerror: (error) => console.error(error),
});
