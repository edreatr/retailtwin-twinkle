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
import type { Category, CategoriesSuggestion, StoreContext, Zone } from './types';

/** A zone whose demand the client form gave (a share of sales, or a service / staff-only role): confirmed, never estimated. */
export const formConfirmed = (c: Category) => (c.from?.weight !== undefined && c.from.weight.kind !== 'user') || c.role === 'service' || c.role === 'staff';

/** `zones` adds each zone's brands (client form) for the AI; they are not part of the signature. */
export function categoriesRequest(ctx: StoreContext, zones: Zone[] = []): CategoriesRequest {
  const notes = ctx.categoryNotes?.trim();
  // General demand for each zone in this type of store: the location and setting are applied on the Scenario page.
  return {
    location: null,
    storeSetting: null,
    storeType: storeTypeLabel(ctx),
    categories: ctx.categories.filter((c) => !formConfirmed(c)).map((c) => {
      const brands = [...new Set(zones.filter((z) => z.categoryId === c.id).flatMap((z) => z.brands ?? []))];
      return {
        name: c.name.trim(),
        ...(c.description?.trim() ? { description: c.description.trim() } : {}),
        ...(c.userInfo?.trim() ? { notes: c.userInfo.trim() } : {}),
        ...(brands.length ? { brands } : {}),
      };
    }),
    ...(notes ? { notes } : {}),
  };
}

/** What an estimate depends on: a different signature means the saved estimate is out of date. Brands are left out, so
 *  callers that have only the store context agree (brands come from the client form, which also sets descriptions). */
export const estimateSignature = (req: CategoriesRequest) =>
  JSON.stringify({ scale: 'pull-1-10', ...req, categories: req.categories.map(({ brands: _brands, ...c }: CategoriesRequest['categories'][number] & { brands?: string[] }) => c) }); // a new scale re-estimates old saves

/** Every zone's demand came from the client form: nothing to estimate, and zone demand counts as confirmed. */
const allFromForm = (ctx: StoreContext) => ctx.categories.length > 0 && ctx.categories.every(formConfirmed);

/** Ready to estimate: a store type, and every zone named or described (a bare "Zone 3" tells the AI nothing). */
export function canEstimate(ctx: StoreContext): boolean {
  const names = ctx.categories.map((c) => c.name.trim().toLowerCase());
  return names.length > 0 && names.every(Boolean) && new Set(names).size === names.length && !ctx.categories.some(zoneUntold) && storeTypeLabel(ctx).trim().length > 0;
}

/** The current estimate is up to date and the designer confirmed it. */
export const estimateChecked = (ctx: StoreContext) => (!!ctx.categoryEstimate?.checked || allFromForm(ctx)) && !needsEstimate(ctx);

/**
 * Where one zone's demand value stands, for showing an estimate apart from a value the designer has reviewed:
 * - waiting: no up-to-date estimate yet (zones still unnamed, or the AI is being asked);
 * - estimated / placeholder: the AI's value (or a labelled placeholder when the AI was unavailable), not reviewed yet;
 * - edited: a value the designer typed, not confirmed yet;
 * - reviewed: the designer confirmed the current estimate (with any values they changed).
 */
export type DemandState = 'waiting' | 'estimated' | 'placeholder' | 'edited' | 'reviewed';

export function demandState(c: Pick<Category, 'weightEdited'>, ctx: StoreContext): DemandState {
  if (estimateChecked(ctx)) return 'reviewed';
  if (c.weightEdited) return 'edited';
  if (!ctx.categoryEstimate || !canEstimate(ctx) || needsEstimate(ctx)) return 'waiting';
  return ctx.categoryEstimate.status === 'ai-suggested' ? 'estimated' : 'placeholder';
}

export const needsEstimate = (ctx: StoreContext) => canEstimate(ctx) && !allFromForm(ctx) && ctx.categoryEstimate?.signature !== estimateSignature(categoriesRequest(ctx));

/**
 * Categories whose stop time is still the 30 s placeholder: never estimated, or estimated while the AI was unavailable.
 * A value from the AI or typed by the designer is not a placeholder.
 */
