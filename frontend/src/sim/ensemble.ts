/**
 * Replications and sensitivity analysis on top of the engine (docs/MODEL.md, "Replications" and "Sensitivity").
 * Both are generators that yield after every engine chunk, so the worker can report progress and cancel between
 * chunks; chunk size never changes a result.
 */
import { MISSION_ORDER } from '../domain/missions';
import { assumedFamilies, familyId, familyLabel, scaleFamily, type ModelParams, type SensitivityFamily } from '../domain/model';
import type { EnsembleKpi, EnsembleSummary, MissionKpi, MissionType, SensitivityReport, SimulationCounts, SimulationResult, Stat } from '../domain/types';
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

/** Mean and range over replications, plus every replication's value (`perSeed`). Same layout and categories throughout. */
export function summarise(results: readonly SimulationResult[]): EnsembleSummary {
  const first = results[0];
  const r1 = (v: number) => Math.round(v * 10) / 10; // per-seed values are kept to 0.1: small enough to save, exact for counts
  const series = (f: (r: SimulationResult) => number) => results.map(f);
  const kpiFns: Record<EnsembleKpi, (r: SimulationResult) => number> = {
    visitors: (r) => r.counts.entered,
    avgTimeInStoreMin: timeInStoreMin,
    avgStops: (r) => r.avgStops,
    avgUnplannedStops: (r) => r.avgUnplannedStops,
    avgPathM: (r) => r.avgPathMetres,
    peakConcurrent: (r) => r.peakConcurrent,
    balked: (r) => r.counts.balked,
    congestionSkips: (r) => r.counts.congestionSkips,
  };
  const kpiSeries = Object.fromEntries(Object.entries(kpiFns).map(([k, f]) => [k, series(f)])) as Record<EnsembleKpi, number[]>;
  const missionFns: Record<MissionKpi, (r: SimulationResult, m: MissionType) => number> = {
    visitors: (r, m) => r.missions[m].entered,
    avgTimeInStoreMin: (r, m) => r.missions[m].avgTimeInStoreSec / 60,
    avgStops: (r, m) => r.missions[m].avgStops,
    avgUnplannedStops: (r, m) => r.missions[m].avgUnplannedStops,
    avgPathM: (r, m) => r.missions[m].avgPathMetres,
  };
  const missionSeries = Object.fromEntries(
    MISSION_ORDER.map((m) => [m, Object.fromEntries(Object.entries(missionFns).map(([k, f]) => [k, results.map((r) => f(r, m))]))]),
  ) as Record<MissionType, Record<MissionKpi, number[]>>;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);
  const meanByMission = <T extends object>(get: (r: SimulationResult, m: MissionType) => T | undefined): Record<MissionType, T> | undefined => {
    if (!results.every((r) => MISSION_ORDER.every((m) => get(r, m)))) return undefined;
    return Object.fromEntries(
      MISSION_ORDER.map((m) => {
        const rows = results.map((r) => get(r, m)!) as unknown as Record<string, number>[];
        return [m, Object.fromEntries(Object.keys(rows[0]).map((k) => [k, r1(mean(rows.map((x) => x[k])))]))];
      }),
    ) as Record<MissionType, T>;
  };

  const fx = first.fixtures.map((_, k) => ({
    passes: series((r) => r.fixtures[k].passes),
    stops: series((r) => r.fixtures[k].stops),
    unplannedStops: series((r) => r.fixtures[k].unplannedStops),
    shoppersPassed: series((r) => r.fixtures[k].shoppersPassed ?? 0),
    congestionSkips: series((r) => r.fixtures[k].congestionSkips),
  }));
  const cat = first.categories.map((_, k) => ({
    stops: series((r) => r.categories[k].stops),
    unplannedStops: series((r) => r.categories[k].unplannedStops),
    passedPct: series((r) => r.categories[k].passedPct ?? 0),
    reachPct: series((r) => r.categories[k].reachPct),
    trafficSharePct: series((r) => r.categories[k].trafficSharePct),
  }));
  const round = <T extends Record<string, number[]>>(o: T): T => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.map(r1)])) as T;

  return {
    seeds: results.map((r) => r.meta.seed),
    kpis: Object.fromEntries(Object.entries(kpiSeries).map(([k, v]) => [k, stat(v)])) as Record<EnsembleKpi, Stat>,
    fixtures: first.fixtures.map((f, k) => ({
      fixtureId: f.fixtureId, name: f.name, categoryId: f.categoryId,
      passes: stat(fx[k].passes), stops: stat(fx[k].stops), unplannedStops: stat(fx[k].unplannedStops), congestionSkips: stat(fx[k].congestionSkips),
      // Mean dwell over replications that had at least one stop there.
      avgDwellSec: stat(results.filter((r) => r.fixtures[k].stops > 0).map((r) => r.fixtures[k].avgDwellSec)),
      peakOccupancy: stat(results.map((r) => r.fixtures[k].peakOccupancy)),
      shoppersPassed: stat(fx[k].shoppersPassed),
      byMission: meanByMission((r, m) => r.fixtures[k].byMission?.[m]),
    })),
    categories: first.categories.map((c, k) => {
      const of = (key: 'stops' | 'visits' | 'unplannedStops' | 'passes' | 'congestionSkips' | 'trafficSharePct') => stat(results.map((r) => r.categories[k][key]));
      return {
        categoryId: c.categoryId, stops: of('stops'), visits: of('visits'), unplannedStops: of('unplannedStops'), passes: of('passes'), congestionSkips: of('congestionSkips'), trafficSharePct: of('trafficSharePct'),
        reachPct: stat(cat[k].reachPct), passedPct: stat(cat[k].passedPct),
        byMission: meanByMission((r, m) => r.categories[k].byMission?.[m]),
      };
    }),
    missions: Object.fromEntries(MISSION_ORDER.map((m) => [m, Object.fromEntries(Object.entries(missionSeries[m]).map(([k, v]) => [k, stat(v)]))])) as Record<MissionType, Record<MissionKpi, Stat>>,
    perSeed: {
      kpis: round(kpiSeries),
      missions: Object.fromEntries(MISSION_ORDER.map((m) => [m, round(missionSeries[m])])) as Record<MissionType, Record<MissionKpi, number[]>>,
      fixtures: fx.map(({ stops, unplannedStops, shoppersPassed }) => round({ stops, unplannedStops, shoppersPassed })),
      categories: cat.map(round),
    },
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
  return combineReplications(results);
}

