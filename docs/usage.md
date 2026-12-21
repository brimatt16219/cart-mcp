# Usage

## Run it

Needs Node 24 or later and pnpm.

```sh
pnpm install
pnpm dev            # HTTP on http://127.0.0.1:3000/mcp, restarts on change
```

Or build once and run the compiled server:

```sh
pnpm build
node dist/bin/http.js     # Streamable HTTP
node dist/bin/stdio.js    # stdio
```

With no configuration the server uses a demo catalog, keeps carts in memory and simulates payment. See [Configuration](configuration.md) for a SQLite file and Stripe test mode.

## Connect a host

**Over HTTP.** Give the host the URL `http://127.0.0.1:3000/mcp`. In Claude Code:

```sh
claude mcp add --transport http cart http://127.0.0.1:3000/mcp
```

**Over stdio.** The host starts the server itself. Most hosts take a JSON entry like this one:

```json
{
  "mcpServers": {
    "cart": {
      "command": "node",
      "args": ["/absolute/path/to/cart-mcp/dist/bin/stdio.js"]
    }
  }
}
```

Under stdio the server also opens a small listener on `127.0.0.1` for the pages a buyer sees (the simulated payment page, and the pages a payment provider returns the buyer to). It picks a free port unless `PAY_PORT` is set.

**To look at the tools without a model**, use the MCP Inspector:

```sh
npx @modelcontextprotocol/inspector
```

## What a session looks like

Ask the assistant something like *"Find me a camping mug, add two to a cart and check out, shipping to California."* A typical run:

| Step | Tool | What comes back |
|---|---|---|
| 1 | `search_catalog` `{ "query": "mug" }` | Products with variant IDs and prices. |
| 2 | `update_cart_items` `{ "items": [{ "variant_id": "var_trail-mug-slate", "quantity": 2 }] }` | A new cart and its ID. |
| 3 | `create_checkout` `{ "cart_id": "cart_…", "destination": { "country": "US", "region": "CA" } }` | A checkout with shipping options. Status `incomplete`, with a message asking for a shipping option. |
| 4 | `update_checkout` `{ "checkout_id": "chk_…", "fulfillment_option_id": "standard" }` | Status `ready_for_complete` and a full breakdown: subtotal, shipping, tax, total. |
| 5 | The assistant shows you the total and asks whether to go ahead. | |
| 6 | `complete_checkout` `{ "checkout_id": "chk_…" }` | A payment link. The assistant gives it to you, or the host opens it. |
| 7 | You pay on the page. | |
| 8 | `get_checkout` `{ "checkout_id": "chk_…" }` | Status `completed` and the order. |

The assistant never sees a card number, an email address or a street address, and no tool would accept one.

## The demo shop

Twelve outdoor products in USD, with IDs like `prod_trail-mug` and variants like `var_trail-mug-slate`. Two variants are out of stock on purpose.

| Discount code | Effect |
|---|---|
| `WELCOME10` | 10% off merchandise. |
| `SAVE5` | 5.00 off, on a subtotal of 25.00 or more. |
| `FREESHIP` | Free shipping, on a subtotal of 50.00 or more. |
| `EXPIRED20` | Expired, to show how a refused code is reported. |

Shipping is offered to the US, Canada, the UK, Germany, France and Australia. US standard shipping is 5.00 and free from 75.00; express is 15.00. Tax is a flat demo rate per country, or per state for a few US states.

Limits: 10 of any one item, 50 different items, 10,000.00 per cart, and five wrong discount codes per checkout. A checkout expires six hours after it is created.

## Keeping data across restarts

```sh
DATABASE_PATH=./cart.db node dist/bin/http.js
```

Carts, checkouts, orders and the audit log are then kept in a SQLite file through Node's built-in driver. Without `DATABASE_PATH` everything is in memory and is gone when the process stops. Payment sessions of the simulated provider are always in memory, so after a restart an unpaid simulated payment link stops working and the checkout returns to `ready_for_complete`.

## Using your own catalog, storage or payments

Each is a port in `src/ports/` with an adapter in `src/adapters/`:

- `CatalogPort`: search, product detail, and current price and stock for a set of variants.
- `CartRepository`, `CheckoutRepository`, `OrderRepository`: storage. `tests/adapters/repositories.test.ts` is a contract every implementation has to pass.
- `PaymentProvider`: open a session for an exact amount, read its status, close it.
- `TaxCalculator`, `FulfillmentRates`, `DiscountCatalog`: pricing inputs.

Write an adapter, then choose it in `src/runtime.ts`, which is the only place adapters are wired together.
