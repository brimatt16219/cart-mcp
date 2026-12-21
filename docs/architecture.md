# Architecture

cart-mcp is a merchant-side MCP server. An AI agent uses it to search a catalog, build a cart, turn the cart into a checkout, and hand the buyer to a hosted page to pay. The model never sees payment credentials or a street address.

This document describes the design of the first version. The research behind it is in [research/landscape.md](research/landscape.md), the individual decisions are recorded in [adr/](adr/README.md), and the tool contracts are in [tool-surface.md](tool-surface.md).

## Design principles

1. **The server is the system of record.** Prices, stock, totals and state transitions are computed server-side on every call. Nothing the model sends is trusted beyond identifiers and quantities.
2. **A human pays.** The model can prepare a checkout but cannot complete payment. Payment happens on a hosted page reached through `continue_url` or URL-mode elicitation.
3. **Stateless protocol, explicit handles.** MCP 2026-07-28 has no sessions. Carts, checkouts and orders are addressed by opaque IDs passed as tool arguments and bound to the caller's principal.
4. **Speak the emerging standard.** Statuses, totals, messages and field names follow the Universal Commerce Protocol so that the output is familiar and a conformant UCP binding stays cheap to add.
5. **A pure core behind ports.** Catalog, storage, payment, tax and shipping are interfaces. The domain has no I/O and can be tested without a server.
6. **Few tools, whole state back.** Ten outcome-level tools. Every mutation returns the full, authoritative cart or checkout.

## Layers

```mermaid
flowchart TB
  subgraph hosts[MCP hosts]
    claude[Claude, ChatGPT, IDEs, custom agents]
  end

  subgraph entry[Entry points]
    http[HTTP app: POST /mcp, hosted payment pages, health]
    stdio[stdio entry + loopback payment listener]
  end

  subgraph mcp[MCP layer]
    tools[Tool registrations, schemas, presenters, input-required flow]
  end

  subgraph app[Application services]
    cartsvc[CartService]
    cosvc[CheckoutService]
    catsvc[CatalogService]
  end

  subgraph domain[Domain: pure, no I/O]
    money[Money]
    cart[Cart]
    pricing[Pricing]
    sm[Checkout state machine]
    order[Order]
  end

  subgraph ports[Ports]
    p1[CatalogPort]
    p2[Cart, Checkout and Order repositories]
    p3[PaymentProvider]
    p4[TaxCalculator, FulfillmentRates]
    p5[Clock, IdGenerator, AuditLog]
  end

  subgraph adapters[Adapters]
    a1[Demo catalog]
    a2[In-memory and SQLite stores]
    a3[Mock hosted payment, Stripe Checkout]
    a4[Flat tax and shipping tables]
  end

  hosts --> entry --> mcp --> app --> domain
  app --> ports
  adapters -. implement .-> ports
```

Dependencies point inward. The domain imports nothing from the other layers. Application services depend on ports, never on adapters. The MCP layer translates between tool calls and application services and contains no business rules. Entry points wire adapters to ports from configuration.

| Layer | Directory | Responsibility |
|---|---|---|
| Domain | `src/domain/` | Money arithmetic, cart lines, pricing, the checkout state machine, messages. Pure functions and immutable values. |
| Ports | `src/ports/` | Interfaces for everything outside the process. |
| Application | `src/app/` | Use cases: load, apply domain logic, persist, audit. Enforces ownership and limits. |
| Adapters | `src/adapters/` | Implementations of ports. |
| MCP | `src/mcp/` | Tool definitions, Zod schemas, result presenters, the input-required payment flow, server instructions. |
| Entry | `src/http/`, `src/bin/`, `src/runtime.ts` | HTTP app with the simulated payment page, stdio entry, configuration. `runtime.ts` is the composition root: the only module that chooses adapters. |

## Domain model

**Money** is an integer count of ISO 4217 minor units plus a currency code. There is no floating-point arithmetic on amounts. A cart has one currency.

**Catalog.** A product has variants. A variant is the purchasable unit: it has a price and an available quantity. Tools identify what to buy by variant ID.

**Cart.** An owner, a currency and a list of lines (variant ID and quantity). A cart answers "what does the buyer want". It carries an estimated subtotal and nothing about tax, shipping or payment. Cart lines are re-validated against the catalog on every read, so price changes and stock shortfalls show up as `messages`.

