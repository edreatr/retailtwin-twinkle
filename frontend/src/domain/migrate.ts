import { withoutExitOnly } from './doorTypes';
import { CATEGORY_COLORS, leftoverDefaults, OLD_PALETTES, ownCategories, percentToPull, PULL_MAX, tableCategory } from './categories';
import { DEFAULT_REPLICATIONS, SCENARIO_PRESETS, withBuiltInMix, withSiteCrowd } from './missions';
import { defaultModel, withGlobalDefaults } from './model';
import { withZoneCategories } from './zoneCategories';
import { isCheckoutName, withDetectedCheckouts } from './checkoutArea';
import { SCHEMA_VERSION, type FloorPlanObject, type Project, type Scenario } from './types';

/**
 * Bring a project saved by an older build up to SCHEMA_VERSION.
 * v1 → v2: the softmax mission parameters (α, β, γ, δ, η …) are replaced by the TwinKle model (domain/model.ts) at its
 * defaults, since the old values have no meaning in the new model. Saved results from the old engine are dropped:
 * they lack per-fixture output and cannot be compared with new runs. The mission mix and everything else are kept.
 */
export function migrateProject(raw: unknown): Project {
  const p = raw as Project & { schemaVersion?: number };
  const scenarios = (p.scenarios ?? []).map((s) => {
    const { missionParams: _old, ...rest } = s as Scenario & { missionParams?: unknown };
    return {
      ...rest,
      model: rest.model ?? defaultModel(),
      inputVariant: 'base', // the low / high switch was removed from the UI: every run uses the base estimates
      useFixtureAttractiveness: rest.useFixtureAttractiveness ?? false,
      replications: rest.replications ?? DEFAULT_REPLICATIONS,
      missionMixSource: rest.missionMixSource ?? 'manual',
      // v7: names follow the scenario type. Only a project saved before v7 is renamed: a newer one keeps its stored names
      // (a client form names its scenarios, e.g. "Normal day · Weekday 15:00–19:00").
      name: (p.schemaVersion ?? 0) < 7 ? SCENARIO_PRESETS.find((d) => d.id === rest.preset)?.label ?? rest.name : rest.name,
    } satisfies Scenario;
  });
  const results = (p.results ?? []).filter((r) => Array.isArray((r as { fixtures?: unknown }).fixtures));
  // v2 → v3: the combined AI suggestion (mix + weights) was split; an old combined one on the context is dropped,
  // and on a scenario only kept if it has the new mix shape.
  const ctxSg = p.context?.aiSuggestion as unknown as { missionMix?: unknown } | null | undefined;
  const context = ctxSg && 'missionMix' in ctxSg ? { ...p.context, aiSuggestion: null } : p.context;
  // v12: model parameters added since a scenario was saved (unplanned-stop length, crowded stays) start at their defaults.
  const cleaned = scenarios
    .map((s) => (s.aiSuggestion && !('rationale' in s.aiSuggestion) ? { ...s, aiSuggestion: null } : s))
    .map((s) => (s.model?.global ? { ...s, model: { ...s.model, global: withGlobalDefaults(s.model.global) } } : s))
    // Built-in starting crowds (the old 30 / 90 / 180 included) become the figure for the store setting (baseRate.ts).
    .map((s) => withSiteCrowd(s, p.context?.siteType))
    // Built-in mixes (the old unsourced ones included) become the sourced mix for the kind of store (missions.ts).
    .map((s) => withBuiltInMix(s, p.context?.retailType));
  // v3 → v5: categories still on an earlier palette move to the current one, slot for slot (custom colours stay).
  const recolour = (c: string) => {
    for (const old of OLD_PALETTES) {
      const i = old.indexOf(c.toLowerCase());
      if (i >= 0) return CATEGORY_COLORS[i % CATEGORY_COLORS.length];
    }
    return c;
  };
  const recoloured = context ? { ...context, categories: (context.categories ?? []).map((c) => ({ ...c, color: recolour(c.color) })) } : context;
  // v5 → v6: a custom (non-demo) project whose categories are untouched built-in defaults that no zone uses drops them,
  // so the designer names their own (they used to be inherited from the beauty sample).
  const own0 = recoloured && !p.isDemo && leftoverDefaults(recoloured, p.floorPlan?.zones ?? []) ? ownCategories(recoloured) : recoloured;
  // v6 → v7: categories named as in the store type's lookup table (with no reason of their own, or the table's) are
  // marked built-in: the Design picker hides them.
  const own = own0 ? { ...own0, categories: (own0.categories ?? []).map((c) => (c.builtIn === undefined && ((row) => !!row && (!c.rationale || c.rationale === row.why))(tableCategory(own0.retailType, c.name)) ? { ...c, builtIn: true } : c)) } : own0;
  // v7 → v8: walkpath drawing was removed (fixtures and walls already decide where shoppers can walk, and preferred
  // paths had no measurable effect). Saved paths are dropped, with a note, so nothing invisible steers a run.
  const fp0 = p.floorPlan;
  const floorPlan = fp0?.walkpaths?.length
    ? { ...fp0, walkpaths: [], layoutVersion: (fp0.layoutVersion ?? 0) + 1, source: { ...fp0.source, notes: [...(fp0.source?.notes ?? []), `${fp0.walkpaths.length} walkpath${fp0.walkpaths.length === 1 ? ' was' : 's were'} removed: walkpaths are no longer used; routes come from walls and fixtures.`] } }
    : fp0;
  // v10: zones are the categories (name, colour, description); categories without a zone go.
  const z = withZoneCategories(floorPlan, own) as { fp: typeof floorPlan; ctx: typeof own };
  // v11: popularity percentages (summing to 100) become 1-10 pulls with the same ratios.
  const ws = z.ctx.categories.map((c) => c.weight);
  const asPercent = ws.some((w) => w > PULL_MAX) || (ws.length > 1 && Math.abs(ws.reduce((s, w) => s + w, 0) - 100) < 1);
  if (asPercent) {
    const pulls = percentToPull(ws);
    z.ctx = { ...z.ctx, categories: z.ctx.categories.map((c, i) => ({ ...c, weight: pulls[i], range: undefined })) };
  }
  // v13: the door types are entrance & exit and staff door; a separate exit becomes an entrance & exit.
  // v14: a fixture or counter named as a checkout becomes a checkout counter. v15: so do tills in a cashier zone, and an
  // empty cashier zone gets a row of them.
  return { ...p, floorPlan: withDetectedCheckouts(withCheckouts(z.fp?.objects ? withoutExitOnly(z.fp) : z.fp)), context: z.ctx, scenarios: cleaned, results, sensitivity: p.sensitivity ?? null, schemaVersion: SCHEMA_VERSION };
}

