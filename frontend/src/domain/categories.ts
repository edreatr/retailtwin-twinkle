import type { Category, RetailType, Zone } from './types';

/**
 * Category colours: a pastel categorical palette that sits with the app's stone-and-sage tone, assigned in this
 * fixed order. Generated in OKLCH (L 0.68–0.76, C ≥ 0.105): sky blue, sand, lilac, mint, peach, periwinkle, sage,
 * pink. Validated with the dataviz skill's validate_palette.js on the panel surface #eae8e6: lightness band,
 * chroma floor, adjacent colour-blind separation ΔE ≥ 8 and normal-vision ΔE ≥ 15 all pass. Contrast against the
 * surface is below 3:1 (that is what pastel means), which the rules allow only with visible labels: every place a
 * category colour is shown also shows the category's name.
 */
export const CATEGORY_COLORS = ['#63a5db', '#d8a761', '#b583c1', '#5ec7ad', '#d88669', '#97a5ed', '#89a459', '#e495ba'];

/** Earlier palettes, in order; saved projects still using one are recoloured slot for slot (domain/migrate.ts). */
export const OLD_PALETTES = [
  ['#3aa6a0', '#d4657f', '#9b7bd0', '#d9a441', '#6aa84f', '#4f86c6', '#c2763f', '#7d8794', '#b0568f', '#5f9ea0'],
  ['#1f689d', '#a67628', '#784784', '#158e77', '#af5331', '#6874b8', '#5b7328', '#b76271'],
];

/** One row of the category lookup table: a default weight, its role, and a one-line justification. */
export interface TableCategory {
  name: string;
  weight: number;
  role: 'destination' | 'impulse';
  /** Short justification shown in the app. Reasoned assumptions, not measured sales or footfall. */
  why: string;
}

/**
 * Category lookup table per retail type. Weights are relative demand (sum 100) and are REASONED ASSUMPTIONS, each with a
 * one-line justification; replace them with sales or footfall counts when available. Categories not in this table
 * (custom categories) get their weights from the AI suggestion instead.
 */
export const RETAIL_TYPES: { id: RetailType; label: string; description: string; categories: TableCategory[] }[] = [
  {
    id: 'beauty', label: 'Beauty & Wellness', description: 'Skincare, cosmetics, fragrance and personal care.',
    categories: [
      { name: 'Skincare', weight: 35, role: 'destination', why: 'Daily-use, repeat purchase; the core reason most shoppers visit a beauty store.' },
      { name: 'Makeup', weight: 25, role: 'destination', why: 'Frequent trial and testing; strong draw, slightly below skincare in repeat need.' },
      { name: 'Fragrance', weight: 20, role: 'destination', why: 'Higher-value, gift-driven purchase; visited on purpose but less often.' },
      { name: 'Haircare', weight: 12, role: 'impulse', why: 'Mostly bought alongside other items or when seen; also sold in supermarkets.' },
      { name: 'Wellness', weight: 8, role: 'impulse', why: 'Niche add-on (supplements, bath); smallest share of trips.' },
    ],
  },
  {
    id: 'electronics', label: 'Electronics', description: 'Consumer devices and accessories.',
    categories: [
      { name: 'Smartphones', weight: 30, role: 'destination', why: 'Most-replaced device; the main reason for a visit.' },
      { name: 'Laptops', weight: 25, role: 'destination', why: 'High-value, planned purchase with long comparison.' },
      { name: 'Accessories', weight: 20, role: 'impulse', why: 'Cables, cases and chargers bought on the way past or with a device.' },
      { name: 'Audio', weight: 15, role: 'destination', why: 'Headphones and speakers: tried in store, mid-value.' },
      { name: 'Gaming', weight: 10, role: 'destination', why: 'Dedicated but narrower audience; peaks at launches.' },
    ],
  },
  {
    id: 'fashion', label: 'Fashion', description: 'Apparel, footwear and accessories.',
    categories: [
      { name: 'Womenswear', weight: 30, role: 'destination', why: 'Typically the largest apparel range and share of shoppers.' },
      { name: 'Menswear', weight: 25, role: 'destination', why: 'Large range; visits are more planned and less frequent.' },
      { name: 'Footwear', weight: 20, role: 'destination', why: 'Needs fitting in store; a common purpose for a visit.' },
      { name: 'Accessories', weight: 15, role: 'impulse', why: 'Bags, belts and jewellery picked up near tills and entrances.' },
      { name: 'Activewear', weight: 10, role: 'destination', why: 'Smaller, more specific audience.' },
    ],
  },
  {
    id: 'grocery', label: 'Grocery', description: 'Fresh, packaged and household goods.',
    categories: [
      { name: 'Fresh produce', weight: 25, role: 'destination', why: 'Bought on most trips; often the reason for a top-up visit.' },
      { name: 'Dairy & chilled', weight: 20, role: 'destination', why: 'Short shelf life, so frequent repeat purchase.' },
      { name: 'Pantry', weight: 25, role: 'destination', why: 'Staples on most planned shopping lists.' },
      { name: 'Beverages', weight: 15, role: 'impulse', why: 'Often bought when seen, especially single drinks.' },
      { name: 'Household', weight: 15, role: 'destination', why: 'Planned but infrequent (cleaning, paper goods).' },
    ],
  },
  {
    id: 'lifestyle', label: 'Lifestyle', description: 'Home, stationery, gifts and leisure.',
    categories: [
      { name: 'Home', weight: 30, role: 'destination', why: 'Largest range; furnishing and kitchen trips are planned.' },
      { name: 'Stationery', weight: 20, role: 'impulse', why: 'Low-price items often picked up while browsing.' },
      { name: 'Gifts', weight: 20, role: 'impulse', why: 'Bought when seen, with peaks around festivals.' },
      { name: 'Books', weight: 15, role: 'destination', why: 'Browsed on purpose by a narrower audience.' },
      { name: 'Travel', weight: 15, role: 'destination', why: 'Luggage and travel goods: planned before trips.' },
    ],
  },
  // No placeholders: the designer names their own categories (in the category editor, or when assigning a zone).
  { id: 'custom', label: 'Other / Custom', description: 'Name your own categories; the AI can suggest weights.', categories: [] },
];

