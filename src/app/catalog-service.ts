import type { Product } from '../domain/catalog.ts';
import { DomainError } from '../domain/errors.ts';
import type { CatalogPage, CatalogQuery } from '../ports/catalog.ts';
import type { Dependencies } from './dependencies.ts';

export interface CatalogService {
  search(query: CatalogQuery): Promise<CatalogPage>;
  getProduct(productId: string): Promise<Product>;
}

export function createCatalogService(deps: Pick<Dependencies, 'catalog'>): CatalogService {
  return {
    search: (query) => deps.catalog.search(query),

    async getProduct(productId) {
      const product = await deps.catalog.getProduct(productId);
      if (!product) {
        throw new DomainError(
          'not_found',
          `No product has the ID "${productId}". Use an ID returned by search_catalog.`,
        );
      }
      return product;
    },
  };
}
