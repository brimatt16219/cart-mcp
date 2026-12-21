import { describe, expect, it } from 'vitest';
import { DomainError } from '../../src/domain/errors.ts';
import { CALIFORNIA, createHarness, OWNER } from './harness.ts';

describe('CartService', () => {
  it('creates a cart on the first update and reads it back', async () => {
    const { carts } = createHarness();
    const created = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 2 }]);
    expect(created.cart.id).toBe('cart_1');
    expect(created.cart.currency).toBe('USD');
    expect(created.messages).toEqual([]);

    const read = await carts.get(OWNER, 'cart_1');
    expect(read.view.lines).toMatchObject([{ title: 'Trail Mug', unitPrice: 1800, quantity: 2 }]);
    expect(read.view.totals.find((total) => total.type === 'subtotal')?.amount).toBe(3600);
    expect(read.checkoutId).toBeUndefined();
  });

  it('updates an existing cart in place', async () => {
    const { carts } = createHarness();
    const { cart } = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 2 }]);
    const updated = await carts.updateItems(OWNER, cart.id, [
      { variantId: 'tent-2p', quantity: 1 },
      { variantId: 'mug', quantity: 1 },
    ]);
    expect(updated.cart.id).toBe(cart.id);
    expect(updated.view.lines.map((line) => [line.title, line.quantity])).toEqual([
      ['Trail Mug', 1],
      ['Ridge Tent, 2 person', 1],
    ]);
  });

  it('returns the messages from the update', async () => {
    const { carts } = createHarness();
    const result = await carts.updateItems(OWNER, undefined, [
      { variantId: 'tent-3p', quantity: 1 },
      { variantId: 'nope', quantity: 1 },
      { variantId: 'tent-2p', quantity: 5 },
    ]);
    expect(result.messages.map((message) => message.code)).toEqual([
      'out_of_stock',
      'unknown_item',
      'quantity_adjusted',
    ]);
    expect(result.cart.lines).toEqual([{ variantId: 'tent-2p', quantity: 2, unitPrice: 24900 }]);
  });

  it('reports catalog changes when the cart is read later', async () => {
    const { carts, catalog } = createHarness();
    const { cart } = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 1 }]);
    catalog.setVariant('mug', { price: 2000 });
    const read = await carts.get(OWNER, cart.id);
    expect(read.view.lines[0]?.unitPrice).toBe(2000);
    expect(read.messages).toMatchObject([{ code: 'price_changed' }]);
  });

  it('does not let one principal see another principal’s cart', async () => {
    const { carts } = createHarness();
    const { cart } = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 1 }]);

    await expect(carts.get('mallory', cart.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      carts.updateItems('mallory', cart.id, [{ variantId: 'mug', quantity: 9 }]),
    ).rejects.toBeInstanceOf(DomainError);

    // The same message as for an ID that never existed.
    const stranger = await carts.get('mallory', cart.id).catch((error: Error) => error.message);
    const missing = await carts.get('mallory', 'cart_999').catch((error: Error) => error.message);
    expect(stranger).toBe(String(missing).replace('cart_999', cart.id));
  });

  it('points at the cart’s open checkout', async () => {
    const { carts, checkouts } = createHarness();
    const { cart } = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 1 }]);
    const checkout = await checkouts.create(OWNER, cart.id, { destination: CALIFORNIA });
    expect((await carts.get(OWNER, cart.id)).checkoutId).toBe(checkout.id);
  });

  it('records an audit entry for each change', async () => {
    const { carts, audit } = createHarness();
    const { cart } = await carts.updateItems(OWNER, undefined, [{ variantId: 'mug', quantity: 1 }]);
    await carts.updateItems(OWNER, cart.id, [{ variantId: 'mug', quantity: 2 }]);
    await carts.get(OWNER, cart.id);
    expect(audit.entries().map((entry) => [entry.principal, entry.action, entry.cartId])).toEqual([
      [OWNER, 'cart.create', cart.id],
      [OWNER, 'cart.update_items', cart.id],
    ]);
  });
});
