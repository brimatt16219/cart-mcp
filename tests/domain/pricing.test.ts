import { describe, expect, it } from 'vitest';
import { sum } from '../../src/domain/money.ts';
import {
  type DiscountRule,
  discountIneligibility,
  type FulfillmentOption,
  normalizeDiscountCode,
  price,
} from '../../src/domain/pricing.ts';
import { grandTotal } from '../../src/domain/totals.ts';
import { NOW } from './fixtures.ts';

const standard: FulfillmentOption = { id: 'standard', title: 'Standard shipping', amount: 500 };
const welcome10: DiscountRule = { code: 'WELCOME10', kind: 'percent', value: 1000 };
const fiveOff: DiscountRule = { code: 'FIVEOFF', kind: 'fixed', value: 500 };
const freeShip: DiscountRule = { code: 'FREESHIP', kind: 'free_shipping', value: 0 };
const mugs = [{ unitPrice: 1800, quantity: 2 }];

describe('price', () => {
  it('reproduces the worked example in the tool surface document', () => {
    const totals = price({
      lines: mugs,
      discounts: [welcome10],
      fulfillment: standard,
      taxRateBps: 850,
    });
    expect(totals).toEqual([
      { type: 'subtotal', amount: 3600 },
      { type: 'discount', amount: -360, displayText: 'WELCOME10' },
      { type: 'fulfillment', amount: 500, displayText: 'Standard shipping' },
      { type: 'tax', amount: 275 },
      { type: 'total', amount: 4015 },
    ]);
  });

  it('gives only a subtotal and total when nothing else is known', () => {
    expect(price({ lines: mugs, discounts: [] })).toEqual([
      { type: 'subtotal', amount: 3600 },
      { type: 'total', amount: 3600 },
    ]);
  });

  it('always has entries that sum to the total', () => {
    const cases = [
      { lines: mugs, discounts: [welcome10, fiveOff, freeShip], fulfillment: standard },
      { lines: [{ unitPrice: 333, quantity: 7 }], discounts: [welcome10], taxRateBps: 725 },
      { lines: [], discounts: [fiveOff], fulfillment: standard, taxRateBps: 2000 },
    ];
    for (const input of cases) {
      const totals = price(input);
      const parts = totals.filter((entry) => entry.type !== 'subtotal' && entry.type !== 'total');
      const subtotal = totals.find((entry) => entry.type === 'subtotal')?.amount ?? 0;
      expect(sum([subtotal, ...parts.map((entry) => entry.amount)])).toBe(grandTotal(totals));
      expect(totals.filter((entry) => entry.type === 'subtotal')).toHaveLength(1);
      expect(totals.filter((entry) => entry.type === 'total')).toHaveLength(1);
    }
  });

  it('stacks merchandise discounts in order without exceeding the subtotal', () => {
    const huge: DiscountRule = { code: 'HUGE', kind: 'fixed', value: 10_000 };
    const totals = price({ lines: mugs, discounts: [welcome10, huge], taxRateBps: 1000 });
    expect(totals).toEqual([
      { type: 'subtotal', amount: 3600 },
      { type: 'discount', amount: -360, displayText: 'WELCOME10' },
      { type: 'discount', amount: -3240, displayText: 'HUGE' },
      { type: 'tax', amount: 0 },
      { type: 'total', amount: 0 },
    ]);
  });

  it('omits a discount that takes nothing off', () => {
    const totals = price({ lines: [], discounts: [welcome10] });
    expect(totals.some((entry) => entry.type === 'discount')).toBe(false);
  });

  it('cancels the shipping charge with a free-shipping code', () => {
    const totals = price({ lines: mugs, discounts: [freeShip], fulfillment: standard });
    expect(totals).toEqual([
      { type: 'subtotal', amount: 3600 },
      { type: 'fulfillment', amount: 500, displayText: 'Standard shipping' },
      { type: 'discount', amount: -500, displayText: 'FREESHIP' },
      { type: 'total', amount: 3600 },
    ]);
  });

  it('charges tax on merchandise after discounts and not on shipping', () => {
    const totals = price({
      lines: [{ unitPrice: 10_000, quantity: 1 }],
      discounts: [{ code: 'HALF', kind: 'percent', value: 5000 }],
      fulfillment: { id: 'express', title: 'Express', amount: 1500 },
      taxRateBps: 1000,
    });
    expect(totals.find((entry) => entry.type === 'tax')?.amount).toBe(500);
    expect(grandTotal(totals)).toBe(5000 + 1500 + 500);
  });

  it('never produces a positive discount entry', () => {
    const totals = price({ lines: mugs, discounts: [welcome10, fiveOff, freeShip] });
    for (const entry of totals.filter((total) => total.type === 'discount')) {
      expect(entry.amount).toBeLessThan(0);
    }
  });
});

describe('discount eligibility', () => {
  it('normalises codes', () => {
    expect(normalizeDiscountCode('  welcome10 ')).toBe('WELCOME10');
  });

  it('accepts a rule with no conditions', () => {
    expect(discountIneligibility(welcome10, 0, NOW)).toBeUndefined();
  });

  it('refuses an expired rule', () => {
    const expired: DiscountRule = { ...welcome10, expiresAt: '2026-12-01T00:00:00Z' };
    expect(discountIneligibility(expired, 5000, NOW)).toMatch(/expired/);
    const current: DiscountRule = { ...welcome10, expiresAt: '2027-01-01T00:00:00Z' };
    expect(discountIneligibility(current, 5000, NOW)).toBeUndefined();
  });

  it('refuses a rule below its minimum spend', () => {
    const rule: DiscountRule = { ...fiveOff, minSubtotal: 5000 };
    expect(discountIneligibility(rule, 4999, NOW)).toMatch(/minimum/);
    expect(discountIneligibility(rule, 5000, NOW)).toBeUndefined();
  });
});
