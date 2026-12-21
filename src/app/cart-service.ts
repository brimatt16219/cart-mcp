import {
  applyItemUpdates,
  type Cart,
  type CartView,
  emptyCart,
  type ItemUpdate,
  viewCart,
} from '../domain/cart.ts';
import { DomainError } from '../domain/errors.ts';
import type { Message } from '../domain/messages.ts';
import { cartLock, type Dependencies, lookupFor, recordAudit } from './dependencies.ts';

export interface CartResult {
  readonly cart: Cart;
  /** The cart priced against the catalog as it is now. */
  readonly view: CartView;
  /** Outcomes of this call followed by anything the pricing noticed. */
  readonly messages: readonly Message[];
  /** The cart's open checkout, if it has one. */
  readonly checkoutId?: string;
}

export interface CartService {
  get(owner: string, cartId: string): Promise<CartResult>;
  /** Sets quantities for the listed variants. Creates the cart when no ID is given. */
  updateItems(
    owner: string,
    cartId: string | undefined,
    updates: readonly ItemUpdate[],
  ): Promise<CartResult>;
}

export function createCartService(deps: Dependencies): CartService {
  async function load(owner: string, cartId: string): Promise<Cart> {
    const cart = await deps.carts.get(owner, cartId);
    if (!cart) {
      throw new DomainError(
        'not_found',
        `No cart has the ID "${cartId}". Call update_cart_items without a cart_id to start a new cart.`,
      );
    }
    return cart;
  }

  async function result(
    cart: Cart,
    lookup: Awaited<ReturnType<typeof lookupFor>>,
    callMessages: readonly Message[],
  ): Promise<CartResult> {
    const view = viewCart(cart, lookup);
    const checkout = await deps.checkouts.findOpenByCart(cart.owner, cart.id);
    return {
      cart,
      view,
      messages: [...callMessages, ...view.messages],
      ...(checkout ? { checkoutId: checkout.id } : {}),
    };
  }

  async function applyUpdates(
    owner: string,
    cartId: string | undefined,
    updates: readonly ItemUpdate[],
  ): Promise<CartResult> {
    const existing = cartId === undefined ? undefined : await load(owner, cartId);
    const lookup = await lookupFor(deps.catalog, [
      ...(existing?.lines.map((line) => line.variantId) ?? []),
      ...updates.map((update) => update.variantId),
    ]);

    const now = deps.clock.now();
    const cart =
      existing ??
      emptyCart({
        id: deps.ids.next('cart'),
        owner,
        // A new cart takes the currency of the first item that resolves.
        currency:
          updates.map((update) => lookup(update.variantId)?.currency).find(Boolean) ??
          deps.settings.defaultCurrency,
        now,
      });

    const change = applyItemUpdates(cart, updates, lookup, deps.settings.limits, now);
    await deps.carts.save(change.cart);
    await recordAudit(deps, owner, existing ? 'cart.update_items' : 'cart.create', {
      cartId: change.cart.id,
      detail: `${change.cart.lines.length} lines`,
    });
    return result(change.cart, lookup, change.messages);
  }

  return {
    async get(owner, cartId) {
      const cart = await load(owner, cartId);
      const lookup = await lookupFor(
        deps.catalog,
        cart.lines.map((line) => line.variantId),
      );
      return result(cart, lookup, []);
    },

    updateItems(owner, cartId, updates) {
      if (cartId === undefined) {
        return applyUpdates(owner, undefined, updates);
      }
      // Placing an order adjusts the cart too, so both happen under the cart's lock.
      return deps.locks.run(cartLock(owner, cartId), () => applyUpdates(owner, cartId, updates));
    },
  };
}
