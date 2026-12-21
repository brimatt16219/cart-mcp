import type { VariantLookup, VariantSnapshot } from '../../src/domain/catalog.ts';

export const NOW = '2026-12-20T12:00:00.000Z';
export const LATER = '2026-12-20T12:05:00.000Z';

export function variant(overrides: Partial<VariantSnapshot> & { id: string }): VariantSnapshot {
  return {
    productId: `prod_${overrides.id}`,
    title: `Item ${overrides.id}`,
    price: 1000,
    available: 100,
    currency: 'USD',
    ...overrides,
  };
}

/** A catalog whose contents a test can change between calls. */
export function catalog(...variants: VariantSnapshot[]): {
  lookup: VariantLookup;
  set(next: VariantSnapshot): void;
  remove(id: string): void;
} {
  const byId = new Map(variants.map((entry) => [entry.id, entry]));
  return {
    lookup: (id) => byId.get(id),
    set: (next) => {
      byId.set(next.id, next);
    },
    remove: (id) => {
      byId.delete(id);
    },
  };
}
