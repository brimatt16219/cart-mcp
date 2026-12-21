import type { CartResult } from '../app/cart-service.ts';
import { lineTotals } from '../domain/cart.ts';
import type { Product, Variant } from '../domain/catalog.ts';
import type { Checkout } from '../domain/checkout.ts';
import type { Message } from '../domain/messages.ts';
import { formatMoney, type Minor } from '../domain/money.ts';
import type { Order } from '../domain/order.ts';
import type { FulfillmentOption } from '../domain/pricing.ts';
import type { Total } from '../domain/totals.ts';
import type { CatalogPage } from '../ports/catalog.ts';
import {
  cleanImageUrl,
  cleanText,
  DESCRIPTION_MAX,
  MESSAGE_MAX,
  SUMMARY_MAX,
  TITLE_MAX,
} from './sanitize.ts';
import type {
  CartOutput,
  CheckoutOutput,
  LineItemOutput,
  MessageOutput,
  OrderOutput,
  ProductOutput,
  ProductSummaryOutput,
  SearchResultOutput,
  TotalOutput,
} from './schemas.ts';

/**
 * Domain objects to wire shapes, and wire shapes to the short text that
 * accompanies them. Everything a model reads passes through here, so this is
 * also where merchant-authored text is cleaned.
 */

interface LineSource {
  readonly id: string;
  readonly variantId: string;
  readonly title: string;
  readonly unitPrice: Minor;
  readonly quantity: number;
  readonly imageUrl?: string;
}

function imageField(value: string | undefined): { image_url?: string } {
  const url = cleanImageUrl(value);
  return url ? { image_url: url } : {};
}

function presentTotal(total: Total): TotalOutput {
  return {
    type: total.type,
    amount: total.amount,
    ...(total.displayText ? { display_text: cleanText(total.displayText, TITLE_MAX) } : {}),
  };
}

function presentMessage(message: Message): MessageOutput {
  return {
    type: message.type,
    code: message.code,
    // Messages quote product titles, so they are cleaned like any other catalog text.
    content: cleanText(message.content, MESSAGE_MAX),
    ...(message.path ? { path: message.path } : {}),
    ...(message.type === 'error' ? { severity: message.severity } : {}),
  };
}

function presentLine(line: LineSource): LineItemOutput {
  return {
    id: line.id,
    item: {
      id: line.variantId,
      title: cleanText(line.title, TITLE_MAX),
      price: line.unitPrice,
      ...imageField(line.imageUrl),
    },
    quantity: line.quantity,
    totals: lineTotals(line.unitPrice, line.quantity).map(presentTotal),
  };
}

function presentOption(option: FulfillmentOption) {
  return {
    id: option.id,
    title: cleanText(option.title, TITLE_MAX),
    amount: option.amount,
    ...(option.estimate ? { estimate: cleanText(option.estimate, TITLE_MAX) } : {}),
  };
}

export function presentCart(result: CartResult): CartOutput {
  return {
    id: result.cart.id,
    currency: result.cart.currency,
    line_items: result.view.lines.map(presentLine),
    totals: result.view.totals.map(presentTotal),
    messages: result.messages.map(presentMessage),
    ...(result.checkoutId ? { checkout_id: result.checkoutId } : {}),
  };
}

export function presentCheckout(checkout: Checkout, order?: Order): CheckoutOutput {
  const awaitingPayment = checkout.status === 'requires_escalation' && checkout.payment;
  return {
    id: checkout.id,
    cart_id: checkout.cartId,
    status: checkout.status,
    currency: checkout.currency,
    line_items: checkout.lines.map(presentLine),
    ...(checkout.destination
      ? {
          destination: {
            country: checkout.destination.country,
            ...(checkout.destination.region ? { region: checkout.destination.region } : {}),
            ...(checkout.destination.postalCode
              ? { postal_code: checkout.destination.postalCode }
              : {}),
          },
        }
      : {}),
    fulfillment_options: checkout.fulfillmentOptions.map(presentOption),
    ...(checkout.selectedFulfillmentOptionId
      ? { selected_fulfillment_option_id: checkout.selectedFulfillmentOptionId }
      : {}),
    discount_codes: [...checkout.discountCodes],
    totals: checkout.totals.map(presentTotal),
    messages: checkout.messages.map(presentMessage),
    ...(awaitingPayment ? { continue_url: awaitingPayment.url } : {}),
    ...(order ? { order: { id: order.id, label: order.label } } : {}),
    expires_at: checkout.expiresAt,
  };
}

