# cart-mcp

A Model Context Protocol (MCP) server that lets an AI agent drive a shopping cart and checkout.

The idea: what if the cart and checkout experience were exposed as MCP tools, so that any MCP-capable assistant could search a catalog, build a cart, and take a buyer to payment, without the model ever handling card data?

## Status

Design is complete and implementation is under way. Nothing is runnable yet. Progress is tracked in the [roadmap](docs/roadmap.md).

## How it works

An agent calls ten tools: `search_catalog`, `get_product`, `get_cart`, `update_cart_items`, `create_checkout`, `get_checkout`, `update_checkout`, `complete_checkout`, `cancel_checkout` and `get_order`.

- The server is the system of record. Prices, stock and totals are recomputed on every call.
- The model prepares the checkout; a person pays. `complete_checkout` hands the buyer to a hosted payment page, and no tool accepts payment details.
- Field names and checkout statuses follow the [Universal Commerce Protocol](https://ucp.dev) (v2026-08-25). cart-mcp borrows UCP's vocabulary but is not a conformant UCP implementation.
- Catalog, storage and payment are pluggable. The first version ships a demo catalog, in-memory and SQLite stores, a mock payment page, and a Stripe Checkout adapter for test mode.

## Documentation

| Document | Contents |
|---|---|
| [Architecture](docs/architecture.md) | Layers, domain model, checkout state machine, payment hand-off |
| [Tool surface](docs/tool-surface.md) | Every tool's arguments and results |
| [Security model](docs/security.md) | Trust boundaries, threats and controls |
| [Research](docs/research/landscape.md) | The MCP spec, commerce protocols and prior art this is built on |
| [Decision records](docs/adr/README.md) | Why the stack and design are what they are |
| [Roadmap](docs/roadmap.md) | What is in the first version and what is deferred |
| [Contributing](CONTRIBUTING.md) | Branching, commits and review |

## Stack

TypeScript 7 on Node 26, the MCP TypeScript SDK v2 targeting spec 2026-07-28, Hono, Zod 4, Vitest and Biome. See [ADR 0001](docs/adr/0001-typescript-and-mcp-sdk-v2.md).

## Licence

[MIT](LICENSE)
