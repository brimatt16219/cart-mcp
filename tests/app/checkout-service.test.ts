import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS } from '../../src/domain/limits.ts';
import {
  CALIFORNIA,
  createHarness,
  HOUR,
  MINUTE,
  OWNER,
  readyCheckout,
  sessionIdOf,
} from './harness.ts';

const codes = (checkout: { messages: readonly { code: string }[] }): string[] =>
  checkout.messages.map((message) => message.code);

describe('preparing a checkout', () => {
  it('starts incomplete and asks for a destination', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 2 },
    ]);
    const checkout = await harness.checkouts.create(OWNER, cart.id);
    expect(checkout).toMatchObject({ id: 'chk_1', status: 'incomplete', quotedTotal: 3600 });
    expect(checkout.messages).toMatchObject([
      { code: 'missing_destination', severity: 'requires_buyer_input' },
    ]);
    expect(checkout.expiresAt).toBe('2026-12-20T18:00:00.000Z');
  });

  it('offers fulfillment options once it has a destination, then becomes ready', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 2 },
    ]);
    const created = await harness.checkouts.create(OWNER, cart.id, {
      destination: { country: 'us', region: 'ca', postalCode: ' 94107 ' },
    });
    expect(created.destination).toEqual(CALIFORNIA);
    expect(created.fulfillmentOptions.map((option) => option.id)).toEqual(['standard', 'express']);
    expect(codes(created)).toEqual(['missing_fulfillment_option']);

    const ready = await harness.checkouts.update(OWNER, created.id, {
      fulfillmentOptionId: 'standard',
    });
    expect(ready.status).toBe('ready_for_complete');
    expect(ready.messages).toEqual([]);
    expect(ready.totals).toEqual([
      { type: 'subtotal', amount: 3600 },
      { type: 'fulfillment', amount: 500, displayText: 'Standard shipping' },
      { type: 'tax', amount: 306 },
      { type: 'total', amount: 4406 },
    ]);
  });

  it('selects the only fulfillment option without being asked', async () => {
    const harness = createHarness({
      fulfillment: {
        optionsFor: async () => [{ id: 'courier', title: 'Courier', amount: 900 }],
      },
    });
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 1 },
    ]);
    const checkout = await harness.checkouts.create(OWNER, cart.id, { destination: CALIFORNIA });
    expect(checkout.status).toBe('ready_for_complete');
    expect(checkout.selectedFulfillmentOptionId).toBe('courier');
  });

  it('says when the destination is not served', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 1 },
    ]);
    const checkout = await harness.checkouts.create(OWNER, cart.id, {
      destination: { country: 'AQ' },
    });
    expect(codes(checkout)).toEqual(['destination_not_served']);
  });

  it('keeps one open checkout per cart and refreshes it from the cart', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);

    await harness.carts.updateItems(OWNER, cart.id, [{ variantId: 'tent-2p', quantity: 1 }]);
    const refreshed = await harness.checkouts.create(OWNER, cart.id);

    expect(refreshed.id).toBe(checkout.id);
    expect(refreshed.lines.map((line) => line.title)).toEqual([
      'Trail Mug',
      'Ridge Tent, 2 person',
    ]);
    // Destination and selection carry over; the subtotal now earns free standard shipping.
    expect(refreshed.status).toBe('ready_for_complete');
    expect(refreshed.totals.find((total) => total.type === 'fulfillment')?.amount).toBe(0);
  });

  it('reports an empty cart', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'nope', quantity: 1 },
    ]);
    const checkout = await harness.checkouts.create(OWNER, cart.id, { destination: CALIFORNIA });
    expect(checkout.status).toBe('incomplete');
    expect(codes(checkout)).toContain('empty_cart');
  });

  it('refuses a cart that does not exist or belongs to someone else', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 1 },
    ]);
    await expect(harness.checkouts.create(OWNER, 'cart_404')).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(harness.checkouts.create('mallory', cart.id)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('discount codes', () => {
  it('applies valid codes, whatever their case', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const updated = await harness.checkouts.update(OWNER, checkout.id, {
      discountCodes: [' welcome10 ', 'WELCOME10'],
    });
    expect(updated.discountCodes).toEqual(['WELCOME10']);
    expect(updated.totals).toContainEqual({
      type: 'discount',
      amount: -360,
      displayText: 'WELCOME10',
    });
    expect(updated.quotedTotal).toBe(3600 - 360 + 500 + 275);
  });

  it('drops invalid codes with a warning and counts only unknown ones as attempts', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const updated = await harness.checkouts.update(OWNER, checkout.id, {
      discountCodes: ['NOPE', 'EXPIRED20', 'FREESHIP', 'SAVE5'],
    });
    expect(updated.discountCodes).toEqual(['SAVE5']);
    expect(codes(updated)).toEqual([
      'discount_code_invalid',
      'discount_code_invalid',
      'discount_code_invalid',
    ]);
    expect(updated.failedDiscountAttempts).toBe(1);
    expect(updated.status).toBe('ready_for_complete');
  });

  it('removes all codes when given an empty list', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    await harness.checkouts.update(OWNER, checkout.id, { discountCodes: ['WELCOME10'] });
    const cleared = await harness.checkouts.update(OWNER, checkout.id, { discountCodes: [] });
    expect(cleared.discountCodes).toEqual([]);
    expect(cleared.quotedTotal).toBe(4406);
  });

  it('stops accepting new codes after too many unknown ones, but keeps applied ones', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    await harness.checkouts.update(OWNER, checkout.id, { discountCodes: ['WELCOME10'] });

    for (let attempt = 0; attempt < DEFAULT_LIMITS.maxFailedDiscountAttempts; attempt += 1) {
      await harness.checkouts.update(OWNER, checkout.id, {
        discountCodes: ['WELCOME10', `GUESS${attempt}`],
      });
    }
    const blocked = await harness.checkouts.update(OWNER, checkout.id, {
      discountCodes: ['WELCOME10', 'SAVE5'],
    });
    expect(codes(blocked)).toEqual(['discount_attempts_exceeded']);
    expect(blocked.discountCodes).toEqual(['WELCOME10']);
    expect(blocked.failedDiscountAttempts).toBe(DEFAULT_LIMITS.maxFailedDiscountAttempts);
  });

  it('drops a code that stops being eligible without counting an attempt', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 2 },
    ]);
    const created = await harness.checkouts.create(OWNER, cart.id, {
      destination: CALIFORNIA,
      discountCodes: ['SAVE5'],
    });
    expect(created.discountCodes).toEqual(['SAVE5']);

    await harness.carts.updateItems(OWNER, cart.id, [{ variantId: 'mug', quantity: 1 }]);
    const refreshed = await harness.checkouts.create(OWNER, cart.id);
    expect(refreshed.discountCodes).toEqual([]);
    expect(codes(refreshed)).toContain('discount_code_invalid');
    expect(refreshed.failedDiscountAttempts).toBe(0);
  });
});

