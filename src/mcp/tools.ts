import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
  type McpServer,
} from '@modelcontextprotocol/server';
import * as z from 'zod';
import type { Checkout } from '../domain/checkout.ts';
import { DomainError } from '../domain/errors.ts';
import { formatMoney } from '../domain/money.ts';
import type { Services } from '../runtime.ts';
import {
  cartText,
  checkoutText,
  orderText,
  presentCart,
  presentCheckout,
  presentOrder,
  presentProduct,
  presentSearch,
  productText,
  searchText,
} from './presenters.ts';
import {
  cartSchema,
  checkoutSchema,
  orderSchema,
  productSchema,
  searchResultSchema,
} from './schemas.ts';

export interface ToolContext {
  readonly services: Services;
  /** Who owns the carts and checkouts this server instance works with. */
  readonly principal: string;
}

const id = (what: string) => z.string().min(1).max(128).describe(what);

const destinationInput = z
  .object({
    country: z
      .string()
      .length(2)
      .describe('ISO 3166-1 alpha-2 country code, for example "US" or "DE".'),
    region: z
      .string()
      .max(16)
      .optional()
      .describe('State or province code where tax depends on it, for example "CA".'),
    postal_code: z.string().max(16).optional(),
  })
  .describe('Where the order ships. Country, region and postal code only: never a street address.');

const discountCodesInput = z
  .array(z.string().min(1).max(40))
  .max(5)
  .describe('Codes the buyer supplied. Never guess codes.');

const DEFAULT_PAGE = 20;

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
}

function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) {
    return 0;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const offset = (parsed as { o?: unknown }).o;
    if (typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0) {
      return offset;
    }
  } catch {
    // Reported below.
  }
  throw new DomainError(
    'invalid_argument',
    'That cursor is not valid. Use next_cursor from the previous search_catalog result, or omit cursor to start from the first page.',
  );
}

function text(value: string) {
  return [{ type: 'text' as const, text: value }];
}

/**
 * Runs a handler and turns a refused request into a tool result the model can
 * act on. Anything else is a bug or an outage and is left to the SDK.
 */
async function guarded<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DomainError) {
      return { isError: true as const, content: text(error.message) };
    }
    throw error;
  }
}

/** True when the calling client said it can show a URL-mode elicitation. */
function canShowPaymentLink(envelope: object | undefined): boolean {
  const capabilities = (envelope as Record<string, unknown> | undefined)?.[
    CLIENT_CAPABILITIES_META_KEY
  ];
  const elicitation = (capabilities as { elicitation?: { url?: unknown } } | undefined)
    ?.elicitation;
  return elicitation?.url !== undefined;
}