/**
 * The store's categories are still the untouched built-in table (never edited, AI-applied or uploaded) and no zone
 * uses them: they are left over from the sample or a store type, not the designer's own, so a custom layout drops them.
 */
export const leftoverDefaults = (ctx: { weightSource: string; categories: readonly { id: string; builtIn?: boolean }[] }, zones: readonly { categoryId: string | null }[]) =>
  ctx.weightSource === 'illustrative-default' && ctx.categories.length > 0 && ctx.categories.every((c) => c.builtIn !== false) &&
  !zones.some((z) => z.categoryId && ctx.categories.some((c) => c.id === z.categoryId));

/** A context with no categories, for the designer to name their own. */
export const ownCategories = <T extends object>(ctx: T): T => ({ ...ctx, retailType: 'custom', retailTypeChosen: false, categories: [], weightSource: 'manual', aiSuggestion: null });

/** The store type in words, as shown and as sent to the AI: the table's label, or the designer's own description for Other / Custom. */
export const storeTypeLabel = (ctx: { retailType: RetailType; customStoreType?: string }) =>
  ctx.retailType === 'custom' ? ctx.customStoreType?.trim() || 'Other / Custom' : RETAIL_TYPES.find((t) => t.id === ctx.retailType)?.label ?? ctx.retailType;

/** The short label for a category: the name(s) of the zone(s) it is assigned to in Design (zone names are shorter and
 *  are what the designer sees on the plan). Falls back to the category's own name when it has no zone. The category
 *  itself (what is sold there) is still what the simulation uses. */
export function zoneLabel(categoryId: string | null, zones: readonly { categoryId: string | null; name: string }[]): string | null {
  if (!categoryId) return null;
  const names = [...new Set(zones.filter((z) => z.categoryId === categoryId).map((z) => z.name.trim()).filter(Boolean))];
  return names.length ? names.join(', ') : null;
}

export const uid = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

export function suggestedCategories(type: RetailType): Category[] {
  const t = RETAIL_TYPES.find((r) => r.id === type)!;
  return t.categories.map((c, i) => ({ id: uid('cat'), name: c.name, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length], weight: c.weight, role: c.role, rationale: c.why, builtIn: true }));
}

/** The lookup-table row for a category name in this retail type, if there is one. */
export function tableCategory(type: RetailType, name: string): TableCategory | undefined {
  if (type === 'custom') return undefined;
  return RETAIL_TYPES.find((r) => r.id === type)?.categories.find((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase());
}

/** Categories the lookup table does not cover (custom store type, or added / renamed by the user): these need the AI. */
export const customCategories = (type: RetailType, cats: readonly Category[]) => cats.filter((c) => !tableCategory(type, c.name));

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

/** Distinct category names read from the drawing's zones that no category is assigned to yet (first-seen order). */
export function zoneNameSuggestions(zones: readonly Zone[]): string[] {
  const out: string[] = [];
  for (const z of zones) {
    const n = z.suggestedCategory?.trim();
    if (!z.categoryId && n && !out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out;
}

/**
 * Categories for a store whose drawing names its zones. If every name is in one retail type's lookup table, that type
 * is used with its justified weights (renormalised over the names present); otherwise the store type becomes Custom
 * with equal weights, and the AI can suggest weights for them.
 */
export function categoriesFromNames(names: readonly string[]): { retailType: RetailType; categories: Category[] } {
  const type = RETAIL_TYPES.find((t) => t.id !== 'custom' && names.every((n) => tableCategory(t.id, n)));
  const cats: Category[] = names.map((name, i) => {
    const row = type ? tableCategory(type.id, name) : undefined;
    return { id: uid('cat'), name, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length], weight: row ? row.weight : 1, ...(row && { role: row.role, rationale: row.why }) };
  });
  return { retailType: type?.id ?? 'custom', categories: normaliseWeights(cats) };
}

/** Each zone's pull: 1-10, judged on its own (never shared out between zones). The engine only uses the ratios. */
export const PULL_MIN = 1;
export const PULL_MAX = 10;
export const PULL_DEFAULT = 5;
export function pullLabel(v: number): string {
  return v >= 9 ? 'Main draw' : v >= 7 ? 'High' : v >= 4 ? 'Typical' : 'Low';
}
/** Old saves held popularity as percentages summing to 100: the same ratios on the 1-10 scale (the mean becomes 5). */
export function percentToPull(weights: number[]): number[] {
  const mean = weights.reduce((s, w) => s + w, 0) / Math.max(1, weights.length);
  return weights.map((w) => (mean > 0 ? Math.max(PULL_MIN, Math.min(PULL_MAX, Math.round((w / mean) * PULL_DEFAULT))) : PULL_DEFAULT));
}
