import type { Context, Hono } from 'hono';
import type { MockPaymentProvider, MockSessionDetails } from '../adapters/payment/mock.ts';
import { formatMoney } from '../domain/money.ts';
import type { TotalType } from '../domain/totals.ts';

/**
 * The page a buyer lands on from continue_url when payments are simulated.
 * It stands in for a provider's hosted checkout: it shows what is being paid
 * for and has a button that marks the session paid. No money moves.
 *
 * The session ID in the URL is the only credential, as it is with real
 * providers' hosted pages, which is why it carries 128 random bits.
 */

const SESSION_ID = /^pay_[A-Za-z0-9_-]{1,64}$/;

const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const LABELS: Readonly<Record<TotalType, string>> = {
  subtotal: 'Subtotal',
  items_discount: 'Item discounts',
  discount: 'Discount',
  fulfillment: 'Shipping',
  tax: 'Tax',
  fee: 'Fees',
  total: 'Total',
};

const STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; background: #f4f4f1; color: #1c1c1a; }
  main { max-width: 30rem; margin: 2rem auto; padding: 1.5rem; background: #fff; border-radius: 12px; }
  .notice { background: #fff4d6; border-radius: 8px; padding: .6rem .8rem; font-size: .9rem; }
  h1 { font-size: 1.4rem; margin: 1rem 0 .5rem; }
  table { width: 100%; border-collapse: collapse; margin: .5rem 0 1rem; }
  td { padding: .25rem 0; vertical-align: top; }
  td:last-child { text-align: right; white-space: nowrap; padding-left: 1rem; }
  tr.total td { border-top: 1px solid #ddd; font-weight: 600; padding-top: .5rem; }
  .actions { display: flex; gap: .75rem; margin-top: 1rem; }
  button { font: inherit; padding: .6rem 1.1rem; border-radius: 8px; border: 1px solid #1c1c1a; cursor: pointer; }
  button.pay { background: #1c1c1a; color: #fff; flex: 1; }
  button.cancel { background: #fff; }
  .muted { color: #666; font-size: .9rem; }
`;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="notice">Simulated payment page. No money moves and no card is needed.</p>
${body}
</main>
</body>
</html>`;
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
    return page(
      'Payment received',
      `<h1>Payment received</h1>${summary(session)}<p>Paid ${amount}. You can close this page and return to your assistant.</p>`,
    );
  }
  if (session.status !== 'open') {
    return page(
      'Payment link closed',
      '<h1>This payment link is no longer valid</h1><p>Nothing was charged. Ask your assistant for a new link.</p>',
    );
  }
  return page(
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
      page(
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
