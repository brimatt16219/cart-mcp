import type { Context, Hono } from 'hono';
import type { MockPaymentProvider, MockSessionDetails } from '../adapters/payment/mock.ts';
import { formatMoney } from '../domain/money.ts';
import type { TotalType } from '../domain/totals.ts';
import { escapeHtml, HEADERS, page } from './html.ts';

/**
 * The page a buyer lands on from continue_url when payments are simulated.
 * It stands in for a provider's hosted checkout: it shows what is being paid
 * for and has a button that marks the session paid. No money moves.
 *
 * The session ID in the URL is the only credential, as it is with real
 * providers' hosted pages, which is why it carries 128 random bits.
 */

const SESSION_ID = /^pay_[A-Za-z0-9_-]{1,64}$/;

const LABELS: Readonly<Record<TotalType, string>> = {
  subtotal: 'Subtotal',
  items_discount: 'Item discounts',
  discount: 'Discount',
  fulfillment: 'Shipping',
  tax: 'Tax',
  fee: 'Fees',
  total: 'Total',
};

const NOTICE =
  '<p class="notice">Simulated payment page. No money moves and no card is needed.</p>';

function simulated(title: string, body: string): string {
  return page(title, `${NOTICE}\n${body}`);
}

function summary(session: MockSessionDetails): string {
  const money = (amount: number) => escapeHtml(formatMoney(amount, session.currency));
  const lines = session.lines
    .map(
      (line) =>
        `<tr><td>${line.quantity} &times; ${escapeHtml(line.title)}</td><td>${money(line.unitPrice * line.quantity)}</td></tr>`,
    )
    .join('');
  const totals = session.totals
    .map((total) => {
      const label = total.displayText
        ? `${LABELS[total.type]} (${escapeHtml(total.displayText)})`
        : LABELS[total.type];
      return `<tr${total.type === 'total' ? ' class="total"' : ''}><td>${label}</td><td>${money(total.amount)}</td></tr>`;
    })
    .join('');
  return `<table>${lines}${totals}</table>
<p class="muted">Ships to ${escapeHtml(session.destinationCountry)}. A real payment page collects the delivery address and payment method here.</p>`;
}

function render(session: MockSessionDetails): string {
  const amount = escapeHtml(formatMoney(session.amount, session.currency));
  if (session.status === 'paid') {
    return simulated(
      'Payment received',
      `<h1>Payment received</h1>${summary(session)}<p>Paid ${amount}. You can close this page and return to your assistant.</p>`,
    );
  }
  if (session.status !== 'open') {
    return simulated(
      'Payment link closed',
      '<h1>This payment link is no longer valid</h1><p>Nothing was charged. Ask your assistant for a new link.</p>',
    );
  }
  return simulated(
    `Pay ${formatMoney(session.amount, session.currency)}`,
    `<h1>Pay ${amount}</h1>${summary(session)}
<div class="actions">
<form method="post" action="/pay/${session.id}/pay"><button class="pay" type="submit">Pay ${amount}</button></form>
<form method="post" action="/pay/${session.id}/cancel"><button class="cancel" type="submit">Cancel</button></form>
</div>`,
  );
}

/** Adds the simulated payment page to an app. */
export function registerPaymentPage(app: Hono, payments: MockPaymentProvider): void {
  const notFound = (c: Context) =>
    c.html(
      simulated(
        'Payment link not found',
        '<h1>Payment link not found</h1><p>Check the link and try again.</p>',
      ),
      404,
      HEADERS,
    );

  const sessionId = (c: Context): string | undefined => {
    const value = c.req.param('id');
    return value !== undefined && SESSION_ID.test(value) ? value : undefined;
  };

  app.get('/pay/:id', (c) => {
    const id = sessionId(c);
    const session = id ? payments.describe(id) : undefined;
    return session ? c.html(render(session), 200, HEADERS) : notFound(c);
  });

  app.post('/pay/:id/pay', (c) => {
    const id = sessionId(c);
    if (!id || !payments.describe(id)) {
      return notFound(c);
    }
    payments.pay(id);
    return c.redirect(`/pay/${id}`, 303);
  });

  app.post('/pay/:id/cancel', (c) => {
    const id = sessionId(c);
    if (!id || !payments.describe(id)) {
      return notFound(c);
    }
    payments.cancel(id);
    return c.redirect(`/pay/${id}`, 303);
  });
}
