import type { Category, RetailType } from './types';

export const CATEGORY_COLORS = ['#3aa6a0', '#d4657f', '#9b7bd0', '#d9a441', '#6aa84f', '#4f86c6', '#c2763f', '#7d8794', '#b0568f', '#5f9ea0'];

export const RETAIL_TYPES: { id: RetailType; label: string; description: string; categories: { name: string; weight: number }[] }[] = [
  { id: 'beauty', label: 'Beauty & Wellness', description: 'Skincare, cosmetics, fragrance and personal care.', categories: [{ name: 'Skincare', weight: 35 }, { name: 'Makeup', weight: 25 }, { name: 'Fragrance', weight: 20 }, { name: 'Haircare', weight: 12 }, { name: 'Wellness', weight: 8 }] },
  { id: 'electronics', label: 'Electronics', description: 'Consumer devices and accessories.', categories: [{ name: 'Smartphones', weight: 30 }, { name: 'Laptops', weight: 25 }, { name: 'Accessories', weight: 20 }, { name: 'Audio', weight: 15 }, { name: 'Gaming', weight: 10 }] },
  { id: 'fashion', label: 'Fashion', description: 'Apparel, footwear and accessories.', categories: [{ name: 'Womenswear', weight: 30 }, { name: 'Menswear', weight: 25 }, { name: 'Footwear', weight: 20 }, { name: 'Accessories', weight: 15 }, { name: 'Activewear', weight: 10 }] },
  { id: 'grocery', label: 'Grocery', description: 'Fresh, packaged and household goods.', categories: [{ name: 'Fresh produce', weight: 25 }, { name: 'Dairy & chilled', weight: 20 }, { name: 'Pantry', weight: 25 }, { name: 'Beverages', weight: 15 }, { name: 'Household', weight: 15 }] },
  { id: 'lifestyle', label: 'Lifestyle', description: 'Home, stationery, gifts and leisure.', categories: [{ name: 'Home', weight: 30 }, { name: 'Stationery', weight: 20 }, { name: 'Gifts', weight: 20 }, { name: 'Books', weight: 15 }, { name: 'Travel', weight: 15 }] },
  { id: 'custom', label: 'Other / Custom', description: 'Define your own categories.', categories: [{ name: 'Category A', weight: 50 }, { name: 'Category B', weight: 50 }] },
];

export const uid = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

export function suggestedCategories(type: RetailType): Category[] {
  const t = RETAIL_TYPES.find((r) => r.id === type)!;
  return t.categories.map((c, i) => ({ id: uid('cat'), name: c.name, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length], weight: c.weight }));
}

export function weightsTotal(cats: Category[]): number {
  return Math.round(cats.reduce((s, c) => s + c.weight, 0) * 10) / 10;
}

/** Scale weights to total exactly 100 (one decimal). Even split if all zero. */
export function normaliseWeights(cats: Category[]): Category[] {
  if (!cats.length) return cats;
  const total = cats.reduce((s, c) => s + c.weight, 0);
  if (total <= 0) return cats.map((c) => ({ ...c, weight: Math.round((1000 / cats.length)) / 10 }));
  const scaled = cats.map((c) => Math.round(((c.weight / total) * 100) * 10) / 10);
  const diff = Math.round((100 - scaled.reduce((s, v) => s + v, 0)) * 10) / 10;
  const maxI = scaled.indexOf(Math.max(...scaled));
  scaled[maxI] = Math.round((scaled[maxI] + diff) * 10) / 10;
  return cats.map((c, i) => ({ ...c, weight: scaled[i] }));
}
