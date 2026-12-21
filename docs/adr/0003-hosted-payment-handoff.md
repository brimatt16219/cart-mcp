# 0003. A human pays on a hosted page

Date: 2026-12-20. Status: accepted.

## Context

The final step of a checkout moves money. The caller is a language model that can be manipulated by text it reads, and that retries.

The MCP specification forbids collecting payment credentials through form-mode elicitation and requires URL mode for them. The commerce servers in production (Shopify, BigCommerce, Stripe) send the buyer to a hosted page. The servers that let the model place the order (Adobe Commerce) rely on instructions telling the model to ask first. No binding regulatory guidance exists yet on authentication or chargebacks for agent-initiated purchases.

## Options

1. **The model submits payment.** A tool takes a payment token and places the order. Fastest for the buyer. Requires authenticated agents, delegated tokens with spend caps, and trust that the host confirms.
2. **Hand off to a hosted page.** The server creates a payment session and returns its URL. The buyer reviews the amount and pays there.
3. **Both, with hand-off as the default.**

## Decision

Option 2 for the first version, designed so that option 3 can be added.

- `complete_checkout` takes no payment details. It opens a payment session for the exact total and returns the URL.
- On hosts that support URL-mode elicitation, the URL is delivered as an `input_required` result so that the host shows it in trusted UI and retries the call when the buyer returns.
- On other hosts, the checkout is returned with status `requires_escalation` and a `continue_url`, and the agent calls `get_checkout` afterwards.
- Payment status is read from the provider. The order is created only if the provider reports the session paid for the expected amount.
- Two providers implement the `PaymentProvider` port: a mock hosted page served by cart-mcp, and Stripe Checkout in test mode.

## Consequences

- Card data never enters the model's context or this server. The server stays out of PCI scope beyond redirecting to a provider.
- A manipulated model can at worst produce a link that a person declines.
- The buyer leaves the conversation to pay. That costs some convenience compared with in-chat payment.
- The first version does not need webhooks, at the cost that an order is only finalised when the agent checks back. Webhooks are on the roadmap.
- A delegated-token path can be added later as an optional `payment` argument on `complete_checkout`, gated on authentication, without changing the default.
