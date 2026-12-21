# 0004. Explicit handles, owner binding, idempotency by construction

Date: 2026-12-20. Status: accepted.

## Context

MCP 2026-07-28 removed sessions. A server cannot remember "this connection's cart". The specification's guidance, and its own shopping-basket example, is to pass an explicit handle as a tool argument, and its security guidance says that holding a handle must not count as authentication.

The caller retries after timeouts and sometimes repeats calls for no reason. ACP and UCP handle this with caller-supplied idempotency keys. A language model is a poor source of well-formed, correctly reused keys.

## Decision

**Handles.** Carts, checkouts and orders are addressed by opaque IDs (`cart_`, `chk_`, `ord_` plus 128 random bits) passed as tool arguments. The server holds no per-connection state.

**Ownership.** Every record stores an owner, the caller's principal. Every lookup is by owner and ID together, and a mismatch is reported as not found. The principal is `local` over stdio, a shared `guest` over unauthenticated HTTP, and the token subject once OAuth support lands.

**Idempotency by construction.** The operations are shaped so that repeating them is harmless, and the model is never asked for a key:

- Cart updates set absolute quantities.
- A cart has at most one open checkout; `create_checkout` returns it.
- A checkout revision has at most one open payment session; `complete_checkout` returns it.
- An order is unique per checkout, enforced by the store.
- Canceling a canceled checkout is a no-op.

## Consequences

- The server scales horizontally with a shared store, and works identically over HTTP and stdio.
- Guest mode is a capability model: the handle is the access. It is acceptable only because guest records hold no personal data, and it is documented as a demo and development mode.
- "One open checkout per cart" is a real constraint. A buyer who wants two different shipments builds two carts.
- A UCP-conformant binding will need caller-supplied idempotency keys as well. They can be layered on top; the natural idempotency stays as the safety net.