const READ_ONLY = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function registerTools(server: McpServer, context: ToolContext): void {
  const { services, principal } = context;

  async function checkoutResult(checkout: Checkout) {
    const order =
      checkout.status === 'completed' && checkout.orderId
        ? await services.checkouts.getOrder(principal, checkout.orderId)
        : undefined;
    const structuredContent = presentCheckout(checkout, order);
    return { content: text(checkoutText(structuredContent)), structuredContent };
  }

  server.registerTool(
    'search_catalog',
    {
      title: 'Search the catalog',
      description:
        'Find products by free text and filters. Returns products with their variants; the variant ID is what goes in a cart. Call with no arguments to browse.',
      inputSchema: z.object({
        query: z
          .string()
          .max(200)
          .optional()
          .describe('Words to match against title, description and category.'),
        category: z.string().max(80).optional().describe('Exact category name.'),
        max_price: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Upper price limit in minor units (2500 is 25.00).'),
        in_stock_only: z.boolean().optional().describe('Leave out products that cannot be bought.'),
        limit: z.number().int().min(1).max(50).optional().describe('Page size. Default 20.'),
        cursor: z.string().max(64).optional().describe('next_cursor from the previous page.'),
      }),
      outputSchema: searchResultSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      guarded(async () => {
        const offset = decodeCursor(args.cursor);
        const limit = args.limit ?? DEFAULT_PAGE;
        const page = await services.catalog.search({
          ...(args.query ? { text: args.query } : {}),
          ...(args.category ? { category: args.category } : {}),
          ...(args.max_price !== undefined ? { maxPrice: args.max_price } : {}),
          ...(args.in_stock_only ? { inStockOnly: true } : {}),
          limit,
          offset,
        });
        const end = offset + page.products.length;
        const structuredContent = presentSearch(
          page,
          end < page.totalCount ? encodeCursor(end) : undefined,
        );
        return { content: text(searchText(structuredContent)), structuredContent };
      }),
  );

  server.registerTool(
    'get_product',
    {
      title: 'Get a product',
      description:
        'Full detail for one product: description and every variant with price and stock.',
      inputSchema: z.object({ product_id: id('Product ID from search_catalog.') }),
      outputSchema: productSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      guarded(async () => {
        const structuredContent = presentProduct(
          await services.catalog.getProduct(args.product_id),
        );
        return { content: text(productText(structuredContent)), structuredContent };
      }),
  );

  server.registerTool(
    'get_cart',
    {
      title: 'Get the cart',
      description:
        'The cart as it stands, checked against current prices and stock. Changes since items were added are reported in messages.',
      inputSchema: z.object({ cart_id: id('Cart ID from update_cart_items.') }),
      outputSchema: cartSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      guarded(async () => {
        const structuredContent = presentCart(await services.carts.get(principal, args.cart_id));
        return { content: text(cartText(structuredContent)), structuredContent };
      }),
  );

  server.registerTool(
    'update_cart_items',
    {
      title: 'Update cart items',
      description:
        'Set the quantity of specific variants in a cart. Quantities are absolute, not increments: 2 means the cart holds two, and 0 removes the item. Items not listed are left as they are. Omit cart_id to start a new cart. Returns the whole cart. If the cart has an open checkout (checkout_id in the result), call create_checkout afterwards so the checkout picks up the change.',
      inputSchema: z.object({
        cart_id: id('Cart to change. Omit to create a new cart.').optional(),
        items: z
          .array(
            z.object({
              variant_id: id('Variant ID from search_catalog or get_product.'),
              quantity: z
                .number()
                .int()
                .min(0)
                .describe('How many the cart should hold. 0 removes the item.'),
            }),
          )
          .min(1)
          .max(50),
      }),
      outputSchema: cartSchema,
      annotations: WRITE,
    },
    (args) =>
      guarded(async () => {
        const structuredContent = presentCart(
          await services.carts.updateItems(
            principal,
            args.cart_id,
            args.items.map((item) => ({ variantId: item.variant_id, quantity: item.quantity })),
          ),
        );
        return { content: text(cartText(structuredContent)), structuredContent };
      }),
  );

  server.registerTool(
    'create_checkout',
    {
      title: 'Create a checkout',
      description:
        'Turn a cart into a checkout with shipping options, tax and a total. If the cart already has an open checkout, that one is refreshed from the cart and returned, so calling this again is safe. Read status and messages to see what is still needed.',
      inputSchema: z.object({
        cart_id: id('Cart to check out.'),
        destination: destinationInput.optional(),
        discount_codes: discountCodesInput.optional(),
      }),
      outputSchema: checkoutSchema,
      annotations: WRITE,
    },
    (args) =>
      guarded(async () =>
        checkoutResult(
          await services.checkouts.create(principal, args.cart_id, {
            ...(args.destination ? { destination: toDestination(args.destination) } : {}),
            ...(args.discount_codes ? { discountCodes: args.discount_codes } : {}),
          }),
        ),
      ),
  );

  server.registerTool(
    'get_checkout',
    {
      title: 'Get a checkout',
      description:
        'The checkout as it stands. Call this after the buyer says they have paid: it reads the payment status and, once paid, places the order and returns it.',
      inputSchema: z.object({ checkout_id: id('Checkout ID from create_checkout.') }),
      outputSchema: checkoutSchema,
      annotations: WRITE,
    },
    (args) =>
      guarded(async () =>
        checkoutResult(await services.checkouts.get(principal, args.checkout_id)),
      ),
  );

  server.registerTool(
    'update_checkout',
    {
      title: 'Update a checkout',
      description:
        'Set the destination, choose a shipping option, or replace the discount codes. Only the fields given change. Returns the whole checkout with a new total. If a payment link was open it stops working, because the total may have changed.',
      inputSchema: z.object({
        checkout_id: id('Checkout ID from create_checkout.'),
        destination: destinationInput.optional(),
        fulfillment_option_id: id("One of the checkout's fulfillment_options.").optional(),
        discount_codes: discountCodesInput
          .optional()
          .describe('Replaces the list of codes. An empty list removes them all.'),
      }),
      outputSchema: checkoutSchema,
      annotations: WRITE,
    },
    (args) =>
      guarded(async () =>
        checkoutResult(
          await services.checkouts.update(principal, args.checkout_id, {
            ...(args.destination ? { destination: toDestination(args.destination) } : {}),
            ...(args.fulfillment_option_id
              ? { fulfillmentOptionId: args.fulfillment_option_id }
              : {}),
            ...(args.discount_codes ? { discountCodes: args.discount_codes } : {}),
          }),
        ),
      ),
  );

  server.registerTool(
    'complete_checkout',
    {
      title: 'Complete a checkout',
      description:
        'Start payment for a checkout whose status is ready_for_complete. Call it only after the buyer has seen the total and agreed. The buyer pays on a separate secure page; this tool takes no payment details and you must never ask the buyer for any. If the result has status requires_escalation, give the buyer continue_url and call get_checkout once they have paid. Calling this again never charges twice.',
      inputSchema: z.object({ checkout_id: id('Checkout ID from create_checkout.') }),
      outputSchema: checkoutSchema,
      annotations: { ...WRITE, openWorldHint: true },
    },
    (args, ctx) =>
      guarded(async () => {
        const { checkout } = await services.checkouts.complete(principal, args.checkout_id);
        const answer = inputResponse(ctx.mcpReq.inputResponses, 'payment');

        // Hosts that can open a link for the buyer get it as a URL-mode
        // elicitation and retry this call when the buyer comes back. It is asked
        // once per call chain: on the retry the checkout itself is the answer.
        if (
          checkout.status === 'requires_escalation' &&
          checkout.payment &&
          answer.kind === 'missing' &&
          canShowPaymentLink(ctx.mcpReq.envelope)
        ) {
          return inputRequired({
            inputRequests: {
              payment: inputRequired.elicitUrl({
                message: `Pay ${formatMoney(checkout.payment.amount, checkout.currency)} on the secure payment page to place this order.`,
                url: checkout.payment.url,
              }),
            },
          });
        }
        return checkoutResult(checkout);
      }),
  );

  server.registerTool(
    'cancel_checkout',
    {
      title: 'Cancel a checkout',
      description:
        'Cancel an open checkout and close its payment link. The cart is left as it was. A checkout that is already paid cannot be canceled here.',
      inputSchema: z.object({ checkout_id: id('Checkout ID from create_checkout.') }),
      outputSchema: checkoutSchema,
      annotations: { ...WRITE, destructiveHint: true },
    },
    (args) =>
      guarded(async () =>
        checkoutResult(await services.checkouts.cancel(principal, args.checkout_id)),
      ),
  );

  server.registerTool(
    'get_order',
    {
      title: 'Get an order',
      description: 'A placed order: what was bought, what was charged, and where it ships.',
      inputSchema: z.object({ order_id: id('Order ID from a completed checkout.') }),
      outputSchema: orderSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      guarded(async () => {
        const structuredContent = presentOrder(
          await services.checkouts.getOrder(principal, args.order_id),
        );
        return { content: text(orderText(structuredContent)), structuredContent };
      }),
  );
}

function toDestination(input: z.infer<typeof destinationInput>) {
  return {
    country: input.country,
    ...(input.region ? { region: input.region } : {}),
    ...(input.postal_code ? { postalCode: input.postal_code } : {}),
  };
}