**Checkout.** Created from a cart. It snapshots the cart's lines, prices them, and adds what is needed to pay: a destination (country, region, postal code), the available fulfillment options and the selected one, discount codes, tax, typed totals, a status, an expiry, and after hand-off a `continue_url`. There is at most one open checkout per cart; creating a checkout for a cart that already has one refreshes it from the cart.

**Order.** Created exactly once, when a checkout's payment is confirmed. It records the lines and totals that were paid. Creating the order takes what was bought out of the cart; anything added to the cart after the checkout was last refreshed stays there.

**Messages.** Every cart and checkout response carries a `messages` array. Business outcomes such as an out-of-stock item, an adjusted quantity or an invalid discount code are reported there with a code, a JSONPath and a severity, rather than as protocol errors.

## Checkout state machine

The statuses are UCP's.

```mermaid
stateDiagram-v2
  [*] --> incomplete: create_checkout
  incomplete --> ready_for_complete: destination and fulfillment option set, no blocking messages
  ready_for_complete --> incomplete: update leaves something missing
  ready_for_complete --> requires_escalation: complete_checkout opens a payment session
  requires_escalation --> ready_for_complete: update_checkout voids the payment session
  requires_escalation --> complete_in_progress: payment confirmed
  complete_in_progress --> completed: order created
  incomplete --> canceled: cancel_checkout or expiry
  ready_for_complete --> canceled: cancel_checkout or expiry
  requires_escalation --> canceled: cancel_checkout, expiry, or payment session expired
  completed --> [*]
  canceled --> [*]
```

| Status | Meaning | What the agent should do |
|---|---|---|
| `incomplete` | Something is missing or invalid. `messages` says what. | Fix it with `update_checkout`, or ask the buyer. |
| `ready_for_complete` | Totals are final for the current inputs. | Show the buyer the total, then call `complete_checkout`. |
| `requires_escalation` | A payment session is open. `continue_url` points at the hosted page. | Give the buyer the link (or let the host open it), then check back. |
| `complete_in_progress` | Payment is confirmed and the order is being written. | Call `get_checkout` again. |
| `completed` | The order exists. | Report the order. |
| `canceled` | Canceled or expired. | Start again from the cart. |

Rules enforced by the state machine:

- Totals are recomputed on every checkout read and write. If the total changed since the last response, `complete_checkout` returns the checkout with a `total_changed` warning and does not open a payment session. The agent has to show the new total and call again.
- Any `update_checkout` while a payment session is open voids that session and returns the checkout to `incomplete` or `ready_for_complete`.
- A payment session is created for an exact amount. The order is only created if the provider reports that same amount paid.
- `completed` and `canceled` are terminal.

## The payment hand-off

```mermaid
sequenceDiagram
  participant B as Buyer
  participant H as MCP host and model
  participant S as cart-mcp
  participant P as Payment provider

  H->>S: complete_checkout(checkout_id)
  S->>S: re-price, check status is ready_for_complete
  S->>P: create payment session for the exact total
  P-->>S: session id and hosted URL
  alt host supports URL-mode elicitation
    S-->>H: input_required: open hosted URL
    H->>B: shows the link in trusted host UI
    B->>P: pays on the hosted page
    H->>S: complete_checkout retried with inputResponses
  else host does not
    S-->>H: checkout with status requires_escalation and continue_url
    H->>B: presents the link
    B->>P: pays on the hosted page
    H->>S: get_checkout(checkout_id)
  end
  S->>P: read payment session status
  P-->>S: paid, with amount
  S->>S: create order once, mark checkout completed
  S-->>H: checkout with status completed and the order
```

Two providers ship with the first version, behind one `PaymentProvider` port:

- **Mock.** The server hosts a simulated payment page itself. It needs no account and is the default, so the whole flow runs with zero setup.
- **Stripe Checkout, test mode.** The server creates a Stripe Checkout Session whose line items add up to exactly the checkout total and uses its URL as `continue_url`. Stripe collects the card and the delivery address. Enabled with `PAYMENT_PROVIDER=stripe` and a test-mode key; see [Configuration](configuration.md).

