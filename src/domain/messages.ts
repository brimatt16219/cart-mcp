/**
 * Business outcomes reported alongside a cart or checkout. The vocabulary
 * (type, code, path, severity) follows the Universal Commerce Protocol.
 */

/** What an error means for the caller. */
export type Severity =
  /** The agent can fix it with another call. */
  | 'recoverable'
  /** The buyer has to supply something. */
  | 'requires_buyer_input'
  /** The buyer has to see it and agree. */
  | 'requires_buyer_review'
  /** Start over. */
  | 'unrecoverable';

export type MessageCode =
  | 'unknown_item'
  | 'invalid_quantity'
  | 'out_of_stock'
  | 'quantity_adjusted'
  | 'price_changed'
  | 'limit_exceeded'
  | 'empty_cart'
  | 'missing_destination'
  | 'destination_not_served'
  | 'missing_fulfillment_option'
  | 'discount_code_invalid'
  | 'discount_attempts_exceeded'
  | 'total_changed'
  | 'payment_pending'
  | 'payment_expired';

interface MessageBase {
  readonly code: MessageCode;
  /** Plain-text explanation for the agent. */
  readonly content: string;
  /** RFC 9535 JSONPath to the part of the response the message is about. */
  readonly path?: string;
}

export interface ErrorMessage extends MessageBase {
  readonly type: 'error';
  readonly severity: Severity;
}

export interface NoticeMessage extends MessageBase {
  readonly type: 'warning' | 'info';
}

export type Message = ErrorMessage | NoticeMessage;

export function errorMessage(
  code: MessageCode,
  severity: Severity,
  content: string,
  path?: string,
): ErrorMessage {
  return { type: 'error', code, severity, content, ...(path ? { path } : {}) };
}

export function warningMessage(code: MessageCode, content: string, path?: string): NoticeMessage {
  return { type: 'warning', code, content, ...(path ? { path } : {}) };
}

export function infoMessage(code: MessageCode, content: string, path?: string): NoticeMessage {
  return { type: 'info', code, content, ...(path ? { path } : {}) };
}

/** True when any message is an error. */
export function hasError(messages: readonly Message[]): boolean {
  return messages.some((message) => message.type === 'error');
}
