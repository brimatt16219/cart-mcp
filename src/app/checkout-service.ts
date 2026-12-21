import {
  type Checkout,
  cancel,
  completeWithOrder,
  confirmPayment,
  evaluate,
  isExpired,
  isTerminal,
  type LineInput,
  resolveLines,
  revise,
  startPayment,
  voidPayment,
} from '../domain/checkout.ts';
import { DomainError } from '../domain/errors.ts';
import { infoMessage, type Message, warningMessage } from '../domain/messages.ts';
import type { Minor } from '../domain/money.ts';
import { type Order, orderFromCheckout } from '../domain/order.ts';
import {
  type Destination,
  type DiscountRule,
  discountIneligibility,
  merchandiseSubtotal,
  normalizeDiscountCode,
} from '../domain/pricing.ts';
import { cartLock, type Dependencies, lookupFor, recordAudit } from './dependencies.ts';

export interface CheckoutPatch {
  readonly destination?: Destination;
  readonly fulfillmentOptionId?: string;
  /** Replaces the list of codes. */
  readonly discountCodes?: readonly string[];
}

export type CompletionOutcome =
  /** A payment session was just opened; the buyer has to pay at checkout.payment.url. */
  | 'handoff'
  /** A payment session is already open and unpaid. */
  | 'payment_pending'
  /** Paid; the order exists. */
  | 'completed'
  /** Something is still missing. See the checkout's messages. */
  | 'not_ready'
  /** The checkout changed since it was last shown, so payment was not started. */
  | 'changed';

export interface CompletionResult {
  readonly checkout: Checkout;
  readonly outcome: CompletionOutcome;
  readonly order?: Order;
}

export interface CheckoutService {
  /** Turns a cart into a checkout, or refreshes the cart's open checkout from the cart. */
  create(
    owner: string,
    cartId: string,
    patch?: Pick<CheckoutPatch, 'destination' | 'discountCodes'>,
  ): Promise<Checkout>;
  /** Current state. Settles a pending payment and re-prices an open checkout. */
  get(owner: string, checkoutId: string): Promise<Checkout>;
  update(owner: string, checkoutId: string, patch: CheckoutPatch): Promise<Checkout>;
  /** Starts the payment hand-off, or finishes it when the buyer has paid. */
  complete(owner: string, checkoutId: string): Promise<CompletionResult>;
  cancel(owner: string, checkoutId: string): Promise<Checkout>;
  getOrder(owner: string, orderId: string): Promise<Order>;
}

interface Inputs {
  readonly lineInputs: readonly LineInput[];
  readonly destination?: Destination;
  readonly selectedFulfillmentOptionId?: string;
  readonly discountCodes: readonly string[];
  /** True when the caller supplied the codes in this call, so bad ones count as attempts. */
  readonly codesSubmitted: boolean;
}

interface Settled {
  readonly checkout: Checkout;
  /** Something worth telling the caller once, not stored with the checkout. */
  readonly note?: Message;
}

interface Current extends Settled {
  /**
   * The total in the last response the caller received, read before this call
   * re-priced anything. Payment may only start for a checkout at this total.
   */
  readonly shownTotal: Minor;
}

function withNote(settled: Settled): Checkout {
  return settled.note
    ? { ...settled.checkout, messages: [...settled.checkout.messages, settled.note] }
    : settled.checkout;
}

function normalizeDestination(destination: Destination): Destination {
  return {
    country: destination.country.trim().toUpperCase(),
    ...(destination.region?.trim() ? { region: destination.region.trim().toUpperCase() } : {}),
    ...(destination.postalCode?.trim() ? { postalCode: destination.postalCode.trim() } : {}),
  };
}

