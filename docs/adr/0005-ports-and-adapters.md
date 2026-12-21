# 0005. A pure domain core behind ports

Date: 2026-12-20. Status: accepted.

## Context

cart-mcp is a standalone reference implementation whose catalog, storage and payment provider are meant to be replaceable: a demo catalog today, a real commerce backend later; a mock payment page today, Stripe or another provider later. The rules that matter most (pricing, the checkout state machine, the conditions for creating an order) must be testable without a server, a database or a payment account.

## Decision

A ports-and-adapters structure in a single package.

- `src/domain/` holds pure functions and immutable values: money, cart, pricing, the checkout state machine. It imports nothing from other layers and performs no I/O.
- `src/ports/` holds interfaces: `CatalogPort`, the cart, checkout and order repositories, `PaymentProvider`, `TaxCalculator`, `FulfillmentRates`, `Clock`, `IdGenerator`, `AuditLog`.
- `src/app/` holds use cases that load through ports, call the domain, persist, and audit. Ownership checks and limits live here.
- `src/adapters/` holds implementations.
- `src/mcp/` translates tool calls to use cases and results to MCP content. No business rules.
- `src/http/` and `src/bin/` wire adapters from configuration.

Dependencies point inward, and a lint rule enforces that the domain and application layers do not import adapters, the MCP layer or the HTTP layer.

One package, not a monorepo. The boundaries are directories and a lint rule. Splitting into packages can happen when a second consumer of the core exists.

## Consequences

- Domain rules are covered by fast unit tests with no mocks. Application services are tested with in-memory adapters and a fake clock.
- Each port gets a contract test suite that every adapter runs, so the in-memory and SQLite stores cannot drift apart.
- Adding a provider or a store touches one directory and the wiring.
- There is more indirection than a small server strictly needs. For a reference implementation whose point is replaceable parts, that is the trade being bought.