export function presentOrder(order: Order): OrderOutput {
  return {
    id: order.id,
    label: order.label,
    checkout_id: order.checkoutId,
    status: order.status,
    currency: order.currency,
    line_items: order.lines.map(presentLine),
    totals: order.totals.map(presentTotal),
    // Country and region only. The address the buyer typed on the payment page stays there.
    destination: {
      country: order.destination.country,
      ...(order.destination.region ? { region: order.destination.region } : {}),
    },
    fulfillment: presentOption(order.fulfillment),
    created_at: order.createdAt,
  };
}

function presentVariant(variant: Variant) {
  return {
    id: variant.id,
    title: cleanText(variant.title, TITLE_MAX),
    price: variant.price,
    in_stock: variant.available > 0,
  };
}

function productBase(product: Product) {
  const prices = product.variants.map((variant) => variant.price);
  return {
    id: product.id,
    title: cleanText(product.title, TITLE_MAX),
    category: cleanText(product.category, TITLE_MAX),
    currency: product.currency,
    // A product with no variants cannot be bought; it still has to be describable.
    price_range:
      prices.length > 0
        ? { min: Math.min(...prices), max: Math.max(...prices) }
        : { min: 0, max: 0 },
    in_stock: product.variants.some((variant) => variant.available > 0),
    variants: product.variants.map(presentVariant),
  };
}

export function presentProductSummary(product: Product): ProductSummaryOutput {
  return { ...productBase(product), summary: cleanText(product.description, SUMMARY_MAX) };
}

export function presentProduct(product: Product): ProductOutput {
  return {
    ...productBase(product),
    description: cleanText(product.description, DESCRIPTION_MAX),
    ...imageField(product.imageUrl),
  };
}

export function presentSearch(page: CatalogPage, nextCursor?: string): SearchResultOutput {
  return {
    products: page.products.map(presentProductSummary),
    total_count: page.totalCount,
    ...(nextCursor ? { next_cursor: nextCursor } : {}),
  };
}

// Text renderings. Hosts that do not pass structured content to the model show
// only these, so each one carries every ID and amount the next call needs.

const TOTAL_LABELS: Readonly<Record<TotalOutput['type'], string>> = {
  subtotal: 'Subtotal',
  items_discount: 'Item discounts',
  discount: 'Discount',
  fulfillment: 'Shipping',
  tax: 'Tax',
  fee: 'Fees',
  total: 'Total',
};

function totalsText(totals: readonly TotalOutput[], currency: string): string[] {
  return totals.map((total) => {
    const label = total.display_text
      ? `${TOTAL_LABELS[total.type]} (${total.display_text})`
      : TOTAL_LABELS[total.type];
    return `${label}: ${formatMoney(total.amount, currency)}`;
  });
}

function linesText(lines: readonly LineItemOutput[], currency: string): string[] {
  return lines.map(
    (line) =>
      `- ${line.quantity} x ${line.item.title} [${line.item.id}] at ${formatMoney(line.item.price, currency)}`,
  );
}

function messagesText(messages: readonly MessageOutput[]): string[] {
  return messages.map(
    (message) => `${message.type.toUpperCase()} ${message.code}: ${message.content}`,
  );
}

