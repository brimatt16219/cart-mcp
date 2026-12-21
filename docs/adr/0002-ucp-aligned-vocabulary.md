# 0002. Borrow UCP's vocabulary and state machine

Date: 2026-12-20. Status: accepted.

## Context

Two open protocols model an agent-driven checkout: the Universal Commerce Protocol (UCP) and the Agentic Commerce Protocol (ACP). A new server could adopt one outright, borrow from one, or invent its own model. See [research](../research/landscape.md#2-agentic-commerce-protocols).

UCP has a normative MCP binding covering catalog, cart, checkout and order. Shopify runs it in production. Its governance spans Google, Shopify, Stripe, Amazon, Meta, Microsoft and Salesforce. ACP's repository has been quiet since July 2026.

UCP's MCP binding is designed for a platform agent talking to a business. Each call carries an agent profile in `meta`, cart updates replace the whole line list, and payloads are nested envelopes. Those choices suit protocol interoperability. They are awkward for a general-purpose model connected directly to one server, where a dropped line in a full replacement silently deletes an item.

## Options

1. **Implement UCP's MCP binding exactly.** Interoperable with UCP platforms. Harder for a directly connected model to use safely, and it commits the first version to the whole UCP envelope.
2. **Invent a model.** Free to optimise for the model. Unfamiliar to everyone and incompatible with everything.
3. **Borrow UCP's vocabulary, keep an ergonomic tool surface.** Use UCP's status enum, `totals`, `messages` with severities, `continue_url`, `line_items` shape and `context` fields. Use UCP's tool names where the behaviour matches. Flatten arguments and use patch semantics for cart lines.

## Decision

Option 3.

- Field names, the six checkout statuses, typed minor-unit totals, and the message model are UCP's, as of v2026-08-25.
- Tool names match UCP where behaviour matches: `search_catalog`, `get_product`, `get_cart`, `create_checkout`, `get_checkout`, `update_checkout`, `complete_checkout`, `cancel_checkout`, `get_order`.
- Where behaviour differs, the name differs. Cart lines are changed with `update_cart_items` (absolute quantity per variant, unlisted lines untouched), not UCP's full-replacement `update_cart`.
- The internal domain model stays protocol-neutral. Status and shape mapping live in the MCP layer.

## Consequences

- Output is recognisable to anyone who knows UCP, and close to ACP, whose model is nearly isomorphic.
- A conformant UCP binding is a second tool layer over the same application services, not a rewrite. It is on the roadmap.
- cart-mcp does not claim UCP conformance. The README says so.
- UCP is date-versioned and still moving. The version borrowed from is recorded here, and tracking later versions is deliberate work.
