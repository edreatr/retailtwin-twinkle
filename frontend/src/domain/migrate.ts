import { DEFAULT_REPLICATIONS } from './missions';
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
      inputVariant: rest.inputVariant ?? 'base',
      useFixtureAttractiveness: rest.useFixtureAttractiveness ?? false,
      replications: rest.replications ?? DEFAULT_REPLICATIONS,
      missionMixSource: rest.missionMixSource ?? 'manual',
    } satisfies Scenario;
  });
  const results = (p.results ?? []).filter((r) => Array.isArray((r as { fixtures?: unknown }).fixtures));
  return { ...p, scenarios, results, sensitivity: p.sensitivity ?? null, schemaVersion: SCHEMA_VERSION };
}
