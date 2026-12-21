import type { VariantLookup } from './catalog.ts';
import type { Limits } from './limits.ts';
import { errorMessage, type Message, warningMessage } from './messages.ts';
import { formatMoney, type Minor, sum, times } from './money.ts';
import type { Total } from './totals.ts';

export interface CartLine {
  readonly variantId: string;
  readonly quantity: number;
  /** Unit price when the quantity was last set. Used to notice price changes. */
  readonly unitPrice: Minor;
}

/** What the buyer wants. Carries no tax, shipping or payment information. */
export interface Cart {
  readonly id: string;
  readonly owner: string;
  readonly currency: string;
  readonly lines: readonly CartLine[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function emptyCart(init: {
  id: string;
  owner: string;
  currency: string;
  now: string;
}): Cart {
  return {
    id: init.id,
    owner: init.owner,
    currency: init.currency,
    lines: [],
    createdAt: init.now,
    updatedAt: init.now,
  };
}

/** Sets the quantity of one variant. Zero removes the line. */
export interface ItemUpdate {
  readonly variantId: string;
  readonly quantity: number;
}

export interface CartChange {
  readonly cart: Cart;
  readonly messages: readonly Message[];
}

function estimatedSubtotal(lines: readonly CartLine[]): Minor {
  return sum(lines.map((line) => times(line.unitPrice, line.quantity)));
}

/**
 * Applies absolute quantities to the listed variants and leaves every other
 * line untouched. Repeating a call therefore changes nothing.
 *
 * Each update is applied on its own: a refused update is reported through a
 * message and does not stop the ones after it.
 */
export function applyItemUpdates(
  cart: Cart,
  updates: readonly ItemUpdate[],
  lookup: VariantLookup,
  limits: Limits,
  now: string,
): CartChange {
  let lines: CartLine[] = [...cart.lines];
  const messages: Message[] = [];

  updates.forEach((update, index) => {
    const path = `$.items[${index}]`;
    const existingIndex = lines.findIndex((line) => line.variantId === update.variantId);

    if (!Number.isSafeInteger(update.quantity) || update.quantity < 0) {
      messages.push(
        errorMessage(
          'invalid_quantity',
          'recoverable',
          'Quantity must be a whole number of 0 or more.',
          path,
        ),
      );
      return;
    }

    if (update.quantity === 0) {
      if (existingIndex >= 0) {
        lines = lines.filter((_, lineIndex) => lineIndex !== existingIndex);
      }
      return;
    }

    const variant = lookup(update.variantId);
    if (!variant) {
      messages.push(
        errorMessage(
          'unknown_item',
          'recoverable',
          `No variant has the ID "${update.variantId}". Use a variant ID from search_catalog or get_product.`,
          path,
        ),
      );
      return;
    }

    if (variant.currency !== cart.currency) {
      messages.push(
        errorMessage(
          'unknown_item',
          'recoverable',
          `${variant.title} is sold in ${variant.currency} and this cart is in ${cart.currency}. Use a separate cart.`,
          path,
        ),
      );
      return;
    }

    if (variant.available <= 0) {
      messages.push(
        errorMessage(
          'out_of_stock',
          'requires_buyer_review',
          `${variant.title} is out of stock and was not added.`,
          path,
        ),
      );
      return;
    }

    let quantity = update.quantity;
    if (quantity > limits.maxQuantityPerLine) {
      quantity = limits.maxQuantityPerLine;
      messages.push(
        warningMessage(
          'quantity_adjusted',
          `${variant.title} is limited to ${limits.maxQuantityPerLine} per order. Quantity set to ${quantity}.`,
          path,
        ),
      );
    }
    if (quantity > variant.available) {
      quantity = variant.available;
      messages.push(
        warningMessage(
          'quantity_adjusted',
          `Only ${variant.available} of ${variant.title} available. Quantity set to ${quantity}.`,
          path,
        ),
      );
    }

    if (existingIndex < 0 && lines.length >= limits.maxLines) {
      messages.push(
        errorMessage(
          'limit_exceeded',
          'recoverable',
          `A cart can hold at most ${limits.maxLines} different items. Remove one first.`,
          path,
        ),
      );
      return;
    }

    const line: CartLine = { variantId: variant.id, quantity, unitPrice: variant.price };
    const candidate =
      existingIndex >= 0
        ? lines.map((current, lineIndex) => (lineIndex === existingIndex ? line : current))
        : [...lines, line];

    if (estimatedSubtotal(candidate) > limits.maxCartValue) {
      messages.push(
        errorMessage(
          'limit_exceeded',
          'recoverable',
          `That would take the cart over the maximum value of ${formatMoney(limits.maxCartValue, cart.currency)}. The line was left unchanged.`,
          path,
        ),
      );
      return;
    }

    lines = candidate;
  });

  return { cart: { ...cart, lines, updatedAt: now }, messages };
}

/** A line with its current title and price, ready to show. */
export interface PricedLine {
  readonly id: string;
  readonly variantId: string;
  readonly title: string;
  readonly unitPrice: Minor;
  readonly quantity: number;
  readonly imageUrl?: string;
  readonly totals: readonly Total[];
}

export interface CartView {
  readonly lines: readonly PricedLine[];
  /** An estimate: merchandise only, before discounts, shipping and tax. */
  readonly totals: readonly Total[];
  readonly messages: readonly Message[];
}

export function lineTotals(unitPrice: Minor, quantity: number): Total[] {
  const amount = times(unitPrice, quantity);
  return [
    { type: 'subtotal', amount },
    { type: 'total', amount },
  ];
}

/**
 * Prices the cart against the catalog as it is now. The stored cart is not
 * changed: differences are reported through messages, and the checkout applies
 * them when it is created.
 */
export function viewCart(cart: Cart, lookup: VariantLookup): CartView {
  const messages: Message[] = [];

  const lines = cart.lines.map((line, index): PricedLine => {
    const id = `li_${index + 1}`;
    const path = `$.line_items[${index}]`;
    const variant = lookup(line.variantId);

    if (!variant || variant.available <= 0) {
      const title = variant?.title ?? 'Unavailable item';
      messages.push(
        errorMessage(
          'out_of_stock',
          'requires_buyer_review',
          `${title} is no longer available. Remove it with update_cart_items (quantity 0).`,
          path,
        ),
      );
      return {
        id,
        variantId: line.variantId,
        title,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        totals: lineTotals(line.unitPrice, line.quantity),
      };
    }

    if (variant.price !== line.unitPrice) {
      messages.push(
        warningMessage(
          'price_changed',
          `${variant.title} changed price from ${formatMoney(line.unitPrice, cart.currency)} to ${formatMoney(variant.price, cart.currency)}.`,
          path,
        ),
      );
    }
    if (variant.available < line.quantity) {
      messages.push(
        warningMessage(
          'quantity_adjusted',
          `Only ${variant.available} of ${variant.title} available. Checkout will use ${variant.available}.`,
          path,
        ),
      );
    }

    return {
      id,
      variantId: line.variantId,
      title: variant.title,
      unitPrice: variant.price,
      quantity: line.quantity,
      ...(variant.imageUrl ? { imageUrl: variant.imageUrl } : {}),
      totals: lineTotals(variant.price, line.quantity),
    };
  });

  const subtotal = sum(lines.map((line) => times(line.unitPrice, line.quantity)));
  return {
    lines,
    totals: [
      { type: 'subtotal', amount: subtotal },
      { type: 'total', amount: subtotal, displayText: 'Estimated total before shipping and tax' },
    ],
    messages,
  };
}
