import { ENGINE_VERSION, scenarioDurationSec } from '../sim/engine';
import { buildDemand } from './demand';
import { DEFAULT_TEMPERATURE, MISSION_ORDER } from './missions';
import type { MissionParams, Project, SimulationResult } from './types';

/** Saved results kept per project (oldest dropped first); each holds three small heatmap grids. */
export const MAX_SAVED_RESULTS = 10;

/** Two results are the same run if the engine, scenario, layout and seed all match; a re-run replaces the old one. */
export const sameRun = (a: SimulationResult, b: SimulationResult) =>
  a.meta.engineVersion === b.meta.engineVersion &&
  a.meta.scenarioId === b.meta.scenarioId &&
  a.meta.layoutVersion === b.meta.layoutVersion &&
  a.meta.seed === b.meta.seed;

export function addResultTo(results: SimulationResult[], r: SimulationResult): SimulationResult[] {
  return [...results.filter((x) => !sameRun(x, r)), r].slice(-MAX_SAVED_RESULTS);
}

/**
 * Why a saved result no longer matches the project (empty = up to date). Compares the result's recorded inputs
 * (meta) against the current layout version, category weights and scenario settings.
 */
export function staleReasons(r: SimulationResult, p: Project): string[] {
  const out: string[] = [];
  if (r.meta.engineVersion !== ENGINE_VERSION) out.push(`Made with an older engine (${r.meta.engineVersion}).`);
  if (r.meta.layoutVersion !== p.floorPlan.layoutVersion) out.push('The layout was edited after this run.');

  const now = p.context.categories.map((c) => `${c.id}:${c.weight}`).join('|');
  const then = r.meta.params.categoryWeights.map((c) => `${c.id}:${c.weightPct}`).join('|');
  if (now !== then) out.push('Categories or their weights changed after this run.');

  const sc = p.scenarios.find((s) => s.id === r.meta.scenarioId);
  if (!sc) {
    out.push('The scenario used for this run was deleted.');
    return out;
  }
  const keys = Object.keys(sc.missionParams.quick) as (keyof MissionParams)[];
  const paramsChanged = MISSION_ORDER.some((m) => {
    const cur = sc.missionParams[m];
    const used = r.meta.params.missionParams[m];
    return (cur.temperature ?? DEFAULT_TEMPERATURE) !== used.temperature || keys.some((k) => k !== 'temperature' && cur[k] !== used[k]);
  });
  const d = buildDemand(sc, p.context);
  const changed =
    paramsChanged ||
    MISSION_ORDER.some((m) => sc.missionMix[m] !== r.meta.params.missionMix[m]) ||
    sc.crowd.arrivalsPerHour !== r.config.arrivalsPerHour ||
    sc.maxConcurrent !== r.config.maxConcurrent ||
    (!d.adjusted && scenarioDurationSec(sc) !== r.config.durationSec) ||
    (sc.deterministic && sc.seed !== r.meta.seed);
  if (changed) out.push('The scenario settings changed after this run.');

  // Location / opening hours / day type / time window (only compared for results that recorded demand, or when
  // adjustments are now on for a result made with them off).
  const used = r.meta.params.demand;
  if (d.adjusted && used && used.signature !== d.signature) out.push('Location, opening hours, day type or time window changed after this run.');
  else if (d.adjusted !== !!used && r.meta.engineVersion === ENGINE_VERSION) out.push(d.adjusted ? 'Location and day adjustments were switched on after this run.' : 'Location and day adjustments were switched off after this run.');
  return out;
}
