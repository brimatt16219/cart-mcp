# Research: MCP and agentic commerce, December 2026

This is the research that the design in [architecture.md](../architecture.md) rests on. It was gathered on 2026-12-20 from primary sources (specifications, official docs, source repositories, package registries).

How to read the confidence markers:

- **Checked** means it was confirmed directly for this project (npm registry queries, or reading the UCP schemas at tag `v2026-08-25`).
- Everything else was reported by research passes over the linked primary sources and has not been re-checked line by line. Re-read the linked source before relying on an exact field name.
- **Unverified** means only secondary sources were found.

## 1. The MCP specification today

The current revision is **2026-07-28**. It is a breaking redesign compared with 2025-11-25, and it shapes this server more than anything else in this document. ([changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog), [release post](https://blog.modelcontextprotocol.io/posts/2026-07-28/))

| Area | What 2026-07-28 says | Consequence here |
|---|---|---|
| Sessions | `initialize` and `Mcp-Session-Id` are gone. Every request carries its protocol version and client capabilities. | No per-connection memory. The cart must be an explicit handle passed as a tool argument. The spec's own example of a stateful tool is a shopping basket with a `basket_id`. |
| Transport | Streamable HTTP is POST only. The GET stream, SSE resumability and `ping` are removed. | A plain request/response HTTP handler is enough. It runs anywhere a `fetch` handler runs. |
| Asking the user for input | Servers can no longer send requests to the client. A tool returns `resultType: "input_required"` with `inputRequests` and an opaque `requestState`, and the client retries the same call with `inputResponses` (multi round-trip requests, SEP-2322). | The payment hand-off is a tool result, and the retry is how the server learns the buyer came back. |
| Elicitation | Form mode and URL mode both remain. Form mode MUST NOT collect payment credentials or secrets; URL mode MUST be used for those. ([elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)) | Payment goes through URL mode to a hosted page. |
| Structured output | `outputSchema` may be any JSON Schema 2020-12. A text block mirroring `structuredContent` is still recommended. | Every tool declares an output schema and returns both forms. |
| Tool annotations | `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`. Defaults are pessimistic and clients treat them as untrusted hints. | Annotate every tool, and never rely on annotations for safety. |
| Tasks | Moved out of core into the `io.modelcontextprotocol/tasks` extension, with limited host support. | Do not depend on tasks. Polling through a tool is the portable path. |
| Deprecated | Sampling, roots, logging, HTTP+SSE, dynamic client registration. | Use none of them. |

### Authorization

A remote MCP server is an OAuth 2.1 **resource server only** ([authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)). It serves RFC 9728 protected-resource metadata, answers `401` with a `WWW-Authenticate` challenge, validates the token audience on every request, and never forwards a token issued for another resource. The authorization server is an external identity provider. Client ID Metadata Documents are the recommended client registration; dynamic client registration is a deprecated fallback.

### Security guidance that applies directly

From the [security best practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices):

- **State handle hijacking.** Holding a cart handle must not count as authentication. Bind handles to the token subject, and make them random and expiring.
- **`requestState` is attacker-controlled.** Protect it with a MAC, bind it to the principal and a TTL, and enforce single use on the server for one-time redemptions.
- **URL elicitation.** No personal data and no pre-authenticated URLs in the link, HTTPS only, and the page should confirm that the person opening it is the person who triggered it.
- **Token passthrough** is forbidden.

### MCP Apps

MCP Apps (extension `io.modelcontextprotocol/ui`, stable since 2026-01-26) lets a tool point at a `ui://` HTML resource that the host renders in a sandboxed iframe ([repo](https://github.com/modelcontextprotocol/ext-apps)). Claude (web and desktop), ChatGPT, VS Code Copilot and others render it; Claude Code does not. Tools must still return meaningful content for hosts without UI. A cart widget is therefore an optional layer over a server that already works in text.

### SDKs and tooling (checked against npm on 2026-12-20)

| Package | Version |
|---|---|
| `@modelcontextprotocol/server`, `/client`, `/core` | 2.6.0 |
| `@modelcontextprotocol/node` | 2.1.3 |
| `@modelcontextprotocol/hono` | 2.0.2 |
| `@modelcontextprotocol/ext-apps` | 2.2.0 |
| `@modelcontextprotocol/inspector` | 2.20.0 |
| `@modelcontextprotocol/conformance` | 0.2.0 |
| `@modelcontextprotocol/sdk` (v1, legacy) | 1.32.3 |

The TypeScript SDK v2 requires Node 20 or later and Zod 4.2 or later. Its server API is `registerTool(name, { description, inputSchema, outputSchema, annotations }, handler)`, and `createMcpHandler(() => buildServer())` returns a web-standard `fetch` handler with the factory run per request ([hosting docs](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.html)). By default the same endpoint also serves 2025-era clients. The handler does not verify tokens or validate `Host`/`Origin`; that is the server author's job.

## 2. Agentic commerce protocols

Two open protocols model an agent-driven checkout. They are close to isomorphic.

### Universal Commerce Protocol (UCP)

- Apache-2.0, date-versioned. Latest release **v2026-08-25** (**checked** against the [release list](https://github.com/Universal-Commerce-Protocol/ucp/releases)).
- Governed by a council of Google, Shopify and Stripe, with Amazon, Meta, Microsoft and Salesforce on the technical council ([announcements](https://ucp.dev/documentation/announcements/)).
- Defines capabilities (`dev.ucp.shopping.catalog`, `cart`, `checkout`, `order`) and four transports: REST, MCP, A2A and embedded.
- **Checked** in `source/services/shopping/mcp.openrpc.json`: the MCP tools are `search_catalog`, `lookup_catalog`, `get_product`, `create_cart`, `get_cart`, `update_cart`, `cancel_cart`, `create_checkout`, `get_checkout`, `update_checkout`, `complete_checkout`, `cancel_checkout`, `get_order`.
- **Checked** in `source/schemas/shopping/checkout.json`: checkout `status` is one of `incomplete`, `requires_escalation`, `ready_for_complete`, `complete_in_progress`, `completed`, `canceled`. `continue_url` must be present when the status is `requires_escalation`. The default expiry is six hours.
- **Checked** in the common types: `totals` is an array of `{ type, amount, display_text? }` in ISO 4217 minor units, with exactly one `subtotal` and one `total`, and negative amounts for discounts. `messages` entries have a `type` (`error`, `warning`, `info`), a `code`, an optional JSONPath `path`, and for errors a `severity` of `recoverable`, `requires_buyer_input`, `requires_buyer_review` or `unrecoverable`. Cart `context` carries `country`, `region` and `postal_code` as localisation hints.
- Cart updates are a full replacement of `line_items`. Cart contents are bound to a checkout when the checkout is created from a `cart_id`.
- Shopify serves UCP in production at `https://{shop}/api/ucp/mcp`, having removed its older Storefront MCP cart tools ([Shopify migration note](https://shopify.dev/docs/apps/build/storefront-mcp/servers/storefront)). Its default path hands the buyer to `continue_url`; `complete_checkout` needs an authenticated agent ([Checkout MCP](https://shopify.dev/docs/agents/carts-and-checkout/checkout-mcp)).

### Agentic Commerce Protocol (ACP)

- Apache-2.0, from OpenAI and Stripe. Latest version 2026-04-17 ([repo](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol)).
- REST endpoints on `/checkout_sessions` (create, get, update, complete, cancel), with statuses `not_ready_for_payment`, `ready_for_payment`, `in_progress`, `completed`, `canceled`.
- `Idempotency-Key` is mandatory on every POST, and a replay must not re-execute side effects.
- Payment uses a delegated token with an allowance (maximum amount, expiry, merchant).
- Momentum has slowed: the repository has been quiet since July 2026, and ChatGPT Instant Checkout was scaled back in March 2026 (**unverified**, secondary sources).

### Related work

- **AP2** (Agent Payments Protocol, v0.2, now at the FIDO Alliance) defines signed Checkout and Payment mandates as a non-repudiable record of what the buyer authorised ([spec](https://ap2-protocol.org/ap2/specification/)). UCP is its recommended carrier.
- **Stripe Shared Payment Tokens** let an agent platform grant a seller a token capped by amount, currency and expiry ([docs](https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens)). Preview API.
- **Agent identity** is converging on HTTP Message Signatures (RFC 9421) through the IETF Web Bot Auth working group ([documents](https://datatracker.ietf.org/wg/webbotauth/documents/)); Visa's Trusted Agent Protocol uses the same mechanism.

### What this means for cart-mcp

UCP is the only protocol with a normative MCP binding that covers catalog, cart, checkout and order, it is in production, and its governance is multi-vendor. cart-mcp therefore borrows UCP's vocabulary and state machine. See [ADR 0002](../adr/0002-ucp-aligned-vocabulary.md).

## 3. Prior art: commerce MCP servers

| Server | Shape | Payment step |
|---|---|---|
| Shopify Cart and Checkout MCP ([cart](https://shopify.dev/docs/agents/carts-and-checkout/cart-mcp), [checkout](https://shopify.dev/docs/agents/carts-and-checkout/checkout-mcp)) | UCP tools. Full cart or checkout returned on every response. Opaque cart ID is the only handle. | Hand-off to `continue_url` by default. |
| Adobe Commerce Shopper MCP ([tools](https://experienceleague.adobe.com/en/docs/commerce/shopper-mcp/tools-reference)) | Fifteen fine-grained tools (`set_shipping_address`, `set_payment_method`, `place_order`, and so on). | The model places the order. The docs warn that one payment tool is not idempotent. |
| BigCommerce Storefront MCP ([docs](https://docs.bigcommerce.com/developer/api-reference/mcp/overview)) | Catalog, cart and checkout tools. | Hand-off: the agent gives the shopper a checkout link. |
| commercetools Commerce MCP ([docs](https://docs.commercetools.com/sdk/mcp/commerce-mcp)) | Thin CRUD wrappers over the API (`create_carts`, `update_carts`, `create_orders`). | Not described. |
| Stripe MCP ([docs](https://docs.stripe.com/mcp)) | Merchant-side. No shopper cart. | Buyers pay on Stripe-hosted pages. Money movement needs human confirmation in the Dashboard. |

The pattern across the servers that are in production: return the whole authoritative cart after every change, and send a human to a hosted page to pay.

## 4. Tool design guidance

- **Consolidate around outcomes** and do not wrap every endpoint ([Anthropic, Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)). Practitioner guidance lands on roughly five to fifteen tools per server.
- **Keep one risk level per tool.** Split reads from writes, and split operations that need different confirmation ([OpenAI Apps SDK](https://developers.openai.com/apps-sdk/plan/tools)).
- **Return names alongside IDs.** The model should never have to guess an identifier.
- **Report business failures as tool results**, with `isError: true`, so the model can correct itself. Protocol errors are for malformed requests and authorization ([MCP tools spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)).
- **Bound response size.** Paginate, and prefer a recoverable error to silent truncation.

## 5. Risks specific to agent-driven checkout

| Risk | Evidence | Mitigation adopted |
|---|---|---|
| Prompt injection through merchant text | F-Secure planted a fake discount link in a product review; their agent sent personal data to a phishing page in 12 of 100 runs ([write-up](https://www.f-secure.com/en/partners/insights/can-ai-shopping-agents-be-trusted-we-built-one-to-find-out)). | Merchant text is returned as delimited data, length-capped and stripped of markup. No tool gives the model personal data or payment data to leak. |
| Price or stock changes between cart and payment | UCP and ACP both re-validate server-side and report through `messages`. | Re-price when a checkout is created and again at completion. A changed total stops the hand-off until the agent has shown the new total. |
| Double submission on retry | ACP requires idempotency keys. Adobe documents a non-idempotent payment tool as a hazard. | One open checkout per cart, one payment session per checkout revision, one order per checkout. |
| Cart handle theft | MCP security guidance on state handles. | Handles are high-entropy and bound to the caller's principal. |
| The model handling card data | MCP forbids collecting payment credentials in form mode. PCI SSC published AI guidance in October 2026 ([press release](https://www.pcisecuritystandards.org/about_us/press_releases/pci-ssc-publishes-additional-guidance-on-securing-ai-in-payment-environments/)). | No tool accepts or returns a card number. Payment happens on a hosted page. |
| Unbounded spend or quantity | Stripe's tokens and AP2's mandates both carry caps. | Server-side limits on line quantity, line count and cart value. |
| Discount code guessing | No source addressed this; rate limiting is this project's inference. | Failed code attempts are counted per checkout and capped. |
| Personal data in model context | OpenAI's guidance is to exclude unnecessary personal data from results. | Tools take only country, region and postal code. The full address and email are collected on the hosted page and never returned to the model. |

No binding regulatory guidance on strong customer authentication or chargebacks for agent-initiated purchases was found. Keeping a human at the payment step sidesteps the open question.
