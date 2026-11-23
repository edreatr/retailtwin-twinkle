import { CATEGORY_COLORS, OLD_PALETTES } from './categories';
import { DEFAULT_REPLICATIONS, SCENARIO_PRESETS } from './missions';
import { defaultModel } from './model';
import { SCHEMA_VERSION, type Project, type Scenario } from './types';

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
      name: SCENARIO_PRESETS.find((d) => d.id === rest.preset)?.label ?? rest.name, // names follow the scenario type (v7)
    } satisfies Scenario;
  });
  const results = (p.results ?? []).filter((r) => Array.isArray((r as { fixtures?: unknown }).fixtures));
  // v2 → v3: the combined AI suggestion (mix + weights) was split; an old combined one on the context is dropped,
  // and on a scenario only kept if it has the new mix shape.
  const ctxSg = p.context?.aiSuggestion as unknown as { missionMix?: unknown } | null | undefined;
  const context = ctxSg && 'missionMix' in ctxSg ? { ...p.context, aiSuggestion: null } : p.context;
  const cleaned = scenarios.map((s) => (s.aiSuggestion && !('rationale' in s.aiSuggestion) ? { ...s, aiSuggestion: null } : s));
  // v3 → v5: categories still on an earlier palette move to the current one, slot for slot (custom colours stay).
  const recolour = (c: string) => {
    for (const old of OLD_PALETTES) {
      const i = old.indexOf(c.toLowerCase());
      if (i >= 0) return CATEGORY_COLORS[i % CATEGORY_COLORS.length];
    }
    return c;
  };
  const recoloured = context ? { ...context, categories: (context.categories ?? []).map((c) => ({ ...c, color: recolour(c.color) })) } : context;
  return { ...p, context: recoloured, scenarios: cleaned, results, sensitivity: p.sensitivity ?? null, schemaVersion: SCHEMA_VERSION };
}
