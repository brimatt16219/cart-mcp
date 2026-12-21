# Configuration

Everything is set through environment variables. With none set, the server runs on loopback with a demo catalog, in-memory storage and a simulated payment page. `.env.example` lists them; load a file with `node --env-file=.env dist/bin/http.js`.

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Interface the HTTP server binds to. |
| `PORT` | `3000` | Port of the HTTP server. `0` picks a free one. |
| `ALLOWED_HOSTS` | none | Comma-separated hostnames accepted in the `Host` header. Needed when `HOST` is not loopback. |
| `ALLOWED_ORIGINS` | none | Comma-separated hostnames accepted in the `Origin` header. |
| `PUBLIC_URL` | the bound address | Origin buyers reach the server at, for example `https://shop.example`. Payment links and return links are built from it. Set it whenever the server is behind a proxy or bound to `0.0.0.0`. |
| `PAY_PORT` | `0` | stdio only: port of the loopback listener that serves the buyer-facing pages. `0` picks a free one. |
| `DATABASE_PATH` | none | SQLite file for carts, checkouts, orders and the audit log. Unset keeps them in memory. |
| `PAYMENT_PROVIDER` | `mock` | `mock` or `stripe`. |
| `STRIPE_SECRET_KEY` | none | Required when `PAYMENT_PROVIDER` is `stripe`. Must be a test-mode key. |

Bad values stop the server at start-up with a message that names the variable.

## Storage

Without `DATABASE_PATH` everything lives in memory and is gone when the process stops. With it, records are kept in a SQLite file through Node's built-in `node:sqlite` driver, in write-ahead-log mode. The file and its tables are created on first start. This suits one server process; several processes or several nodes need a different store behind the same repository ports.

Node versions where `node:sqlite` is still experimental print an `ExperimentalWarning` on stderr when the file is opened. It is harmless.

## Payments

### Simulated (default)

`complete_checkout` returns a link to a page served by cart-mcp itself. The page shows the order and a Pay button. Pressing it marks the payment session paid. No money moves and no card is asked for.

### Stripe Checkout, test mode

```sh
PAYMENT_PROVIDER=stripe STRIPE_SECRET_KEY=sk_test_... pnpm dev
```

Use a test-mode secret key (`sk_test_…`) or a restricted test key (`rk_test_…`) from your own Stripe account. A restricted key needs write access to Checkout Sessions and Coupons. Live keys are refused: the adapter has only been exercised against a simulated Stripe client, and it should be run against a Stripe test account before anyone considers lifting that restriction.

What the adapter does:

- Opens a Stripe Checkout Session in hosted mode whose line items add up to exactly the checkout total: one per product line, one each for shipping and tax, and a single-use amount-off coupon for all discounts together. If Stripe prices the session differently, the session is closed and the call fails.
- Has Stripe collect the delivery address, restricted to the checkout's destination country. cart-mcp never sees the address or the card.
- Sends the buyer back to `PUBLIC_URL/checkout/paid` or `/checkout/not-paid`. Those pages carry no data. Whether the buyer paid is read from Stripe when the agent calls `get_checkout` or `complete_checkout`, never from the redirect.
- Uses idempotency keys derived from the checkout, the payment attempt and the request parameters, so a retried call reuses the same session.

Limits to know about:

- No webhook. An order is created when the agent comes back and the server reads the session, not at the moment of payment.
- A checkout with a total of zero is refused.
- Stripe sessions expire between 31 and 61 minutes after they are opened (Stripe's minimum is 30 minutes).
- Payment methods that settle later, such as bank debits, leave the checkout waiting until Stripe reports the money as received.
- Currencies that Stripe treats specially (for example ISK, HUF, TWD and UGX) are not handled.

Pay with Stripe's test cards, for example `4242 4242 4242 4242` with any future expiry date and any CVC.
