/**
 * Replications and sensitivity analysis on top of the engine (docs/MODEL.md, "Replications" and "Sensitivity").
 * Both are generators that yield after every engine chunk, so the worker can report progress and cancel between
 * chunks; chunk size never changes a result.
 */
import { MISSION_ORDER } from '../domain/missions';
import { assumedFamilies, familyId, familyLabel, scaleFamily, type ModelParams, type SensitivityFamily } from '../domain/model';
import type { EnsembleSummary, SensitivityReport, SimulationCounts, SimulationResult, Stat } from '../domain/types';
import { createSimulation, ENGINE_VERSION, scenarioDurationSec, type SimulationInput } from './engine';

export interface JobProgress {
  /** 0–1 over the whole job. */
  fraction: number;
  /** e.g. "Replication 3 of 20". */
  label: string;
  /** The current run is past its arrival window and waiting for the store to empty. */
  draining: boolean;
  /** Counts of the run in progress. */
  counts: SimulationCounts | null;
}

/** Seeds for n replications of a run: the scenario seed and the n − 1 seeds after it. */
export const replicationSeeds = (seed: number, n: number) => Array.from({ length: Math.max(1, Math.floor(n)) }, (_, i) => (seed + i) >>> 0);

export const stat = (xs: readonly number[]): Stat =>
  xs.length ? { mean: xs.reduce((s, v) => s + v, 0) / xs.length, min: Math.min(...xs), max: Math.max(...xs) } : { mean: 0, min: 0, max: 0 };

/** Finished-shopper-weighted mean time in store, minutes. */
export function timeInStoreMin(r: SimulationResult): number {
  let t = 0;
  let n = 0;
  for (const m of MISSION_ORDER) {
    t += r.missions[m].avgTimeInStoreSec * r.missions[m].finished;
    n += r.missions[m].finished;
  }
  return n ? t / n / 60 : 0;
}

/** Mean and range over replications. All results must come from the same layout and categories. */
export function summarise(results: readonly SimulationResult[]): EnsembleSummary {
  const first = results[0];
  const kpi = (f: (r: SimulationResult) => number) => stat(results.map(f));
  return {
    seeds: results.map((r) => r.meta.seed),
    kpis: {
      visitors: kpi((r) => r.counts.entered),
      avgTimeInStoreMin: kpi(timeInStoreMin),
      avgStops: kpi((r) => r.avgStops),
      avgUnplannedStops: kpi((r) => r.avgUnplannedStops),
      avgPathM: kpi((r) => r.avgPathMetres),
      peakConcurrent: kpi((r) => r.peakConcurrent),
      balked: kpi((r) => r.counts.balked),
      congestionSkips: kpi((r) => r.counts.congestionSkips),
    },
    fixtures: first.fixtures.map((f, k) => {
      const of = (key: 'passes' | 'stops' | 'unplannedStops' | 'congestionSkips' | 'avgDwellSec' | 'peakOccupancy') => stat(results.map((r) => r.fixtures[k][key]));
      return {
        fixtureId: f.fixtureId, name: f.name, categoryId: f.categoryId,
        passes: of('passes'), stops: of('stops'), unplannedStops: of('unplannedStops'), congestionSkips: of('congestionSkips'),
        // Mean dwell over replications that had at least one stop there.
        avgDwellSec: stat(results.filter((r) => r.fixtures[k].stops > 0).map((r) => r.fixtures[k].avgDwellSec)),
        peakOccupancy: of('peakOccupancy'),
      };
    }),
    categories: first.categories.map((c, k) => {
      const of = (key: 'stops' | 'visits' | 'unplannedStops' | 'passes' | 'congestionSkips' | 'trafficSharePct') => stat(results.map((r) => r.categories[k][key]));
      return { categoryId: c.categoryId, stops: of('stops'), visits: of('visits'), unplannedStops: of('unplannedStops'), passes: of('passes'), congestionSkips: of('congestionSkips'), trafficSharePct: of('trafficSharePct') };
    }),
  };
}

/** One full run, yielding after each chunk. */
function* runOne(input: SimulationInput, seed: number, chunk: number, at: (p: number, draining: boolean, counts: SimulationCounts) => JobProgress, meta?: { id: string; createdAt: string }): Generator<JobProgress, SimulationResult> {
  const sim = createSimulation({ ...input, seed });
  while (!sim.done) {
    sim.step(chunk);
    const p = sim.progress();
    yield at(p.done ? 1 : p.fraction * 0.98, p.draining, sim.counts());
  }
  return sim.result(meta);
}

/** Cell-by-cell mean of the heatmap grids over replications (same layout, so the grids have the same shape). */
export function meanGrids(results: readonly SimulationResult[]): SimulationResult['grids'] {
  const g0 = results[0].grids;
  const avg = (key: 'footfall' | 'dwell' | 'congestion') => g0[key].map((_, i) => results.reduce((s, r) => s + r.grids[key][i], 0) / results.length);
  return { cell: g0.cell, cols: g0.cols, rows: g0.rows, footfall: avg('footfall'), dwell: avg('dwell'), congestion: avg('congestion'), seeds: results.length };
}

/**
 * Run `replications` seeds and return the first seed's full result (per-mission detail) with the mean and range over
 * all seeds attached as `ensemble`, and the heatmaps replaced by their mean over all seeds (spec F).
 */
export function* ensembleJob(input: SimulationInput, replications: number, chunk: number, meta: { id: string; createdAt: string }): Generator<JobProgress, SimulationResult> {
  const seeds = replicationSeeds(input.seed ?? input.scenario.seed, replications);
  const results: SimulationResult[] = [];
  for (let i = 0; i < seeds.length; i++) {
    const r = yield* runOne(input, seeds[i], chunk, (p, draining, counts) => ({ fraction: (i + p) / seeds.length, label: `Replication ${i + 1} of ${seeds.length}`, draining, counts }), meta);
    results.push(r);
  }
  return { ...results[0], ensemble: summarise(results), grids: meanGrids(results) };
}