/**
 * The saved result of a set of replications (in seed order): the first seed's full result with the mean and range over
 * all seeds attached. Used by ensembleJob and by the main thread when the seeds were run in parallel workers, so both
 * give the same result.
 */
export function combineReplications(results: readonly SimulationResult[]): SimulationResult {
  return { ...results[0], ensemble: summarise(results), grids: meanGrids(results), timeline: meanTimeline(results), checkout: meanCheckout(results) };
}

/** One replication on its own (a parallel worker's share of a run); progress `fraction` is over this seed only. */
export function* seedJob(input: SimulationInput, seed: number, chunk: number, meta: { id: string; createdAt: string }): Generator<JobProgress, SimulationResult> {
  return yield* runOne(input, seed, chunk, (p, draining, counts) => ({ fraction: p, label: `Seed ${seed}`, draining, counts }), meta);
}

/** Checkout over replications: mean people, parties and wait; the longest wait and queue seen in any of them. */
export function meanCheckout(results: readonly SimulationResult[]): SimulationResult['checkout'] {
  const cs = results.map((r) => r.checkout).filter((c): c is NonNullable<SimulationResult['checkout']> => !!c);
  if (!cs.length) return undefined;
  const mean = (f: (c: (typeof cs)[number]) => number) => cs.reduce((s, c) => s + f(c), 0) / cs.length;
  return {
    rate: cs[0].rate,
    people: mean((c) => c.people),
    parties: mean((c) => c.parties),
    avgWaitSec: mean((c) => c.avgWaitSec),
    maxWaitSec: Math.max(...cs.map((c) => c.maxWaitSec)),
    peakQueue: Math.max(...cs.map((c) => c.peakQueue)),
    gaveUp: mean((c) => c.gaveUp ?? 0),
    counters: cs[0].counters.map((k, i) => ({ id: k.id, parties: mean((c) => c.counters[i]?.parties ?? 0), avgWaitSec: mean((c) => c.counters[i]?.avgWaitSec ?? 0), peakQueue: Math.max(...cs.map((c) => c.counters[i]?.peakQueue ?? 0)) })),
    seeds: cs.length,
  };
}

/** Visitors over time over replications: the mean at each point, with the lowest and highest cumulative count. */
export function meanTimeline(results: readonly SimulationResult[]): SimulationResult['timeline'] {
  const ts = results.map((r) => r.timeline).filter((t): t is NonNullable<SimulationResult['timeline']> => !!t);
  if (!ts.length) return undefined;
  const n = Math.min(...ts.map((t) => t.arrived?.length ?? 0));
  const at = (key: 'arrived' | 'entered' | 'inStore', i: number) => ts.map((t) => t[key][i]);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  return {
    stepSec: ts[0].stepSec,
    arrived: Array.from({ length: n }, (_, i) => mean(at('arrived', i))),
    entered: Array.from({ length: n }, (_, i) => mean(at('entered', i))),
    inStore: Array.from({ length: n }, (_, i) => mean(at('inStore', i))),
    arrivedLow: Array.from({ length: n }, (_, i) => Math.min(...at('arrived', i))),
    arrivedHigh: Array.from({ length: n }, (_, i) => Math.max(...at('arrived', i))),
    seeds: ts.length,
  };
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
  // Visitor numbers are an assumption too (starting figure, location and store-size factors), unless the client counted
  // them or the AI estimated them for this store: varied as one more family, every hour's arrivals together.
  const visitorsAssumed = sc.crowd.source !== 'observed' && sc.crowd.source !== 'ai-suggested';
  const total = 1 + 2 * (families.length + (visitorsAssumed ? 1 : 0));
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
  if (visitorsAssumed) {
    const variants: SensitivityReport['rows'][number]['variants'] = [];
    for (const direction of ['low', 'high'] as const) {
      const factor = direction === 'low' ? 1 - SENSITIVITY_FACTOR : 1 + SENSITIVITY_FACTOR;
      const varied: SimulationInput = {
        ...input,
        model,
        scenario: { ...sc, crowd: { ...sc.crowd, arrivalsPerHour: sc.crowd.arrivalsPerHour * factor } },
        ...(input.demand && { demand: { ...input.demand, hours: input.demand.hours.map((h) => ({ ...h, rate: h.rate * factor })) } }),
      };
      const m = yield* meanStops(varied, seeds, chunk, at(`Visitor numbers ${direction === 'low' ? '−' : '+'}${SENSITIVITY_FACTOR * 100}%`));
      done++;
      const fixtureRho = spearman(base.fixtures, m.fixtures);
      const categoryRho = spearman(base.categories, m.categories);
      const top3Same = order(m.fixtures).slice(0, 3).join(',') === baseTop3;
      const categoryOrderSame = order(m.categories).join(',') === baseCatOrder;
      variants.push({ direction, fixtureRho, categoryRho, top3Same, categoryOrderSame, changed: fixtureRho < RANK_RHO_THRESHOLD || !top3Same || !categoryOrderSame });
    }
    rows.push({ id: 'visitors', label: 'Visitor numbers', variants });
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
