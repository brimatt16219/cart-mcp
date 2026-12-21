# Roadmap

## First version (v0.1)

The goal is a server that runs with zero setup and demonstrates the whole flow, from search to a paid order.

- [x] Project scaffold, tooling and CI
- [x] Domain core: money, cart, pricing, checkout state machine, with unit tests
- [x] Ten MCP tools over Streamable HTTP and stdio
- [x] Payment hand-off with the mock hosted page
- [x] Stripe Checkout adapter (test mode)
- [x] SQLite persistence alongside the in-memory store
- [x] End-to-end tests through a real MCP client

## Deferred, and why

| Item | Why it waits |
|---|---|
| OAuth 2.1 resource server (RFC 9728 metadata, audience validation, scopes with step-up on checkout) | Needs an external identity provider to be useful. The principal abstraction is in place from the start, so this is an adapter and middleware, not a redesign. |
| URL elicitation for 2025-era hosts | The link is offered through elicitation only to hosts that speak 2026-07-28. Hosts on the 2025 protocol get `continue_url` in the result, which works everywhere. Stateful 2025 connections could be asked directly. |
| Live Stripe payments | The adapter refuses live keys. It has been exercised against a simulated Stripe client only, and needs a run against a Stripe test account, zero-total orders and special-case currencies handled, and webhooks, before that restriction is lifted. |
| Payment webhooks | The first version reads payment status when the agent returns. Webhooks matter when orders must complete without the agent coming back. |
| UCP-conformant binding and `/.well-known/ucp` profile | The domain model already uses UCP vocabulary. A conformant binding adds UCP's exact tool shapes, the agent profile argument, and idempotency keys as a second tool layer over the same services. |
| Delegated payment tokens (`complete_checkout` with an opaque credential such as a Stripe Shared Payment Token) | Needs authenticated agents and a provider preview API. It would be opt-in, and would never accept a raw card number. |
| MCP Apps widgets for the cart and the order confirmation | An optional layer for hosts that render UI. The tools must work in text first. |
| Concurrency across processes | Calls about one cart are serialised by an in-process lock, which is enough for one server process. More than one process needs versioned writes or a lock in the store. |
| Postgres store | SQLite covers a single-node deployment. The repository ports make this a new adapter. |
| Multi-currency, returns, refunds, subscriptions | Out of scope for a cart and checkout reference. |
| Conformance suite in CI, and a registry listing | A manual run of `@modelcontextprotocol/conformance` 0.2.0 against the HTTP server passes every check that applies to it; see [Testing](testing.md). Running it in CI needs a baseline file for the scenarios that expect the suite's own fixture tools. A `server.json` waits for a hosted endpoint. |
| Evaluation suite of multi-step shopping tasks | Needed before the tool surface is frozen at 1.0. |
