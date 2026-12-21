import { afterEach, describe, expect, it } from 'vitest';
import { openSqliteStore, type SqliteStore } from '../../src/adapters/sqlite/store.ts';
import { createProcessLocks } from '../../src/adapters/system/index.ts';
import { CALIFORNIA, createHarness, OWNER, readyCheckout, sessionIdOf } from './harness.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe('process locks', () => {
  it('run tasks for one key in the order they were asked for', async () => {
    const locks = createProcessLocks();
    const log: string[] = [];
    const task = (name: string, pause: number) => async () => {
      log.push(`${name} start`);
      for (let step = 0; step < pause; step += 1) {
        await tick();
      }
      log.push(`${name} end`);
      return name;
    };

    const results = await Promise.all([
      locks.run('cart', task('slow', 3)),
      locks.run('cart', task('fast', 0)),
    ]);
    expect(results).toEqual(['slow', 'fast']);
    expect(log).toEqual(['slow start', 'slow end', 'fast start', 'fast end']);
  });

  it('let different keys run at the same time', async () => {
    const locks = createProcessLocks();
    const log: string[] = [];
    await Promise.all(
      ['a', 'b'].map((key) =>
        locks.run(key, async () => {
          log.push(`${key} start`);
          await tick();
          log.push(`${key} end`);
        }),
      ),
    );
    expect(log.slice(0, 2).sort()).toEqual(['a start', 'b start']);
  });

  it('carry on after a task fails', async () => {
    const locks = createProcessLocks();
    const failed = locks.run('cart', async () => {
      throw new Error('boom');
    });
    const next = locks.run('cart', async () => 'ok');
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});

describe('calls about the same cart at the same time', () => {
  let store: SqliteStore | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
  });

  it('never leave a payment link open for a total the checkout no longer has', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);

    const [updated, completion] = await Promise.all([
      harness.checkouts.update(OWNER, checkout.id, { fulfillmentOptionId: 'express' }),
      harness.checkouts.complete(OWNER, checkout.id),
    ]);

    const stored = await harness.deps.checkouts.get(OWNER, checkout.id);
    expect(stored?.selectedFulfillmentOptionId).toBe('express');
    expect(stored?.quotedTotal).toBe(updated.quotedTotal);
    // Whichever call ran second, what is stored is what it returned: a link, if
    // there is one, is for the express total.
    if (stored?.payment) {
      expect(stored.status).toBe('requires_escalation');
      expect(stored.payment.amount).toBe(updated.quotedTotal);
      expect(completion.checkout.payment?.sessionId).toBe(stored.payment.sessionId);
    } else {
      const sessionId = completion.checkout.payment?.url
        ? sessionIdOf(completion.checkout.payment.url)
        : undefined;
      expect(sessionId === undefined || !harness.payments.pay(sessionId)).toBe(true);
    }
  });

  it('never leave a canceled checkout payable', async () => {
    const harness = createHarness();
    const { checkout } = await readyCheckout(harness);

    const [canceled, completion] = await Promise.allSettled([
      harness.checkouts.cancel(OWNER, checkout.id),
      harness.checkouts.complete(OWNER, checkout.id),
    ]);
    expect(canceled.status).toBe('fulfilled');

    const stored = await harness.deps.checkouts.get(OWNER, checkout.id);
    expect(stored?.status).toBe('canceled');
    expect(stored?.payment).toBeUndefined();
    if (completion.status === 'fulfilled' && completion.value.checkout.payment) {
      expect(harness.payments.pay(sessionIdOf(completion.value.checkout.payment.url))).toBe(false);
    }
  });

  it('give one cart one checkout, in memory and in SQLite', async () => {
    store = openSqliteStore(':memory:');
    for (const harness of [
      createHarness(),
      createHarness({ carts: store.carts, checkouts: store.checkouts, orders: store.orders }),
    ]) {
      const { cart } = await harness.carts.updateItems(OWNER, undefined, [
        { variantId: 'mug', quantity: 2 },
      ]);
      const created = await Promise.all(
        [1, 2, 3].map(() => harness.checkouts.create(OWNER, cart.id, { destination: CALIFORNIA })),
      );
      expect(new Set(created.map((checkout) => checkout.id)).size).toBe(1);
    }
  });

  it('do not lose a cart change made while its order is being placed', async () => {
    const harness = createHarness();
    const { cart, checkout } = await readyCheckout(harness);
    const handoff = await harness.checkouts.complete(OWNER, checkout.id);
    harness.payments.pay(sessionIdOf(handoff.checkout.payment?.url));

    await Promise.all([
      harness.checkouts.get(OWNER, checkout.id),
      harness.carts.updateItems(OWNER, cart.id, [{ variantId: 'tent-2p', quantity: 1 }]),
    ]);

    const left = await harness.carts.get(OWNER, cart.id);
    expect(left.cart.lines.map((line) => [line.variantId, line.quantity])).toEqual([
      ['tent-2p', 1],
    ]);
  });
});
