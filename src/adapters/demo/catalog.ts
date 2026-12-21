import { type Product, snapshotVariant, type VariantSnapshot } from '../../domain/catalog.ts';
import type { CatalogPage, CatalogPort, CatalogQuery } from '../../ports/catalog.ts';

/**
 * A catalog held in memory. Serves the demo data, and is what a test uses when
 * it needs prices or stock to change between calls.
 */
export class StaticCatalog implements CatalogPort {
  readonly #products: Product[];

  constructor(products: readonly Product[]) {
    this.#products = products.map((product) => structuredClone(product));
  }

  async search(query: CatalogQuery): Promise<CatalogPage> {
    const terms = (query.text ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term.length > 0);
    const category = query.category?.toLowerCase();
    const { maxPrice } = query;

    const matches = this.#products.filter((product) => {
      if (category && product.category.toLowerCase() !== category) {
        return false;
      }
      const haystack =
        `${product.title} ${product.description} ${product.category} ${product.variants
          .map((variant) => variant.title)
          .join(' ')}`.toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) {
        return false;
      }
      if (
        maxPrice !== undefined &&
        !product.variants.some((variant) => variant.price <= maxPrice)
      ) {
        return false;
      }
      if (query.inStockOnly && !product.variants.some((variant) => variant.available > 0)) {
        return false;
      }
      return true;
    });

    return {
      products: structuredClone(matches.slice(query.offset, query.offset + query.limit)),
      totalCount: matches.length,
    };
  }

  async getProduct(productId: string): Promise<Product | undefined> {
    const product = this.#products.find((candidate) => candidate.id === productId);
    return product ? structuredClone(product) : undefined;
  }

  async getVariants(variantIds: readonly string[]): Promise<ReadonlyMap<string, VariantSnapshot>> {
    const wanted = new Set(variantIds);
    const found = new Map<string, VariantSnapshot>();
    for (const product of this.#products) {
      for (const variant of product.variants) {
        if (wanted.has(variant.id)) {
          found.set(variant.id, snapshotVariant(product, variant));
        }
      }
    }
    return found;
  }

  /** Changes a variant's price or stock. For tests and demos. */
  setVariant(variantId: string, change: { price?: number; available?: number }): void {
    for (const [productIndex, product] of this.#products.entries()) {
      const variantIndex = product.variants.findIndex((variant) => variant.id === variantId);
      const variant = product.variants[variantIndex];
      if (!variant) {
        continue;
      }
      const variants = [...product.variants];
      variants[variantIndex] = { ...variant, ...change };
      this.#products[productIndex] = { ...product, variants };
      return;
    }
    throw new Error(`No variant has the ID "${variantId}"`);
  }
}
