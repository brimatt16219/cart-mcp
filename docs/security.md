# Security model

A checkout server driven by a language model has an unusual caller: one that can be talked into things. This document lists what cart-mcp assumes, what it defends against, and what it leaves to the deployment.

## Trust boundaries

| Party | Trusted for | Not trusted for |
|---|---|---|
| The model | Relaying identifiers and quantities. | Prices, totals, stock, state, identity, or anything it read in product text. |
| The MCP host | Showing tool results and the payment link to the buyer. | Enforcing limits or confirmation. Hosts differ. |
| Catalog content | Being product information. | Being free of instructions aimed at the model. |
| The payment provider | Collecting payment and reporting the amount paid. | |
| The buyer | Deciding whether to pay, on a page the model does not control. | |

## Threats and controls

### The model is manipulated into buying the wrong thing

A product description, or text elsewhere in the conversation, tells the model to add items or to check out.

- The model cannot pay. `complete_checkout` produces a link; a person has to open it and approve the amount shown on the hosted page.
- The hosted page shows the line items and total from the server's records, not from anything the model said.
- Limits on quantity, line count and cart value bound what can be assembled.

### Catalog text carries instructions

- Presenters remove markup, markdown links and images, anything that reads as an address, and invisible characters (including Unicode tag characters) from merchant text, and cap its length. This applies to titles, descriptions, and the messages that quote titles.
- This is filtering, not proof. Plain-language instructions in a product description still reach the model as product text; the defence against them is the next two points.
- Merchant text appears only in data fields of tool results, never in tool descriptions or server instructions.
- No tool returns personal data or payment data, so an injected instruction has nothing sensitive to exfiltrate through this server.

### Card data reaches the model

- No tool has a parameter for a card number, expiry, security code or wallet token.
- Payment credentials are entered only on the provider's hosted page. This follows the MCP rule that payment credentials must go through URL-mode elicitation, never form mode.
- Orders expose no payment instrument details.

### Personal data reaches the model

- Tools accept only a country, region and postal code, which is enough to quote shipping and tax.
- The street address and email are collected on the hosted page and are not returned by `get_order` or any other tool.

### Someone uses another person's cart

- Every record is stored with its owner, and every lookup is by owner and ID together.
- IDs carry 128 bits of randomness and are not sequential.
- A handle belonging to someone else returns the same "not found" as a handle that never existed.
- In guest mode there is one shared principal and the handle alone grants access. This mode stores no personal data and is meant for demos and development. See [Deployment responsibilities](#deployment-responsibilities).

### A retry places two orders

- An order is keyed by its checkout. The store enforces uniqueness.
- `complete_checkout` reuses the open payment session for the current checkout revision.
- Cart updates set absolute quantities.

### The price changes after the buyer agreed

- Totals are recomputed on every checkout call.
- If the total differs from the last response, `complete_checkout` returns a `total_changed` warning and does not start payment. This holds when an earlier payment link expired or was canceled in between: the comparison is with the total last returned to the caller, not with one the server computed during the same call.
- A payment session is created for an exact amount, and the order is only created when the provider reports that amount paid.
- Any change to the checkout closes an open payment session first, and confirms with the provider that it is closed. If a payment is already on its way, the change is refused.
- Calls about the same cart run one at a time, so a parallel update cannot slip between pricing and payment. See [Concurrency](architecture.md#concurrency).

### The host lies about the buyer's answer

In the input-required flow the host reports whether the buyer accepted the payment link, and that report is attacker-controlled.

- It is never the record of payment. The server ignores what the answer says and reads the payment session's status from the provider.
- The flow carries no `requestState`: there is nothing for a client to tamper with, because everything the retry needs is in the server's own store, looked up by owner and checkout ID.
- The same holds for the pages a provider redirects the buyer to after paying. They carry no data and change nothing.

### The payment link is used for phishing

- `continue_url` contains an opaque payment session ID and no personal data.
- The link is not pre-authenticated: opening it grants no access to the cart, only the ability to pay for it.
- In production the link is HTTPS.

### Discount codes are guessed

- Failed attempts are counted per checkout. After the cap, the checkout refuses further codes.

## Deployment responsibilities

These are outside what the first version enforces:

- **Authentication.** Guest mode is not suitable for a public deployment that stores anything personal. OAuth resource-server support is on the [roadmap](roadmap.md).
- **TLS.** Terminate HTTPS in front of the server.
- **`Host` and `Origin` validation.** The SDK handler does not do this. The HTTP app validates `Origin` against an allow-list when one is configured; set it for any browser-reachable deployment.
- **Rate limiting.** Apply per-client limits at the edge.
- **One process per store.** The per-cart lock is in-process. Do not run several server processes against one SQLite file.
- **Secrets.** The Stripe key comes from the environment, is never logged and is never returned by a tool. Only test-mode keys are accepted.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository rather than a public issue.
