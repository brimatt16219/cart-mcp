# 0001. TypeScript on the MCP SDK v2, targeting spec 2026-07-28

Date: 2026-12-20. Status: accepted.

## Context

The server needs a remote Streamable HTTP transport and a local stdio transport from one codebase, schema validation that doubles as JSON Schema for tool input and output, URL-mode elicitation for the payment hand-off, and a zero-setup local run on Windows, macOS and Linux.

The MCP specification changed shape in July 2026. Revision 2026-07-28 is stateless: no `initialize`, no sessions, no server-initiated requests. SDKs split into a new major line that implements it and a maintenance line that stops at 2025-11-25. See [research](../research/landscape.md#1-the-mcp-specification-today).

Versions below were checked against the npm registry on 2026-12-20.

## Options considered

**Language and SDK**

| Option | Assessment |
|---|---|
| TypeScript, `@modelcontextprotocol/server` 2.6 | Tier 1. Stateless HTTP, stdio, URL-mode elicitation through `inputRequired`, and MCP Apps (`@modelcontextprotocol/ext-apps` is TypeScript-only). One server factory feeds both transports. The open commerce MCP servers found (Stripe, PayPal, commercetools) are TypeScript or JavaScript. |
| Python, `mcp` 2.4 or FastMCP 4 | Tier 1 and solid for core tools. MCP Apps tooling is TypeScript-first. The runner-up. |
| TypeScript, `@modelcontextprotocol/sdk` 1.x | Maintenance line. Does not implement 2026-07-28. |
| A higher-level TypeScript framework (`fastmcp`, `mcp-framework`, `xmcp`, Cloudflare `agents`, `mcp-handler`) | Several are still on SDK v1; others exact-pin an SDK version. None adds enough over the bare SDK to justify the coupling in a reference implementation. |

**HTTP layer.** The SDK's `createMcpHandler` returns a web-standard `fetch` handler, so the choice is about what hosts the payment pages and health endpoint around it. Hono keeps everything web-standard and portable to Workers, Bun and Deno. The official adapters (`@modelcontextprotocol/hono` 2.0.2, `@modelcontextprotocol/node` 2.1.3) declare `hono ^4.11.4`, so Hono 5 (released 2026-12-08) is not yet in range.

**Validation.** Zod 4 is the SDK's own dependency, is what its documentation uses, and has native JSON Schema output.

**Persistence.** Repository ports make this swappable, so the question is what ships first. `node:sqlite` is built into Node, needs no native build (which matters on Windows), and is at release-candidate stability in Node 26. `better-sqlite3` is stable but is a native addon. Drizzle 1.0 and Prisma 8 are both at release-candidate stage.

**Tooling.** The SDK's own repository uses pnpm, Vitest, tsdown, ESLint with Prettier, and Changesets.

## Decision

| Concern | Choice |
|---|---|
| Runtime | Node 26 LTS; `engines` set to `>=24` |
| Language | TypeScript 7.1, ESM, strict, erasable syntax only |
| MCP | `@modelcontextprotocol/server` ^2.6, with `@modelcontextprotocol/node` and `@modelcontextprotocol/hono`; `@modelcontextprotocol/client` for tests |
| Protocol target | 2026-07-28, with the SDK's default fallback for 2025-era clients left on |
| HTTP | Hono ^4.13 with `@hono/node-server` |
| Validation | Zod ^4.6 |
| Storage | Ports, with an in-memory adapter (default, and for tests) and a `node:sqlite` adapter using plain SQL |
| Payments | `PaymentProvider` port; mock hosted page by default; `stripe` ^23 hosted Checkout Sessions in test mode |
| Package manager | pnpm 12 |
| Tests | Vitest 5 |
| Lint and format | Biome 2 |
| Build | `tsc` |
| CI | GitHub Actions on Node 24 and 26, on Linux and Windows |

Departures from the SDK repository's own tooling, both to reduce dependencies: Biome instead of ESLint with Prettier, and `tsc` instead of tsdown.

## Consequences

- The newest protocol features are available without waiting on a framework, and a cart widget through MCP Apps stays possible later.
- Tests drive the real handler in-process through a real MCP client, with no port and no mock transport.
- `node:sqlite` is not yet marked stable. The risk sits behind a repository port, with `better-sqlite3` as the fallback adapter.
- Hono is pinned one major behind latest until the official adapters widen their peer range.
- Erasable-syntax-only TypeScript rules out enums and parameter properties. In exchange, source runs directly under Node in development.
- Workers and other edge runtimes are reachable later through the web-standard handler, but would need a different store adapter.