describe('completing a checkout', () => {
  it('does not start payment while something is missing', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 1 },
    ]);
    const checkout = await harness.checkouts.create(OWNER, cart.id);
    const result = await harness.checkouts.complete(OWNER, checkout.id);
    expect(result.outcome).toBe('not_ready');
    expect(result.checkout.status).toBe('incomplete');
    expect(result.checkout.payment).toBeUndefined();
  });

  it('hands off to a payment page for exactly the quoted total', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const result = await harness.checkouts.complete(OWNER, checkout.id);

    expect(result.outcome).toBe('handoff');
    expect(result.checkout.status).toBe('requires_escalation');
    expect(result.checkout.payment).toMatchObject({
      amount: 4406,
      expiresAt: '2026-12-20T12:30:00.000Z',
    });
    expect(result.checkout.payment?.url).toMatch(/^https:\/\/pay\.test\/pay\/pay_/);

    const session = harness.payments.describe(sessionIdOf(result.checkout.payment?.url));
    expect(session).toMatchObject({ status: 'open', amount: 4406, destinationCountry: 'US' });
  });

  it('reuses the payment session if the call is interrupted before it is saved', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);

    // The session is created at the provider, then storing the checkout fails.
    const store = harness.deps.checkouts;
    const save = store.save.bind(store);
    let failNext = false;
    store.save = async (value) => {
      if (failNext && value.status === 'requires_escalation') {
        failNext = false;
        throw new Error('store unavailable');
      }
      return save(value);
    };
    failNext = true;
    await expect(harness.checkouts.complete(OWNER, checkout.id)).rejects.toThrow(
      'store unavailable',
    );
    expect((await harness.checkouts.get(OWNER, checkout.id)).status).toBe('ready_for_complete');

    const retried = await harness.checkouts.complete(OWNER, checkout.id);
    expect(retried.outcome).toBe('handoff');
    expect(retried.checkout.paymentAttempts).toBe(1);
    // Paying the session from the interrupted call completes the checkout: it is the same one.
    harness.payments.pay(sessionIdOf(retried.checkout.payment?.url));
    expect((await harness.checkouts.complete(OWNER, checkout.id)).outcome).toBe('completed');
  });

  it('returns the same payment link when called again before the buyer pays', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const first = await harness.checkouts.complete(OWNER, checkout.id);
    const second = await harness.checkouts.complete(OWNER, checkout.id);

    expect(second.outcome).toBe('payment_pending');
    expect(second.checkout.payment?.url).toBe(first.checkout.payment?.url);
    expect(codes(second.checkout)).toEqual(['payment_pending']);
  });

  it('creates the order once the buyer has paid, and only once', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    expect(harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url))).toBe(true);

    const done = await harness.checkouts.complete(OWNER, checkout.id);
    expect(done.outcome).toBe('completed');
    expect(done.checkout).toMatchObject({ status: 'completed', orderId: 'ord_1' });
    expect(done.order).toMatchObject({
      id: 'ord_1',
      label: 'CM-0001',
      status: 'paid',
      total: 4406,
      checkoutId: checkout.id,
    });

    const again = await harness.checkouts.complete(OWNER, checkout.id);
    expect(again.outcome).toBe('completed');
    expect(again.order?.id).toBe('ord_1');
    expect(await harness.checkouts.getOrder(OWNER, 'ord_1')).toEqual(done.order);

    // The cart is emptied and no longer points at a checkout.
    const after = await harness.carts.get(OWNER, cart.id);
    expect(after.cart.lines).toEqual([]);
    expect(after.checkoutId).toBeUndefined();
  });

  it('settles the payment from get_checkout too, for hosts that poll', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);

    const pending = await harness.checkouts.get(OWNER, checkout.id);
    expect(pending.status).toBe('requires_escalation');
    expect(codes(pending)).toEqual(['payment_pending']);

    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));
    const done = await harness.checkouts.get(OWNER, checkout.id);
    expect(done).toMatchObject({ status: 'completed', orderId: 'ord_1' });
  });

  it('resumes order creation if the process stopped after payment was confirmed', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    // Simulate a crash between confirming payment and writing the order.
    await harness.deps.checkouts.save({
      ...handoff.checkout,
      status: 'complete_in_progress',
    });
    const done = await harness.checkouts.get(OWNER, checkout.id);
    expect(done).toMatchObject({ status: 'completed', orderId: 'ord_1' });
  });

  it('stops when the total changed since the buyer last saw it', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    harness.catalog.setVariant('mug', { price: 2000 });

    const changed = await harness.checkouts.complete(OWNER, checkout.id);
    expect(changed.outcome).toBe('changed');
    expect(changed.checkout.status).toBe('ready_for_complete');
    expect(changed.checkout.payment).toBeUndefined();
    expect(changed.checkout.quotedTotal).toBe(4000 + 500 + 340);
    expect(codes(changed.checkout)).toEqual(['price_changed', 'total_changed']);

    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    expect(handoff.outcome).toBe('handoff');
    expect(handoff.checkout.payment?.amount).toBe(4840);
  });

  it('drops a line that sold out, and makes the buyer look again', async () => {
    const harness = createHarness();
    const { cart } = await harness.carts.updateItems(OWNER, undefined, [
      { variantId: 'mug', quantity: 1 },
      { variantId: 'tent-2p', quantity: 1 },
    ]);
    const created = await harness.checkouts.create(OWNER, cart.id, { destination: CALIFORNIA });
    await harness.checkouts.update(OWNER, created.id, { fulfillmentOptionId: 'express' });

    harness.catalog.setVariant('tent-2p', { available: 0 });
    const changed = await harness.checkouts.complete(OWNER, created.id);
    expect(changed.outcome).toBe('changed');
    expect(changed.checkout.lines.map((line) => line.title)).toEqual(['Trail Mug']);
    expect(codes(changed.checkout)).toEqual(['out_of_stock', 'total_changed']);
  });

  it('does not let another principal read, change, pay for or cancel it', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const attempts = [
      harness.checkouts.get('mallory', checkout.id),
      harness.checkouts.update('mallory', checkout.id, { discountCodes: ['WELCOME10'] }),
      harness.checkouts.complete('mallory', checkout.id),
      harness.checkouts.cancel('mallory', checkout.id),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toMatchObject({ code: 'not_found' });
    }
    const untouched = await harness.checkouts.get(OWNER, checkout.id);
    expect(untouched.status).toBe('ready_for_complete');
    expect(untouched.discountCodes).toEqual([]);
  });

  it('does not let another principal read the order', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));
    await harness.checkouts.complete(OWNER, checkout.id);
    await expect(harness.checkouts.getOrder('mallory', 'ord_1')).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('changing a checkout during the hand-off', () => {
  it('closes the payment link when the checkout is updated', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    const sessionId = sessionIdOf(handoff.checkout.payment?.url);

    const updated = await harness.checkouts.update(OWNER, checkout.id, {
      fulfillmentOptionId: 'express',
    });
    expect(updated.status).toBe('ready_for_complete');
    expect(updated.payment).toBeUndefined();
    expect(updated.quotedTotal).toBe(3600 + 1500 + 306);

    // The old link can no longer be paid.
    expect(harness.payments.describe(sessionId)?.status).toBe('expired');
    expect(harness.payments.pay(sessionId)).toBe(false);

    const next = await harness.checkouts.complete(OWNER, checkout.id);
    expect(next.outcome).toBe('handoff');
    expect(next.checkout.payment?.amount).toBe(5406);
    expect(next.checkout.payment?.url).not.toBe(handoff.checkout.payment?.url);
  });

  it('refuses a change if the buyer has already paid', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));

    await expect(
      harness.checkouts.update(OWNER, checkout.id, { fulfillmentOptionId: 'express' }),
    ).rejects.toMatchObject({ code: 'invalid_state', message: expect.stringMatching(/ord_1/) });
    await expect(harness.checkouts.cancel(OWNER, checkout.id)).rejects.toMatchObject({
      code: 'invalid_state',
    });
    expect(await harness.checkouts.get(OWNER, checkout.id)).toMatchObject({
      status: 'completed',
      quotedTotal: 4406,
    });
  });

  it('returns the paid checkout if create_checkout is called after payment', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));

    const result = await harness.checkouts.create(OWNER, cart.id);
    expect(result).toMatchObject({ id: checkout.id, status: 'completed', orderId: 'ord_1' });
  });

  it('offers a new link after the buyer cancels on the payment page', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.cancel(sessionIdOf(handoff.checkout.payment?.url));

    const reopened = await harness.checkouts.get(OWNER, checkout.id);
    expect(reopened.status).toBe('ready_for_complete');
    expect(codes(reopened)).toEqual(['payment_expired']);

    const next = await harness.checkouts.complete(OWNER, checkout.id);
    expect(next.outcome).toBe('handoff');
    expect(next.checkout.payment?.url).not.toBe(handoff.checkout.payment?.url);
  });
});