/**
 * v14: checkout counters became their own kind (shoppers who buy walk there before leaving; required). A fixture or
 * counter already named as a checkout or cashier becomes one, so earlier layouts keep their till where it was.
 */
const isTill = (o: { kind: string; name?: string }) => (o.kind === 'fixture' || o.kind === 'counter') && isCheckoutName(o.name);
export function withCheckouts<T extends { objects: FloorPlanObject[]; layoutVersion: number } | undefined>(fp: T): T {
  if (!fp?.objects?.some(isTill)) return fp;
  return { ...fp, objects: fp.objects.map((o) => (isTill(o) ? { ...o, kind: 'checkout' as const } : o)), layoutVersion: (fp.layoutVersion ?? 0) + 1 };
}

/** Saves from v13: the door step (v13) and checkout step (v14) only; both leave an already-updated plan as it is. */
export const migrateV13 = (p: Project): Project => ({ ...p, floorPlan: withDetectedCheckouts(withCheckouts(p.floorPlan?.objects ? withoutExitOnly(p.floorPlan) : p.floorPlan)), schemaVersion: SCHEMA_VERSION });
/** Saves from v14: checkouts in cashier zones (v15) only. */
export const migrateV14 = (p: Project): Project => ({ ...p, floorPlan: withDetectedCheckouts(p.floorPlan), schemaVersion: SCHEMA_VERSION });
