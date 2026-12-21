import type { Hono } from 'hono';
import { HEADERS, page } from './html.ts';

/**
 * Where an external payment provider sends the buyer when they leave its page.
 * These pages carry no data and change nothing: whether the buyer paid is read
 * from the provider when the agent comes back, never from a redirect.
 */
export function registerReturnPages(app: Hono): void {
  app.get('/checkout/paid', (c) =>
    c.html(
      page(
        'Thank you',
        '<h1>Thank you</h1><p>You can close this page and return to your assistant, which will confirm the order.</p>',
      ),
      200,
      HEADERS,
    ),
  );

  app.get('/checkout/not-paid', (c) =>
    c.html(
      page(
        'Payment not completed',
        '<h1>Payment not completed</h1><p>Nothing was charged. Return to your assistant to try again or to change the order.</p>',
      ),
      200,
      HEADERS,
    ),
  );
}
