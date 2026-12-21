# Changelog

Notable changes to cart-mcp. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Until 1.0 the tool surface may change between minor versions.

## 0.1.0

The first version: the whole flow from search to a paid order, with zero setup.

### Added

- Ten MCP tools: `search_catalog`, `get_product`, `get_cart`, `update_cart_items`, `create_checkout`, `get_checkout`, `update_checkout`, `complete_checkout`, `cancel_checkout` and `get_order`, with output schemas, annotations and text renderings.
- Streamable HTTP and stdio transports on the MCP TypeScript SDK v2, serving both the 2026-07-28 protocol and 2025-era clients.
- Payment hand-off to a hosted page: through URL-mode elicitation for hosts that support it, and through `continue_url` for all others. No tool accepts payment details.
- A simulated payment provider with its own page, and a Stripe Checkout provider for test-mode keys.
- A domain core with integer money, a checkout state machine using Universal Commerce Protocol vocabulary, re-pricing on every call, and a check that the buyer has seen the total before payment starts.
- In-memory and SQLite storage behind repository ports, with a shared contract suite.
- A demo catalog, shipping rates, tax rates and discount codes.
- Cleaning of catalog text before it reaches a model (titles, descriptions and the messages that quote them), an audit log of state-changing calls, and limits on cart size, cart value and discount attempts.
- A per-cart lock, so that calls about the same cart or checkout run one at a time within a server process.
- Protection for payments that can no longer be withdrawn: a checkout is not changed, canceled or expired while its payment could still go through.
- Documentation: architecture, tool surface, security model, configuration, usage, testing, research and decision records.
