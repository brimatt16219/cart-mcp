import type { Minor } from './money.ts';

/** The purchasable unit. Tools identify what to buy by variant ID. */
export interface Variant {
  readonly id: string;
  readonly productId: string;
  /** For example "Slate" or "Large". */
  readonly title: string;
  readonly price: Minor;
  /** Units that can be sold right now. */
  readonly available: number;
}

export interface Product {
  readonly id: string;
  readonly title: string;
  /** Merchant-authored text. Treated as untrusted data by the MCP layer. */
  readonly description: string;
  readonly category: string;
  readonly currency: string;
  readonly imageUrl?: string;
  readonly variants: readonly Variant[];
}

/** What the cart and checkout need to know about a variant at a point in time. */
export interface VariantSnapshot {
  readonly id: string;
  readonly productId: string;
  /** Product and variant titles combined, for example "Trail Mug, Slate". */
  readonly title: string;
  readonly price: Minor;
  readonly available: number;
  readonly currency: string;
  readonly imageUrl?: string;
}

/** Resolves a variant ID to its current state, or undefined if it does not exist. */
export type VariantLookup = (variantId: string) => VariantSnapshot | undefined;

export function snapshotVariant(product: Product, variant: Variant): VariantSnapshot {
  return {
    id: variant.id,
    productId: product.id,
    title: product.variants.length > 1 ? `${product.title}, ${variant.title}` : product.title,
    price: variant.price,
    available: variant.available,
    currency: product.currency,
    ...(product.imageUrl ? { imageUrl: product.imageUrl } : {}),
  };
}
