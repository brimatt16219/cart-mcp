import { describe, expect, it } from 'vitest';
import {
  assertMinor,
  formatMoney,
  minorDigits,
  portion,
  sum,
  times,
} from '../../src/domain/money.ts';

describe('money', () => {
  it('rejects non-integer amounts', () => {
    expect(() => assertMinor(19.99)).toThrow(RangeError);
    expect(() => assertMinor(Number.NaN)).toThrow(RangeError);
    expect(() => assertMinor(2 ** 53)).toThrow(RangeError);
    expect(assertMinor(1999)).toBe(1999);
  });

  it('adds and multiplies whole amounts', () => {
    expect(sum([1999, 1, -500])).toBe(1500);
    expect(sum([])).toBe(0);
    expect(times(1999, 3)).toBe(5997);
    expect(times(1999, 0)).toBe(0);
  });

  it('rejects fractional or negative quantities', () => {
    expect(() => times(100, 1.5)).toThrow(RangeError);
    expect(() => times(100, -1)).toThrow(RangeError);
  });

  it('takes a basis-point share, rounding half away from zero', () => {
    expect(portion(3600, 1000)).toBe(360); // 10%
    expect(portion(3240, 850)).toBe(275); // 275.4 rounds down
    expect(portion(50, 100)).toBe(1); // 0.5 rounds up
    expect(portion(49, 100)).toBe(0); // 0.49 rounds down
    expect(portion(-50, 100)).toBe(-1);
    expect(portion(1999, 0)).toBe(0);
    expect(portion(1999, 10_000)).toBe(1999);
  });

  it('keeps precision where floating point would not', () => {
    // 0.07 * 115 is 8.049999999999999 in floating point.
    expect(portion(115, 700)).toBe(8);
    expect(portion(9_007_199_254_740, 2500)).toBe(2_251_799_813_685);
  });

  it('knows how many minor digits a currency has', () => {
    expect(minorDigits('USD')).toBe(2);
    expect(minorDigits('JPY')).toBe(0);
    expect(minorDigits('KWD')).toBe(3);
  });

  it('formats for people', () => {
    expect(formatMoney(1999, 'USD')).toBe('$19.99');
    expect(formatMoney(500, 'JPY')).toBe('¥500');
  });
});
