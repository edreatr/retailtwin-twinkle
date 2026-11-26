/**
 * Category demand and behaviour (popularity, browse time, stop multiplier) are never taken from a lookup table: the AI
 * estimates them from each category, the store type, the location and setting, and anything the designer says they know
 * (per category, or for the whole store). The estimate is made once, saved with the project and used for every run; it
 * is made again only when what it was made from changes (its signature), or on request. A value the designer typed is
 * theirs: an estimate never overwrites it.
 */
import type { CategoriesRequest } from '../api/contextApi';
import { storeTypeLabel } from './categories';
import { zoneUntold } from './zoneCategories';
import type { Category, CategoriesSuggestion, StoreContext } from './types';

export function categoriesRequest(ctx: StoreContext): CategoriesRequest {
  const notes = ctx.categoryNotes?.trim();
  // General demand for each zone in this type of store: the location and setting are applied on the Scenario page.
  return {
    location: null,
    storeSetting: null,
    storeType: storeTypeLabel(ctx),
    categories: ctx.categories.map((c) => ({
      name: c.name.trim(),
      ...(c.description?.trim() ? { description: c.description.trim() } : {}),
      ...(c.userInfo?.trim() ? { notes: c.userInfo.trim() } : {}),
    })),
    ...(notes ? { notes } : {}),
  };
}

/** What an estimate depends on: a different signature means the saved estimate is out of date. */
export const estimateSignature = (req: CategoriesRequest) => JSON.stringify({ scale: 'pull-1-10', ...req }); // a new scale re-estimates old saves

/** Ready to estimate: a store type, and every zone named or described (a bare "Zone 3" tells the AI nothing). */
export function canEstimate(ctx: StoreContext): boolean {
  const names = ctx.categories.map((c) => c.name.trim().toLowerCase());
  return names.length > 0 && names.every(Boolean) && new Set(names).size === names.length && !ctx.categories.some(zoneUntold) && storeTypeLabel(ctx).trim().length > 0;
}

/** The current estimate is up to date and the designer confirmed it. */
export const estimateChecked = (ctx: StoreContext) => !!ctx.categoryEstimate?.checked && !needsEstimate(ctx);

export const needsEstimate = (ctx: StoreContext) => canEstimate(ctx) && ctx.categoryEstimate?.signature !== estimateSignature(categoriesRequest(ctx));

/** Merge an estimate into the categories; popularity, browse time and stop multiplier the designer typed are kept. */
export function applyEstimate(cats: Category[], sg: CategoriesSuggestion): Category[] {
  const ai = sg.status === 'ai-suggested';
  const tag = ai ? `AI estimate (${sg.model ?? 'model'}, ${sg.generatedAt.slice(0, 10)})` : 'Placeholder (AI unavailable)';
  const byName = new Map(sg.categories.map((c) => [c.name.trim().toLowerCase(), c]));
  return cats.map((c) => {
    const x = byName.get(c.name.trim().toLowerCase());
    if (!x) return c;
    const d = x.dwellSec;
    const ownDwell = c.dwellBaseline?.status === 'calibrated';
    const ownMult = c.stopMultiplier?.status === 'observed';
    return {
      ...c,
      ...(c.weightEdited ? {} : { weight: x.weight, range: ai ? { low: x.low, high: x.high } : undefined }),
      role: x.type, rationale: x.rationale, sources: x.sources, confidence: ai ? x.confidence : undefined,
      ...(ownDwell ? {} : {
        dwellBaseline: { value: d.base, status: ai ? 'ai-suggested' as const : 'assumption' as const, cite: null, note: `${tag}. Replace with the median stop time observed at this category.` },
        dwellRange: ai && d.low < d.high ? { low: d.low, high: d.high } : undefined,
      }),
      ...(ownMult ? {} : { stopMultiplier: { value: x.stopMultiplier, status: ai ? 'ai-suggested' as const : 'assumption' as const, note: tag } }),
    };
  });
}
