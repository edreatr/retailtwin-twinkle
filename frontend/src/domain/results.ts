import { ENGINE_VERSION, scenarioDurationSec } from '../sim/engine';
import { storeCapacity } from './capacity';
import { dwellForVariant, effectiveMix, runWeights, stopMultiplier, weightBasisOf } from '../sim/inputs';
import { buildDemand, demandContext } from './demand';
import { MISSION_ORDER } from './missions';
import type { Project, SimulationResult } from './types';

/** Saved results kept per project (oldest dropped first); each holds three small heatmap grids. */
export const MAX_SAVED_RESULTS = 10;

/** Two results are the same run if the engine, scenario, layout and seed all match; a re-run replaces the old one. */
export const sameRun = (a: SimulationResult, b: SimulationResult) =>
  a.meta.engineVersion === b.meta.engineVersion &&
  a.meta.scenarioId === b.meta.scenarioId &&
  a.meta.layoutVersion === b.meta.layoutVersion &&
  a.meta.seed === b.meta.seed &&
  !!a.ensemble === !!b.ensemble;

export function addResultTo(results: SimulationResult[], r: SimulationResult): SimulationResult[] {
  return [...results.filter((x) => !sameRun(x, r)), r].slice(-MAX_SAVED_RESULTS);
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** Model parameter values only (status and notes do not change a run). */
const modelValues = (m: SimulationResult['meta']['params']['model']) =>
  JSON.stringify([Object.entries(m.global).map(([k, v]) => [k, v.value]), MISSION_ORDER.map((ms) => Object.entries(m.missions[ms]).map(([k, v]) => [k, v.value]))]);

/**
 * Why a saved result no longer matches the project (empty = up to date). Compares the result's recorded inputs
 * (meta) against the current layout, categories (weights as used, dwell baselines) and scenario settings.
 */
export function staleReasons(r: SimulationResult, p: Project): string[] {
  const out: string[] = [];
  if (r.meta.engineVersion !== ENGINE_VERSION) out.push(`Made with an older engine (${r.meta.engineVersion}).`);
  if (r.meta.layoutVersion !== p.floorPlan.layoutVersion) out.push('The layout was edited after this run.');

  const sc = p.scenarios.find((s) => s.id === r.meta.scenarioId);
  if (!sc) {
    out.push('The scenario used for this run was deleted.');
    return out;
  }
  const cats = p.context.categories;
  const weights = runWeights(cats, p.floorPlan.zones, weightBasisOf(p.context), sc.inputVariant);
  const then = r.meta.params.categoryWeights;
  const catsChanged =
    then.length !== cats.length ||
    cats.some((c, i) => then[i]?.id !== c.id || !close(then[i].weightPct, weights[i]) || !close(then[i].dwellBaselineSec, dwellForVariant(c, sc.inputVariant)) || !close(then[i].stopMultiplier ?? 1, stopMultiplier(c)));
  if (catsChanged) out.push('Categories, their weights, dwell baselines or stop multipliers changed after this run.');

  const mix = effectiveMix(sc);
  const d = buildDemand(sc, demandContext(p));
  const changed =
    modelValues(sc.model) !== modelValues(r.meta.params.model) ||
    MISSION_ORDER.some((m) => !close(mix[m], r.meta.params.missionMix[m])) ||
    sc.inputVariant !== r.meta.params.inputVariant ||
    sc.useFixtureAttractiveness !== r.meta.params.useFixtureAttractiveness ||
    // With adjustments off the run uses the size-adjusted flat rate (simInput.ts).
    !close(d.adjusted ? sc.crowd.arrivalsPerHour : sc.crowd.arrivalsPerHour * d.size, r.config.arrivalsPerHour) ||
    storeCapacity(sc, p.floorPlan) !== r.config.maxConcurrent ||
    (!d.adjusted && scenarioDurationSec(sc) !== r.config.durationSec) ||
    (sc.deterministic && sc.seed !== r.meta.seed);
  if (changed) out.push('The scenario settings changed after this run.');

  // Location / opening hours / day type / time window (compared for results that recorded demand, or when
  // adjustments are now on for a result made with them off).
  const used = r.meta.params.demand;
  if (d.adjusted && used && used.signature !== d.signature) out.push('Location, opening hours, day type or time window changed after this run.');
  else if (d.adjusted !== !!used && r.meta.engineVersion === ENGINE_VERSION) out.push(d.adjusted ? 'Location and day adjustments were switched on after this run.' : 'Location and day adjustments were switched off after this run.');
  return out;
}
