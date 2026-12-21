import type { Cart } from '../domain/cart.ts';
import type { Checkout } from '../domain/checkout.ts';
import type { Order } from '../domain/order.ts';

/**
 * Every lookup takes the owner as well as the ID. A record that belongs to
 * someone else must be indistinguishable from one that does not exist.
 */
export interface CartRepository {
  get(owner: string, id: string): Promise<Cart | undefined>;
  save(cart: Cart): Promise<void>;
}

export interface CheckoutRepository {
  get(owner: string, id: string): Promise<Checkout | undefined>;
  /** The cart's checkout that is neither completed nor canceled, if any. */
  findOpenByCart(owner: string, cartId: string): Promise<Checkout | undefined>;
  save(checkout: Checkout): Promise<void>;
}

export interface OrderRepository {
  get(owner: string, id: string): Promise<Order | undefined>;
  /**
   * Stores the order unless its checkout already has one, and returns whichever
   * order is stored afterwards. This is what makes a checkout produce at most
   * one order, so implementations must enforce it atomically.
   */
  insertIfAbsent(order: Order): Promise<Order>;
}
