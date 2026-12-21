import type { Product, VariantSnapshot } from '../domain/catalog.ts';
import type { Minor } from '../domain/money.ts';

export interface CatalogQuery {
  /** Free text matched against title, description and category. */
  readonly text?: string;
  readonly category?: string;
  /** Only products with a variant at or below this price. */
  readonly maxPrice?: Minor;
  readonly inStockOnly?: boolean;
  readonly limit: number;
  readonly offset: number;
}

export interface CatalogPage {
  readonly products: readonly Product[];
  /** Matches across all pages. */
  readonly totalCount: number;
}

/** Where products, prices and stock come from. */
export interface CatalogPort {
  search(query: CatalogQuery): Promise<CatalogPage>;
  getProduct(productId: string): Promise<Product | undefined>;
  /** Current state of the given variants. Unknown IDs are absent from the result. */
  getVariants(variantIds: readonly string[]): Promise<ReadonlyMap<string, VariantSnapshot>>;
}
