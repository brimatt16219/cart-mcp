import { describe, expect, it } from 'vitest';
import { applyItemUpdates, type Cart, emptyCart, viewCart } from '../../src/domain/cart.ts';
import { DEFAULT_LIMITS, type Limits } from '../../src/domain/limits.ts';
import { catalog, LATER, NOW, variant } from './fixtures.ts';

function newCart(): Cart {
  return emptyCart({ id: 'cart_1', owner: 'local', currency: 'USD', now: NOW });
}

const mug = variant({ id: 'mug', title: 'Trail Mug', price: 1800 });
const tent = variant({ id: 'tent', title: 'Ridge Tent', price: 24900, available: 2 });

describe('applyItemUpdates', () => {
  it('adds lines at the current price', () => {
    const { lookup } = catalog(mug, tent);
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [
        { variantId: 'mug', quantity: 2 },
        { variantId: 'tent', quantity: 1 },
      ],
      lookup,
      DEFAULT_LIMITS,
      LATER,
    );
    expect(messages).toEqual([]);
    expect(cart.lines).toEqual([
      { variantId: 'mug', quantity: 2, unitPrice: 1800 },
      { variantId: 'tent', quantity: 1, unitPrice: 24900 },
    ]);
    expect(cart.updatedAt).toBe(LATER);
  });

  it('sets absolute quantities, so repeating a call changes nothing', () => {
    const { lookup } = catalog(mug);
    const update = [{ variantId: 'mug', quantity: 3 }];
    const first = applyItemUpdates(newCart(), update, lookup, DEFAULT_LIMITS, NOW);
    const second = applyItemUpdates(first.cart, update, lookup, DEFAULT_LIMITS, NOW);
    expect(second.cart.lines).toEqual(first.cart.lines);
    expect(second.cart.lines).toEqual([{ variantId: 'mug', quantity: 3, unitPrice: 1800 }]);
  });

  it('leaves lines that are not mentioned untouched', () => {
    const { lookup } = catalog(mug, tent);
    const first = applyItemUpdates(
      newCart(),
      [
        { variantId: 'mug', quantity: 2 },
        { variantId: 'tent', quantity: 1 },
      ],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    const second = applyItemUpdates(
      first.cart,
      [{ variantId: 'tent', quantity: 2 }],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(second.cart.lines).toEqual([
      { variantId: 'mug', quantity: 2, unitPrice: 1800 },
      { variantId: 'tent', quantity: 2, unitPrice: 24900 },
    ]);
  });

  it('removes a line at quantity zero, and ignores removing what is not there', () => {
    const { lookup } = catalog(mug);
    const first = applyItemUpdates(
      newCart(),
      [{ variantId: 'mug', quantity: 1 }],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    const second = applyItemUpdates(
      first.cart,
      [
        { variantId: 'mug', quantity: 0 },
        { variantId: 'never-added', quantity: 0 },
      ],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(second.cart.lines).toEqual([]);
    expect(second.messages).toEqual([]);
  });

  it('reports an unknown variant and still applies the other updates', () => {
    const { lookup } = catalog(mug);
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [
        { variantId: 'ghost', quantity: 1 },
        { variantId: 'mug', quantity: 1 },
      ],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(cart.lines).toHaveLength(1);
    expect(messages).toMatchObject([
      { type: 'error', code: 'unknown_item', severity: 'recoverable', path: '$.items[0]' },
    ]);
  });

  it('rejects fractional and negative quantities', () => {
    const { lookup } = catalog(mug);
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [
        { variantId: 'mug', quantity: 1.5 },
        { variantId: 'mug', quantity: -1 },
      ],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(cart.lines).toEqual([]);
    expect(messages.map((message) => message.code)).toEqual([
      'invalid_quantity',
      'invalid_quantity',
    ]);
  });

  it('refuses an out-of-stock variant', () => {
    const { lookup } = catalog(variant({ id: 'gone', available: 0 }));
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [{ variantId: 'gone', quantity: 1 }],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(cart.lines).toEqual([]);
    expect(messages).toMatchObject([
      { type: 'error', code: 'out_of_stock', severity: 'requires_buyer_review' },
    ]);
  });

  it('reduces the quantity to available stock and says so', () => {
    const { lookup } = catalog(tent);
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [{ variantId: 'tent', quantity: 5 }],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(cart.lines[0]?.quantity).toBe(2);
    expect(messages).toMatchObject([{ type: 'warning', code: 'quantity_adjusted' }]);
  });

  it('reduces the quantity to the per-line limit', () => {
    const { lookup } = catalog(mug);
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [{ variantId: 'mug', quantity: 99 }],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(cart.lines[0]?.quantity).toBe(DEFAULT_LIMITS.maxQuantityPerLine);
    expect(messages).toMatchObject([{ type: 'warning', code: 'quantity_adjusted' }]);
  });

  it('refuses a new line beyond the line limit but still updates existing ones', () => {
    const limits: Limits = { ...DEFAULT_LIMITS, maxLines: 1 };
    const { lookup } = catalog(mug, tent);
    const first = applyItemUpdates(
      newCart(),
      [{ variantId: 'mug', quantity: 1 }],
      lookup,
      limits,
      NOW,
    );
    const second = applyItemUpdates(
      first.cart,
      [
        { variantId: 'tent', quantity: 1 },
        { variantId: 'mug', quantity: 2 },
      ],
      lookup,
      limits,
      NOW,
    );
    expect(second.cart.lines).toEqual([{ variantId: 'mug', quantity: 2, unitPrice: 1800 }]);
    expect(second.messages).toMatchObject([{ code: 'limit_exceeded', path: '$.items[0]' }]);
  });

  it('refuses a change that would exceed the cart value limit', () => {
    const limits: Limits = { ...DEFAULT_LIMITS, maxCartValue: 30000 };
    const { lookup } = catalog(mug, tent);
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [
        { variantId: 'tent', quantity: 1 },
        { variantId: 'mug', quantity: 5 },
      ],
      lookup,
      limits,
      NOW,
    );
    expect(cart.lines).toEqual([{ variantId: 'tent', quantity: 1, unitPrice: 24900 }]);
    expect(messages).toMatchObject([{ type: 'error', code: 'limit_exceeded' }]);
  });

  it('refuses a variant sold in another currency', () => {
    const { lookup } = catalog(variant({ id: 'eur', currency: 'EUR' }));
    const { cart, messages } = applyItemUpdates(
      newCart(),
      [{ variantId: 'eur', quantity: 1 }],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    expect(cart.lines).toEqual([]);
    expect(messages).toHaveLength(1);
  });
});

describe('viewCart', () => {
  it('prices lines and gives an estimated subtotal', () => {
    const { lookup } = catalog(mug, tent);
    const { cart } = applyItemUpdates(
      newCart(),
      [
        { variantId: 'mug', quantity: 2 },
        { variantId: 'tent', quantity: 1 },
      ],
      lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    const view = viewCart(cart, lookup);
    expect(view.messages).toEqual([]);
    expect(view.lines.map((line) => [line.id, line.title, line.unitPrice, line.quantity])).toEqual([
      ['li_1', 'Trail Mug', 1800, 2],
      ['li_2', 'Ridge Tent', 24900, 1],
    ]);
    expect(view.totals.find((total) => total.type === 'subtotal')?.amount).toBe(28500);
    expect(view.totals.filter((total) => total.type === 'total')).toHaveLength(1);
  });

  it('shows the current price and reports that it changed', () => {
    const shop = catalog(mug);
    const { cart } = applyItemUpdates(
      newCart(),
      [{ variantId: 'mug', quantity: 1 }],
      shop.lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    shop.set({ ...mug, price: 2000 });
    const view = viewCart(cart, shop.lookup);
    expect(view.lines[0]?.unitPrice).toBe(2000);
    expect(view.messages).toMatchObject([
      { type: 'warning', code: 'price_changed', path: '$.line_items[0]' },
    ]);
    expect(cart.lines[0]?.unitPrice).toBe(1800);
  });

  it('flags lines that are no longer sold or are short on stock', () => {
    const shop = catalog(mug, tent);
    const { cart } = applyItemUpdates(
      newCart(),
      [
        { variantId: 'mug', quantity: 4 },
        { variantId: 'tent', quantity: 1 },
      ],
      shop.lookup,
      DEFAULT_LIMITS,
      NOW,
    );
    shop.set({ ...mug, available: 3 });
    shop.remove('tent');
    const view = viewCart(cart, shop.lookup);
    expect(view.messages).toMatchObject([
      { type: 'warning', code: 'quantity_adjusted', path: '$.line_items[0]' },
      { type: 'error', code: 'out_of_stock', path: '$.line_items[1]' },
    ]);
  });
});