export const placeholderStopTimes = (cats: readonly Category[]) =>
  cats.filter((c) => !c.dwellBaseline || c.dwellBaseline.status === 'assumption');

/** Merge an estimate into the categories; popularity, browse time and stop multiplier the designer typed are kept, and
 *  zones the client form confirmed are left alone. */
export function applyEstimate(cats: Category[], sg: CategoriesSuggestion): Category[] {
  const ai = sg.status === 'ai-suggested';
  const tag = ai ? `AI estimate (${sg.model ?? 'model'}, ${sg.generatedAt.slice(0, 10)})` : 'Placeholder (AI unavailable)';
  const byName = new Map(sg.categories.map((c) => [c.name.trim().toLowerCase(), c]));
  return cats.map((c) => {
    const x = byName.get(c.name.trim().toLowerCase());
    if (!x || formConfirmed(c)) return c;
    const d = x.dwellSec;
    const ownDwell = c.dwellBaseline?.status === 'calibrated';
    const ownMult = c.stopMultiplier?.status === 'observed';
    return {
      ...c,
      ...(c.weightEdited ? {} : { weight: x.weight, range: ai ? { low: x.low, high: x.high } : undefined }),
      role: x.type, rationale: x.rationale, sources: x.sources, references: x.references ?? [], confidence: ai ? x.confidence : undefined,
      ...(ownDwell ? {} : {
        dwellBaseline: { value: d.base, status: ai ? 'ai-suggested' as const : 'assumption' as const, cite: null, note: `${tag}. Replace with the median stop time observed at this category.` },
        dwellRange: ai && d.low < d.high ? { low: d.low, high: d.high } : undefined,
      }),
      ...(ownMult ? {} : { stopMultiplier: { value: x.stopMultiplier, status: ai ? 'ai-suggested' as const : 'assumption' as const, note: tag } }),
    };
  });
}

/** Where one zone's demand value came from, for the "Source" part of its info tip. */
export interface DemandSource {
  /** Who set the value: the AI, a placeholder (AI unavailable), or the designer. */
  origin: 'ai' | 'placeholder' | 'designer';
  /** The AI made the estimate behind this zone (also true when the designer then changed the value). */
  aiEstimated: boolean;
  /** The model and the day it estimated, for an AI value. */
  model: string | null;
  date: string | null;
  /** What the AI was given for this zone, in the order it reads them. */
  inputs: { label: string; value: string }[];
  /** Web pages the AI's search found and cited for this zone (with a link), or, for estimates made before web research,
   *  the publications the model named (no link, unverified). Empty when it cited none. */
  published: { title: string; url?: string; quote?: string | null }[];
  /** The designer's own information was used. */
  usedDesignerInfo: boolean;
  confidence: Category['confidence'];
}

const DESIGNER_SOURCE = /designer'?s information/i;

export function demandSource(c: Category, ctx: StoreContext): DemandSource {
  const est = ctx.categoryEstimate;
  const ai = est?.status === 'ai-suggested';
  const inputs: DemandSource['inputs'] = [{ label: 'Store type', value: storeTypeLabel(ctx) }, { label: 'Zone name', value: c.name.trim() }];
  if (c.description?.trim()) inputs.push({ label: 'Description', value: c.description.trim() });
  if (c.userInfo?.trim()) inputs.push({ label: 'Your notes on this zone', value: c.userInfo.trim() });
  if (ctx.categoryNotes?.trim()) inputs.push({ label: 'Your notes on the store', value: ctx.categoryNotes.trim() });
  const sources = c.sources ?? [];
  return {
    origin: c.weightEdited ? 'designer' : ai ? 'ai' : 'placeholder',
    aiEstimated: ai,
    model: ai ? est?.model ?? null : null,
    date: ai && est?.generatedAt ? new Date(est.generatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null,
    inputs,
    published: c.references?.length
      ? c.references.map((r) => ({ title: r.title, url: r.url, quote: r.quote }))
      : sources.filter((s) => !DESIGNER_SOURCE.test(s)).map((title) => ({ title })),
    usedDesignerInfo: sources.some((s) => DESIGNER_SOURCE.test(s)),
    confidence: ai ? c.confidence : undefined,
  };
}
