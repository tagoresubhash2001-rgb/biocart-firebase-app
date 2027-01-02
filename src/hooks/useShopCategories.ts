import { useEffect, useMemo, useState } from 'react';
import { AdminService } from '../services/AdminService';
import { MASTER_CATEGORIES, matchesCategoryFilter, shopGroupOf, sortForShop } from '../data/categoryCatalog';
import { isShopVisible, sortAvailableFirst } from '../utils/productVisibility';
import type { CategoryItem, Product } from '../types';

/**
 * Products and categories for the shop page, live. A category without a product is left out, so a shopper never
 * opens an empty one, and a category without its own picture borrows one from its products.
 */
export const useShopCategories = () => {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [stored, setStored] = useState<CategoryItem[] | null>(null);
  useEffect(() => {
    const a = AdminService.subscribeToProducts((l) => setProducts(l), () => setProducts((p) => p || []));
    const b = AdminService.subscribeToCategories((l) => setStored(l), () => setStored((c) => c || []));
    return () => { a(); b(); };
  }, []);
  const all: CategoryItem[] = stored?.length ? stored : MASTER_CATEGORIES;
  const visible = useMemo(() => (products || []).filter(isShopVisible), [products]);
  const categories = useMemo(() => sortForShop(all.filter((c) => c.active !== false && (c.isFeatured !== false || shopGroupOf(c) === 'kitchen'))).flatMap((c) => {
    const own = sortAvailableFirst(visible.filter((p) => matchesCategoryFilter(p.category || '', c.name, all)));
    return own.length ? [{ ...c, image: c.image || own[0].image, productCount: own.length }] : [];
  }), [all, visible]);
  return { products: visible, allProducts: products || [], categories, allCategories: all, loading: products === null || stored === null };
};