export function createCheckoutService(deps: Dependencies): CheckoutService {
  const now = (): string => deps.clock.now();
  const after = (ms: number): string => new Date(Date.parse(now()) + ms).toISOString();

  function storedInputs(checkout: Checkout): Inputs {
    return {
      lineInputs: checkout.lines,
      ...(checkout.destination ? { destination: checkout.destination } : {}),
      ...(checkout.selectedFulfillmentOptionId
        ? { selectedFulfillmentOptionId: checkout.selectedFulfillmentOptionId }
        : {}),
      discountCodes: checkout.discountCodes,
      codesSubmitted: false,
    };
  }

  /**
   * Re-prices a checkout that is still being prepared against the catalog,
   * shipping rates, tax and discount rules as they are now, and stores it.
   */
  async function reevaluate(checkout: Checkout, inputs: Inputs): Promise<{ checkout: Checkout }> {
    const lookup = await lookupFor(
      deps.catalog,
      inputs.lineInputs.map((line) => line.variantId),
    );
    const resolved = resolveLines(
      inputs.lineInputs,
      lookup,
      deps.settings.limits,
      checkout.currency,
    );
    const subtotal = merchandiseSubtotal(resolved.lines);

    const options = inputs.destination
      ? await deps.fulfillment.optionsFor(inputs.destination, {
          subtotal,
          currency: checkout.currency,
        })
      : [];
    // Keep the selection if it is still offered; with a single option there is nothing to choose.
    const selected =
      options.find((option) => option.id === inputs.selectedFulfillmentOptionId)?.id ??
      (options.length === 1 ? options[0]?.id : undefined);
    const taxRateBps = inputs.destination ? await deps.tax.rateFor(inputs.destination) : undefined;

    const notices: Message[] = [...resolved.messages];
    let codes = [...new Set(inputs.discountCodes.map(normalizeDiscountCode))].filter(
      (code) => code.length > 0,
    );
    let failedAttempts = checkout.failedDiscountAttempts;
    if (
      inputs.codesSubmitted &&
      failedAttempts >= deps.settings.limits.maxFailedDiscountAttempts &&
      codes.some((code) => !checkout.discountCodes.includes(code))
    ) {
      notices.push(
        warningMessage(
          'discount_attempts_exceeded',
          'Too many invalid discount codes were tried on this checkout. No further codes are accepted.',
          '$.discount_codes',
        ),
      );
      codes = codes.filter((code) => checkout.discountCodes.includes(code));
    }

    const rules: DiscountRule[] = [];
    for (const code of codes) {
      const rule = await deps.discounts.find(code);
      const reason = rule ? discountIneligibility(rule, subtotal, now()) : 'it is not a valid code';
      if (!rule || reason) {
        notices.push(
          warningMessage(
            'discount_code_invalid',
            `Discount code ${code} was not applied: ${reason}.`,
            '$.discount_codes',
          ),
        );
        // Only unknown codes count as attempts: they are what guessing looks like.
        if (!rule && inputs.codesSubmitted) {
          failedAttempts += 1;
        }
        continue;
      }
      rules.push(rule);
    }

    const evaluation = evaluate({
      lines: resolved.lines,
      ...(inputs.destination ? { destination: inputs.destination } : {}),
      fulfillmentOptions: options,
      ...(selected ? { selectedFulfillmentOptionId: selected } : {}),
      discounts: rules,
      ...(taxRateBps !== undefined ? { taxRateBps } : {}),
    });

    const revised = revise(
      checkout,
      {
        lines: resolved.lines,
        ...(inputs.destination ? { destination: inputs.destination } : {}),
        fulfillmentOptions: options,
        ...(selected ? { selectedFulfillmentOptionId: selected } : {}),
        discountCodes: rules.map((rule) => rule.code),
        failedDiscountAttempts: failedAttempts,
      },
      evaluation,
      notices,
      now(),
    );
    await deps.checkouts.save(revised);
    return { checkout: revised };
  }

  /** Writes the order for a checkout whose payment is confirmed. Safe to repeat. */
  async function finalize(checkout: Checkout): Promise<Checkout> {
    const order = await deps.orders.insertIfAbsent(
      orderFromCheckout(checkout, {
        id: deps.ids.next('ord'),
        label: deps.ids.orderLabel(),
        now: now(),
      }),
    );
    const done = completeWithOrder(checkout, order.id, now());
    await deps.checkouts.save(done);

    // Take what was bought out of the cart. Anything added since the checkout was
    // last refreshed was not part of the order, so it stays. This is the last step
    // and runs once: a completed checkout is never finalized again.
    const cart = await deps.carts.get(checkout.owner, checkout.cartId);
    if (cart) {
      const bought = new Map(checkout.lines.map((line) => [line.variantId, line.quantity]));
      const lines = cart.lines.flatMap((line) => {
        const left = line.quantity - (bought.get(line.variantId) ?? 0);
        return left > 0 ? [{ ...line, quantity: left }] : [];
      });
      await deps.carts.save({ ...cart, lines, updatedAt: now() });
    }
    await recordAudit(deps, checkout.owner, 'checkout.completed', {
      cartId: checkout.cartId,
      checkoutId: checkout.id,
      orderId: order.id,
      status: done.status,
      total: order.total,
    });
    return done;
  }

  /**
   * Brings a checkout with a payment session up to date with the provider:
   * paid becomes an order, still open stays as it is, and expired or canceled
   * returns the checkout to preparation.
   */
  async function settle(checkout: Checkout): Promise<Settled> {
    if (checkout.status === 'complete_in_progress') {
      return { checkout: await finalize(checkout) };
    }
    if (checkout.status !== 'requires_escalation' || !checkout.payment) {
      return { checkout };
    }

    const session = await deps.payments.getSession(checkout.payment.sessionId);
    if (session?.status === 'paid') {
      const confirmed = confirmPayment(checkout, session.amount, now());
      await deps.checkouts.save(confirmed);
      return { checkout: await finalize(confirmed) };
    }
    if (session?.status === 'open') {
      return {
        checkout,
        note: infoMessage(
          'payment_pending',
          'Payment has not been made yet. Give the buyer continue_url, then call get_checkout.',
        ),
      };
    }

    const reopened = await reevaluate(voidPayment(checkout, now()), storedInputs(checkout));
    return {
      checkout: reopened.checkout,
      note: warningMessage(
        'payment_expired',
        'The payment link expired or was canceled before it was paid. Call complete_checkout for a new one.',
      ),
    };
  }

  async function load(owner: string, checkoutId: string): Promise<Checkout> {
    const found = await deps.checkouts.get(owner, checkoutId);
    if (!found) {
      throw new DomainError(
        'not_found',
        `No checkout has the ID "${checkoutId}". Create one with create_checkout.`,
      );
    }
    return found;
  }

  /**
   * Runs a task on a checkout while holding its cart's lock, so that two calls
   * about the same cart or checkout cannot interleave. The task loads the
   * checkout again itself: what was read to find the lock may be out of date.
   */
  async function locked<T>(owner: string, checkoutId: string, task: () => Promise<T>): Promise<T> {
    const { cartId } = await load(owner, checkoutId);
    return deps.locks.run(cartLock(owner, cartId), task);
  }

  /** Loads a checkout, settles any payment, and cancels it if its time is up. */
  async function current(owner: string, checkoutId: string): Promise<Current> {
    const found = await load(owner, checkoutId);
    const shownTotal = found.quotedTotal;
    const settled = await settle(found);
    if (!isExpired(settled.checkout, now())) {
      return { ...settled, shownTotal };
    }

    let checkout = settled.checkout;
    if (checkout.status === 'requires_escalation' && checkout.payment) {
      // Close the session, then read it again: the checkout is only canceled once
      // the provider confirms that the session can no longer be paid.
      await deps.payments.expireSession(checkout.payment.sessionId);
      const after = await settle(checkout);
      if (after.checkout.status === 'requires_escalation' || isTerminal(after.checkout.status)) {
        // Paid at the last moment, or a payment is still being processed.
        return { ...after, shownTotal };
      }
      checkout = after.checkout;
    }
    const expired = cancel(checkout, now());
    await deps.checkouts.save(expired);
    await recordAudit(deps, owner, 'checkout.expired', {
      checkoutId: expired.id,
      status: expired.status,
    });
    return { checkout: expired, shownTotal };
  }

  /**
   * Makes a checkout editable: an open, unpaid payment session is closed first.
   * If the buyer turns out to have paid, the completed checkout comes back
   * instead and the caller must not change it.
   */
  async function release(checkout: Checkout): Promise<Checkout> {
    if (checkout.status !== 'requires_escalation' || !checkout.payment) {
      return checkout;
    }
    await deps.payments.expireSession(checkout.payment.sessionId);
    // Read the session again: a payment may have landed just before it was closed.
    const after = (await settle(checkout)).checkout;
    if (after.status === 'requires_escalation') {
      // The provider would not close the session, so a payment is on its way.
      // Dropping the session now could take the buyer's money and lose the order.
      throw new DomainError(
        'invalid_state',
        'A payment for this checkout is being processed and can no longer be withdrawn. Call get_checkout to see whether it went through.',
      );
    }
    return after;
  }

  function assertEditable(checkout: Checkout): void {
    if (checkout.status === 'completed') {
      throw new DomainError(
        'invalid_state',
        `This checkout is already paid (order ${checkout.orderId}). Start a new cart for further purchases.`,
      );
    }
    if (checkout.status === 'canceled') {
      throw new DomainError(
        'invalid_state',
        'This checkout was canceled or has expired. Call create_checkout to start again from the cart.',
      );
    }
  }

  async function create(
    owner: string,
    cartId: string,
    patch: Pick<CheckoutPatch, 'destination' | 'discountCodes'>,
  ): Promise<Checkout> {
    const cart = await deps.carts.get(owner, cartId);
    if (!cart) {
      throw new DomainError(
        'not_found',
        `No cart has the ID "${cartId}". Build one with update_cart_items first.`,
      );
    }

    const open = await deps.checkouts.findOpenByCart(owner, cartId);
    const existing = open ? await release((await current(owner, open.id)).checkout) : undefined;
    if (existing?.status === 'completed') {
      return existing;
    }

    const createdAt = now();
    const base: Checkout =
      existing && !isTerminal(existing.status)
        ? existing
        : {
            id: deps.ids.next('chk'),
            owner,
            cartId,
            currency: cart.currency,
            status: 'incomplete',
            lines: [],
            fulfillmentOptions: [],
            discountCodes: [],
            failedDiscountAttempts: 0,
            totals: [
              { type: 'subtotal', amount: 0 },
              { type: 'total', amount: 0 },
            ],
            quotedTotal: 0,
            messages: [],
            paymentAttempts: 0,
            expiresAt: after(deps.settings.checkoutTtlMs),
            createdAt,
            updatedAt: createdAt,
          };

    const destination = patch.destination
      ? normalizeDestination(patch.destination)
      : base.destination;
    const { checkout } = await reevaluate(base, {
      lineInputs: cart.lines,
      ...(destination ? { destination } : {}),
      ...(base.selectedFulfillmentOptionId
        ? { selectedFulfillmentOptionId: base.selectedFulfillmentOptionId }
        : {}),
      discountCodes: patch.discountCodes ?? base.discountCodes,
      codesSubmitted: patch.discountCodes !== undefined,
    });
    await recordAudit(deps, owner, base === existing ? 'checkout.refresh' : 'checkout.create', {
      cartId,
      checkoutId: checkout.id,
      status: checkout.status,
      total: checkout.quotedTotal,
    });
    return checkout;
  }

  async function get(owner: string, checkoutId: string): Promise<Checkout> {
    const settled = await current(owner, checkoutId);
    const { status } = settled.checkout;
    if (status !== 'incomplete' && status !== 'ready_for_complete') {
      return withNote(settled);
    }
    const { checkout } = await reevaluate(settled.checkout, storedInputs(settled.checkout));
    return withNote({ ...settled, checkout });
  }

  async function update(
    owner: string,
    checkoutId: string,
    patch: CheckoutPatch,
  ): Promise<Checkout> {
    const checkout = await release((await current(owner, checkoutId)).checkout);
    assertEditable(checkout);

    const destination = patch.destination
      ? normalizeDestination(patch.destination)
      : checkout.destination;
    const selected = patch.fulfillmentOptionId ?? checkout.selectedFulfillmentOptionId;
    const { checkout: updated } = await reevaluate(checkout, {
      lineInputs: checkout.lines,
      ...(destination ? { destination } : {}),
      ...(selected ? { selectedFulfillmentOptionId: selected } : {}),
      discountCodes: patch.discountCodes ?? checkout.discountCodes,
      codesSubmitted: patch.discountCodes !== undefined,
    });
    await recordAudit(deps, owner, 'checkout.update', {
      checkoutId,
      status: updated.status,
      total: updated.quotedTotal,
    });
    return updated;
  }

  async function complete(owner: string, checkoutId: string): Promise<CompletionResult> {
    const settled = await current(owner, checkoutId);
    const before = settled.checkout;

    if (before.status === 'completed') {
      const order = before.orderId ? await deps.orders.get(owner, before.orderId) : undefined;
      return { checkout: before, outcome: 'completed', ...(order ? { order } : {}) };
    }
    if (before.status === 'requires_escalation' || before.status === 'complete_in_progress') {
      return { checkout: withNote(settled), outcome: 'payment_pending' };
    }
    assertEditable(before);

    const { checkout: fresh } = await reevaluate(before, storedInputs(before));
    if (fresh.status !== 'ready_for_complete' || !fresh.destination) {
      return { checkout: fresh, outcome: 'not_ready' };
    }
    // Payment only starts for a checkout the caller has already seen in this exact
    // state. The comparison is with the total as it was stored when this call
    // began: settling a dead payment link re-prices the checkout, and nobody has
    // been shown that new total yet.
    if (before.status !== 'ready_for_complete' || fresh.quotedTotal !== settled.shownTotal) {
      return {
        checkout: withNote({
          checkout: withNote({ checkout: fresh, ...(settled.note ? { note: settled.note } : {}) }),
          note: warningMessage(
            'total_changed',
            'The checkout changed since it was last shown. Show the buyer the current total, then call complete_checkout again.',
            '$.totals',
          ),
        }),
        outcome: 'changed',
      };
    }

    const paymentExpiry = [after(deps.settings.paymentTtlMs), fresh.expiresAt].sort()[0];
    const destinationCountry = fresh.destination.country;
    const openSession = (attempt: number) =>
      deps.payments.createSession({
        checkoutId: fresh.id,
        amount: fresh.quotedTotal,
        currency: fresh.currency,
        lines: fresh.lines.map((line) => ({
          title: line.title,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
        })),
        totals: fresh.totals,
        destinationCountry,
        expiresAt: paymentExpiry ?? fresh.expiresAt,
        // Names this attempt at this amount. If saving the checkout fails after the
        // session is created, the retry gets the same session back instead of a second one.
        idempotencyKey: `${fresh.id}:${attempt}:${fresh.quotedTotal}`,
      });

    let attempt = fresh.paymentAttempts + 1;
    let session = await openSession(attempt);
    if (session.status !== 'open') {
      // A leftover from an interrupted earlier call that can no longer be paid.
      attempt += 1;
      session = await openSession(attempt);
    }
    const escalated = startPayment(
      fresh,
      {
        sessionId: session.id,
        url: session.url,
        amount: session.amount,
        expiresAt: session.expiresAt,
        attempt,
      },
      now(),
    );
    await deps.checkouts.save(escalated);
    await recordAudit(deps, owner, 'checkout.payment_started', {
      checkoutId,
      status: escalated.status,
      total: escalated.quotedTotal,
      detail: `${deps.payments.id}:${session.id}`,
    });
    return { checkout: escalated, outcome: 'handoff' };
  }

  async function cancelCheckout(owner: string, checkoutId: string): Promise<Checkout> {
    const checkout = await release((await current(owner, checkoutId)).checkout);
    if (checkout.status === 'completed') {
      throw new DomainError(
        'invalid_state',
        `This checkout is already paid (order ${checkout.orderId}) and cannot be canceled here.`,
      );
    }
    const canceled = cancel(checkout, now());
    if (canceled !== checkout) {
      await deps.checkouts.save(canceled);
      await recordAudit(deps, owner, 'checkout.cancel', {
        checkoutId,
        status: canceled.status,
      });
    }
    return canceled;
  }

  // Everything that changes a checkout runs under its cart's lock.
  return {
    create: (owner, cartId, patch = {}) =>
      deps.locks.run(cartLock(owner, cartId), () => create(owner, cartId, patch)),
    get: (owner, checkoutId) => locked(owner, checkoutId, () => get(owner, checkoutId)),
    update: (owner, checkoutId, patch) =>
      locked(owner, checkoutId, () => update(owner, checkoutId, patch)),
    complete: (owner, checkoutId) => locked(owner, checkoutId, () => complete(owner, checkoutId)),
    cancel: (owner, checkoutId) =>
      locked(owner, checkoutId, () => cancelCheckout(owner, checkoutId)),

    async getOrder(owner, orderId) {
      const order = await deps.orders.get(owner, orderId);
      if (!order) {
        throw new DomainError(
          'not_found',
          `No order has the ID "${orderId}". Order IDs come from a completed checkout.`,
        );
      }
      return order;
    },
  };
}
