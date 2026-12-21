export type DomainErrorCode =
  'not_found' | 'invalid_transition' | 'invalid_state' | 'currency_mismatch' | 'invalid_argument';

/**
 * A request the domain refuses outright, as opposed to a business outcome
 * reported through messages. The MCP layer turns these into tool results with
 * isError set, so the text must tell the caller what to do next.
 */
export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}