/* ------------------------------------------------------------------ */
/* Sensitivity                                                         */
/* ------------------------------------------------------------------ */

/** Average ranks (1 = largest), ties sharing the mean rank. */
export function ranks(values: readonly number[]): number[] {
  const idx = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v || a.i - b.i);
  const out = new Array<number>(values.length);
  for (let s = 0; s < idx.length; ) {
    let e = s;
    while (e + 1 < idx.length && idx[e + 1].v === idx[s].v) e++;
    const r = (s + e) / 2 + 1;
    for (let k = s; k <= e; k++) out[idx[k].i] = r;
    s = e + 1;
  }
  return out;
}

/** Spearman rank correlation (Pearson on average ranks). 1 when either side is constant and both are identical. */
export function spearman(a: readonly number[], b: readonly number[]): number {
  if (a.length < 2) return 1;
  const ra = ranks(a);
  const rb = ranks(b);
  const n = a.length;
  const ma = ra.reduce((s, v) => s + v, 0) / n;
  const mb = rb.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return da === db ? 1 : 0;
  return num / Math.sqrt(da * db);
}

/** Indices ordered best first (by value, ties by index). */
const order = (values: readonly number[]) => values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v || a.i - b.i).map((x) => x.i);

/** A ranking counts as changed when rank correlation drops below this, or the top 3 / category order changes. */
export const RANK_RHO_THRESHOLD = 0.9;
export const SENSITIVITY_FACTOR = 0.25;
export const DEFAULT_SENSITIVITY_SEEDS = 5;

interface Means {
  fixtures: number[];
  categories: number[];
}

function* meanStops(input: SimulationInput, seeds: number[], chunk: number, at: (p: number, counts: SimulationCounts) => JobProgress): Generator<JobProgress, Means> {
  const runs: SimulationResult[] = [];
  for (let i = 0; i < seeds.length; i++) runs.push(yield* runOne(input, seeds[i], chunk, (p, _d, counts) => at((i + p) / seeds.length, counts)));
  const s = summarise(runs);
  return { fixtures: s.fixtures.map((f) => f.stops.mean), categories: s.categories.map((c) => c.stops.mean) };
}

/**
 * For each family of assumed parameters, scale it by 1 ± SENSITIVITY_FACTOR and check whether the ranking of fixtures
 * and categories by mean stops changes. Every variant uses the same seeds as the base (common random numbers), so
 * differences come from the parameter, not from different shoppers.
 */
export function* sensitivityJob(input: SimulationInput, nSeeds: number, chunk: number, createdAt: string): Generator<JobProgress, SensitivityReport> {
  const sc = input.scenario;
  const model: ModelParams = input.model ?? sc.model;
  // AI-suggested dwell is a hypothesis too, so it is varied like an assumption.
  const dwellAssumed = input.categories.some((c) => ['assumption', 'ai-suggested'].includes(c.dwellBaseline?.status ?? 'assumption'));
  const families = assumedFamilies(model, dwellAssumed);
  const seeds = replicationSeeds(input.seed ?? sc.seed, nSeeds);
  const total = 1 + 2 * families.length;
  let done = 0;
  const at = (label: string) => (p: number, counts: SimulationCounts): JobProgress => ({ fraction: (done + p) / total, label, draining: false, counts });

  const base = yield* meanStops({ ...input, model }, seeds, chunk, at('Base parameters'));
  done++;
  const baseTop3 = order(base.fixtures).slice(0, 3).join(',');
  const baseCatOrder = order(base.categories).join(',');

  const rows: SensitivityReport['rows'] = [];
  for (const f of families) {
    const variants: SensitivityReport['rows'][number]['variants'] = [];
    for (const direction of ['low', 'high'] as const) {
      const factor = direction === 'low' ? 1 - SENSITIVITY_FACTOR : 1 + SENSITIVITY_FACTOR;
      const varied: SimulationInput = f.kind === 'dwellBaseline' ? { ...input, model, dwellScale: factor } : { ...input, model: scaleFamily(model, f, factor) };
      const m = yield* meanStops(varied, seeds, chunk, at(`${familyLabel(f)} ${direction === 'low' ? '−' : '+'}${SENSITIVITY_FACTOR * 100}%`));
      done++;
      const fixtureRho = spearman(base.fixtures, m.fixtures);
      const categoryRho = spearman(base.categories, m.categories);
      const top3Same = order(m.fixtures).slice(0, 3).join(',') === baseTop3;
      const categoryOrderSame = order(m.categories).join(',') === baseCatOrder;
      variants.push({ direction, fixtureRho, categoryRho, top3Same, categoryOrderSame, changed: fixtureRho < RANK_RHO_THRESHOLD || !top3Same || !categoryOrderSame });
    }
    rows.push({ id: familyId(f), label: familyLabel(f), variants });
  }

  const first = createSimulation({ ...input, seed: seeds[0] });
  const ids = first.fixtures.fixtures.map((fx) => fx.id);
  return {
    createdAt,
    engineVersion: ENGINE_VERSION,
    scenarioId: sc.id,
    scenarioName: sc.name,
    layoutVersion: input.floorPlan.layoutVersion,
    seeds,
    durationSec: input.demand ? input.demand.hours.length * 3600 : scenarioDurationSec(sc),
    factor: SENSITIVITY_FACTOR,
    baseFixtureRanking: order(base.fixtures).map((i) => ids[i]),
    baseCategoryRanking: order(base.categories).map((i) => input.categories[i].id),
    rows,
  };
}

export type { SensitivityFamily };
