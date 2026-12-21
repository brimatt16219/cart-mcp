import type { Cart } from '../../domain/cart.ts';
import { type Checkout, isTerminal } from '../../domain/checkout.ts';
import type { Order } from '../../domain/order.ts';
import type {
  CartRepository,
  CheckoutRepository,
  OrderRepository,
} from '../../ports/repositories.ts';
import type { AuditEntry, AuditLog } from '../../ports/system.ts';

/**
 * In-memory stores. They keep everything for the life of the process, which
 * makes them right for tests, stdio and demos, and wrong for anything that
 * must survive a restart or run on more than one node.
 *
 * Values are copied on the way in and out so that callers cannot change stored
 * state by holding on to a reference.
 */

const key = (owner: string, id: string): string => `${owner}\u0000${id}`;

export class MemoryCartRepository implements CartRepository {
  readonly #carts = new Map<string, Cart>();

  async get(owner: string, id: string): Promise<Cart | undefined> {
    const cart = this.#carts.get(key(owner, id));
    return cart ? structuredClone(cart) : undefined;
  }

  async save(cart: Cart): Promise<void> {
    this.#carts.set(key(cart.owner, cart.id), structuredClone(cart));
  }
}

export class MemoryCheckoutRepository implements CheckoutRepository {
  readonly #checkouts = new Map<string, Checkout>();

  async get(owner: string, id: string): Promise<Checkout | undefined> {
    const checkout = this.#checkouts.get(key(owner, id));
    return checkout ? structuredClone(checkout) : undefined;
  }

  async findOpenByCart(owner: string, cartId: string): Promise<Checkout | undefined> {
    for (const checkout of this.#checkouts.values()) {
      if (checkout.owner === owner && checkout.cartId === cartId && !isTerminal(checkout.status)) {
        return structuredClone(checkout);
      }
    }
    return undefined;
  }

  async save(checkout: Checkout): Promise<void> {
    this.#checkouts.set(key(checkout.owner, checkout.id), structuredClone(checkout));
  }
}

export class MemoryOrderRepository implements OrderRepository {
  readonly #orders = new Map<string, Order>();
  readonly #byCheckout = new Map<string, Order>();

  async get(owner: string, id: string): Promise<Order | undefined> {
    const order = this.#orders.get(key(owner, id));
    return order ? structuredClone(order) : undefined;
  }

  async insertIfAbsent(order: Order): Promise<Order> {
    const checkoutKey = key(order.owner, order.checkoutId);
    const existing = this.#byCheckout.get(checkoutKey);
    if (existing) {
      return structuredClone(existing);
    }
    const stored = structuredClone(order);
    this.#orders.set(key(order.owner, order.id), stored);
    this.#byCheckout.set(checkoutKey, stored);
    return structuredClone(stored);
  }
}

/** How many audit entries the in-memory log keeps before dropping the oldest. */
const AUDIT_CAPACITY = 10_000;

export class MemoryAuditLog implements AuditLog {
  readonly #entries: AuditEntry[] = [];

  async record(entry: AuditEntry): Promise<void> {
    this.#entries.push({ ...entry });
    if (this.#entries.length > AUDIT_CAPACITY) {
      this.#entries.shift();
    }
  }

  /** A copy of everything recorded so far, oldest first. */
  entries(): AuditEntry[] {
    return this.#entries.map((entry) => ({ ...entry }));
  }
}
