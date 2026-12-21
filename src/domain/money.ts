/**
 * Money is an integer count of ISO 4217 minor units (1999 is 19.99 in a
 * two-decimal currency). There is no floating-point arithmetic on amounts.
 */
export type Minor = number;

/** Throws unless the value is a safe integer. */
export function assertMinor(value: number, label = 'amount'): Minor {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer of minor units, got ${value}`);
  }
  return value;
}

/** Adds amounts, checking the result stays a safe integer. */
export function sum(values: readonly Minor[]): Minor {
  let total = 0;
  for (const value of values) {
    total += assertMinor(value);
  }
  return assertMinor(total, 'sum');
}

/** Multiplies a unit amount by a whole quantity. */
export function times(unit: Minor, quantity: number): Minor {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError(`quantity must be a non-negative integer, got ${quantity}`);
  }
  return assertMinor(assertMinor(unit, 'unit') * quantity, 'product');
}

/**
 * Takes a share of an amount expressed in basis points (100 bps is 1%).
 * Rounds half away from zero. Uses BigInt so that no intermediate value loses
 * precision.
 */
export function portion(amount: Minor, basisPoints: number): Minor {
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    throw new RangeError(`basisPoints must be a non-negative integer, got ${basisPoints}`);
  }
  const numerator = BigInt(assertMinor(amount)) * BigInt(basisPoints);
  const denominator = 10_000n;
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const magnitude = remainder < 0n ? -remainder : remainder;
  const roundsUp = magnitude * 2n >= denominator;
  const adjustment = roundsUp ? (numerator < 0n ? -1n : 1n) : 0n;
  return assertMinor(Number(quotient + adjustment), 'portion');
}

/** Number of minor-unit digits for a currency (2 for USD, 0 for JPY, 3 for KWD). */
export function minorDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/** Renders an amount for people, for example "$19.99". Never parse this back. */
export function formatMoney(amount: Minor, currency: string): string {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount / 10 ** digits);
}