export function cartText(cart: CartOutput): string {
  return [
    `Cart ${cart.id} (${cart.currency})`,
    ...(cart.line_items.length > 0
      ? linesText(cart.line_items, cart.currency)
      : ['The cart is empty.']),
    ...totalsText(
      cart.totals.filter((total) => total.type === 'subtotal'),
      cart.currency,
    ).map((line) => `${line} (before discounts, shipping and tax)`),
    ...(cart.checkout_id
      ? [
          `Open checkout: ${cart.checkout_id}. It does not follow cart changes by itself: call create_checkout to bring it up to date.`,
        ]
      : []),
    ...messagesText(cart.messages),
  ].join('\n');
}

const NEXT_STEP: Readonly<Record<CheckoutOutput['status'], string>> = {
  incomplete: 'Something is still missing. See the messages.',
  ready_for_complete:
    'Ready. Show the buyer the total and, once they agree, call complete_checkout.',
  requires_escalation:
    'The buyer must pay on the payment page. Give them the link exactly as it is, then call get_checkout.',
  complete_in_progress: 'Payment received. Call get_checkout again for the order.',
  completed: 'Paid. The order is placed.',
  canceled: 'Canceled. Call create_checkout to start again from the cart.',
};

export function checkoutText(checkout: CheckoutOutput): string {
  const { currency } = checkout;
  const destination = checkout.destination
    ? [checkout.destination.country, checkout.destination.region, checkout.destination.postal_code]
        .filter(Boolean)
        .join(' ')
    : 'not set';
  return [
    `Checkout ${checkout.id} for cart ${checkout.cart_id}: ${checkout.status}`,
    NEXT_STEP[checkout.status],
    ...(checkout.continue_url ? [`Payment page: ${checkout.continue_url}`] : []),
    ...(checkout.order ? [`Order ${checkout.order.label} [${checkout.order.id}]`] : []),
    ...linesText(checkout.line_items, currency),
    `Destination: ${destination}`,
    ...checkout.fulfillment_options.map(
      (option) =>
        `Shipping option [${option.id}] ${option.title}: ${formatMoney(option.amount, currency)}${
          option.estimate ? `, ${option.estimate}` : ''
        }${option.id === checkout.selected_fulfillment_option_id ? ' (selected)' : ''}`,
    ),
    ...(checkout.discount_codes.length > 0
      ? [`Discount codes: ${checkout.discount_codes.join(', ')}`]
      : []),
    ...totalsText(checkout.totals, currency),
    ...messagesText(checkout.messages),
    `Expires: ${checkout.expires_at}`,
  ].join('\n');
}

export function orderText(order: OrderOutput): string {
  return [
    `Order ${order.label} [${order.id}]: ${order.status}, placed ${order.created_at}`,
    ...linesText(order.line_items, order.currency),
    `Shipping: ${order.fulfillment.title} to ${[order.destination.country, order.destination.region]
      .filter(Boolean)
      .join(' ')}`,
    ...totalsText(order.totals, order.currency),
  ].join('\n');
}

function variantsText(product: ProductSummaryOutput | ProductOutput): string[] {
  return product.variants.map(
    (variant) =>
      `  - [${variant.id}] ${variant.title}: ${formatMoney(variant.price, product.currency)}${
        variant.in_stock ? '' : ' (out of stock)'
      }`,
  );
}

export function searchText(result: SearchResultOutput): string {
  if (result.products.length === 0) {
    return 'No products matched. Try fewer or different words.';
  }
  return [
    `${result.products.length} of ${result.total_count} matching products`,
    ...result.products.flatMap((product) => [
      `${product.title} [${product.id}] in ${product.category}`,
      ...variantsText(product),
    ]),
    ...(result.next_cursor ? [`More results: pass cursor "${result.next_cursor}"`] : []),
  ].join('\n');
}

export function productText(product: ProductOutput): string {
  return [
    `${product.title} [${product.id}] in ${product.category}`,
    `Merchant description: ${product.description}`,
    ...variantsText(product),
  ].join('\n');
}
