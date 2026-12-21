# Testing

`pnpm check` runs the linter, the type checker and the test suite. CI runs it, plus a build, on Node 24 and 26, on Linux and Windows.

## What the tests cover

| Layer | Where | How |
|---|---|---|
| Domain | `tests/domain/` | Pure unit tests: money arithmetic and rounding, cart updates, pricing, the checkout state machine. |
| Services | `tests/app/` | The cart and checkout services over in-memory adapters with a clock the test controls: re-pricing, expiry, payment attempts, interrupted saves, ownership, the audit log. |
| Adapters | `tests/adapters/` | One contract suite run against both the in-memory and SQLite stores. The Stripe adapter against a fake Stripe client. |
| MCP | `tests/mcp/`, `tests/http.test.ts` | Real MCP clients connected in-process, one speaking the 2025 protocol and one speaking 2026-07-28, including the URL-elicitation round trip. The payment and return pages. |
| Processes | `tests/e2e/` | The real entry points started as separate processes and driven over stdio and over TCP, paying by an HTTP request to the payment page, and a restart on a SQLite file. |

A layer rule in `biome.json` stops the domain from importing anything outside itself, and the services from importing adapters or transports.

## Checked by hand

- **The payment page in a browser.** Opened a payment link in a browser, pressed Pay, and confirmed that `get_checkout` then returned the order. This found a bug the automated tests had missed: the page's `Referrer-Policy` made the browser send `Origin: null` with the form post, which the Origin check refused. There is now a regression test, but the page is worth opening by hand after any change to its headers.
- **The MCP conformance suite.** `@modelcontextprotocol/conformance` 0.2.0, run against the HTTP server for spec 2026-07-28: 71 checks passed and 34 failed. Every failure is a scenario that calls the suite's own diagnostic tools, prompts or resources (for example `test_missing_capability`), which this server does not have. The checks that apply passed: tool listing, DNS-rebinding protection, input validation, and the stateless-protocol checks that could be exercised. To repeat it:

  ```sh
  node dist/bin/http.js
  pnpm dlx @modelcontextprotocol/conformance@0.2.0 server --url http://127.0.0.1:3000/mcp
  ```

## Independent review

Before 0.1.0 a second reviewer read the source without having written it and reproduced six defects, all now fixed with a regression test each:

1. After a payment link expired or was canceled, `complete_checkout` could open a new link for a re-priced total the buyer had not been shown.
2. Canceling or expiring a checkout could discard a payment session that the provider had not confirmed closed, so a late payment would have produced no order.
3. Two calls about the same checkout at the same time could interleave, for example leaving a link open for a total the checkout no longer had.
4. Product titles quoted in `messages` reached the model without being cleaned.
5. The text cleaning missed protocol-relative and bare addresses, markdown links and images, and several kinds of invisible character.
6. Placing an order emptied the cart, including items added after the payment link was issued.

The regression tests are in `tests/app/payment-safety.test.ts`, `tests/app/concurrency.test.ts` and `tests/mcp/sanitize.test.ts`.

## Not verified

- **Stripe.** The adapter has never talked to Stripe. Its requests type-check against the Stripe SDK, and its logic is tested against a fake client, but it needs a run with a real test-mode key before it is relied on.
- **A real assistant.** The tools have been driven by MCP clients in tests, not by a model inside a host application. How well a model follows the flow, and how hosts present the payment link, has not been observed.
- **Load.** Nothing has been measured. Concurrency is tested for calls about one cart within one process, not across processes.