Payment status is read from the provider when the agent comes back, so the first version needs no webhook endpoint. A webhook listener is a later addition for orders that should complete even if the agent never returns.

In stdio mode there is no HTTP server for the model to talk to, so the stdio entry starts a small loopback-only listener that serves the mock payment page and the pages a provider sends the buyer back to.

## Ownership and identity

Every cart, checkout and order has an owner, and every lookup is by `(owner, id)`. A handle that belongs to another principal is indistinguishable from one that does not exist.

| Mode | Principal | Notes |
|---|---|---|
| stdio | `local` | One user, one process. |
| HTTP, guest | `guest` | No sign-in. Handles are high-entropy capabilities, as in Shopify's unauthenticated cart tools. Safe only because the server stores no personal data against them. Intended for demos and development. |
| HTTP, OAuth (planned) | Token `sub` | The server acts as an OAuth 2.1 resource server: RFC 9728 metadata, audience validation, scopes with step-up on checkout. See the [roadmap](roadmap.md). |

IDs are prefixed (`cart_`, `chk_`, `ord_`, `pay_`) followed by 128 bits of randomness.

## Idempotency

The model retries. Rather than ask it to mint idempotency keys, the operations are idempotent by construction:

- `update_cart_items` sets absolute quantities, so repeating a call changes nothing.
- `create_checkout` returns the cart's existing open checkout if there is one.
- `complete_checkout` reuses the open payment session. Each session is keyed at the provider by checkout, attempt number and amount, so a call that is interrupted after the provider created the session gets the same session back on retry.
- An order is keyed by its checkout, so a checkout can never produce two orders.
- `cancel_checkout` on a canceled checkout returns it unchanged.

A UCP-conformant binding would add UCP's `idempotency-key` on top of this.

## Concurrency

Hosts issue tool calls in parallel, so two calls about the same cart can arrive together. Every operation that changes a cart, or a checkout of that cart, runs under a lock keyed by owner and cart. An update and a completion therefore happen one after the other, never interleaved, and a payment link is never left open for a total the checkout no longer has.

The lock (`Locks` in `src/ports/system.ts`) holds within one process. That matches the stores that ship: in-memory, and SQLite for a single server process. Several processes sharing one store would need the lock, or versioned writes, in the store itself; that is on the [roadmap](roadmap.md).

## Payments that cannot be withdrawn

Before a checkout is changed, canceled or expired, its open payment session is closed and then read again. What happens next depends on what the provider reports:

- **Closed:** the change goes ahead.
- **Paid** (the buyer paid a moment earlier): the order is created and the change is refused.
- **Still open** (the provider would not close it, as with a bank payment in flight): the change is refused, and the checkout waits, even past its expiry time, until the provider reports the payment as received or failed.

A checkout is never canceled while its payment could still go through.

## Limits

Enforced when carts and checkouts change, configurable, with conservative defaults: maximum quantity per line, maximum lines per cart, maximum cart value, and a cap on unknown discount codes tried per checkout. Exceeding a limit returns a message, not a silent clamp, except for stock shortfalls, where the quantity is reduced and a `quantity_adjusted` warning says so.

## Untrusted text

Product titles and descriptions come from the merchant's catalog, which in a real deployment includes text the merchant did not write. Presenters remove markup, markdown links and images, anything that reads as an address, and invisible characters, then cap the length, and place the text only in data fields. Messages are cleaned the same way, because they quote product titles. Image addresses are passed on only if they are ordinary `http` or `https` URLs. Catalog text never appears in tool descriptions or server instructions.

## Audit log

Every state-changing call appends a record: time, principal, action, the affected IDs, and the resulting status and total. The log is append-only and is the answer to "what did the agent do". It lives in memory, or in the SQLite file when one is configured.

## Transports and deployment

- **Streamable HTTP** at `POST /mcp`, built on the SDK's per-request handler. Stateless, so it scales horizontally with a shared store.
- **stdio** for local hosts, from the same server factory.
- The first version ships in-memory and SQLite stores. Postgres is a later adapter behind the same repository ports.

## What the first version leaves out

Sign-in, webhooks, a UCP-conformant binding and discovery profile, delegated payment tokens, MCP Apps widgets, multi-currency, returns and refunds. Each is listed in the [roadmap](roadmap.md) with the reason it was deferred.