describe('expiry and cancellation', () => {
  it('reopens the checkout when the payment link expires unpaid', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);

    harness.clock.advance(31 * MINUTE);
    expect(harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url))).toBe(false);

    const reopened = await harness.checkouts.get(OWNER, checkout.id);
    expect(reopened.status).toBe('ready_for_complete');
    expect(codes(reopened)).toEqual(['payment_expired']);
  });

  it('never lets a payment link outlive the checkout', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    harness.clock.advance(6 * HOUR - 10 * MINUTE);
    await harness.checkouts.get(OWNER, checkout.id);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    expect(handoff.checkout.payment?.expiresAt).toBe(checkout.expiresAt);
  });

  it('cancels a checkout whose time is up', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);
    harness.clock.advance(6 * HOUR);

    const expired = await harness.checkouts.get(OWNER, checkout.id);
    expect(expired.status).toBe('canceled');
    await expect(harness.checkouts.complete(OWNER, checkout.id)).rejects.toMatchObject({
      code: 'invalid_state',
    });

    // The cart is untouched, and a new checkout can be started from it.
    const fresh = await harness.checkouts.create(OWNER, cart.id);
    expect(fresh.id).not.toBe(checkout.id);
    expect(fresh.lines).toHaveLength(1);
  });

  it('cancels on request, closes the payment link, and is idempotent', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    const sessionId = sessionIdOf(handoff.checkout.payment?.url);

    const canceled = await harness.checkouts.cancel(OWNER, checkout.id);
    expect(canceled.status).toBe('canceled');
    expect(harness.payments.pay(sessionId)).toBe(false);
    expect((await harness.checkouts.cancel(OWNER, checkout.id)).status).toBe('canceled');

    await expect(
      harness.checkouts.update(OWNER, checkout.id, { discountCodes: [] }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    expect((await harness.carts.get(OWNER, cart.id)).cart.lines).toHaveLength(1);
  });
});

describe('audit log', () => {
  it('records the checkout from creation to order', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));
    await harness.checkouts.complete(OWNER, checkout.id);

    const entries = harness.audit.entries().filter((entry) => entry.checkoutId === checkout.id);
    expect(entries.map((entry) => [entry.action, entry.status, entry.total])).toEqual([
      ['checkout.create', 'incomplete', 3906],
      ['checkout.update', 'ready_for_complete', 4406],
      ['checkout.payment_started', 'requires_escalation', 4406],
      ['checkout.completed', 'completed', 4406],
    ]);
    expect(entries.every((entry) => entry.principal === OWNER)).toBe(true);
  });
});
