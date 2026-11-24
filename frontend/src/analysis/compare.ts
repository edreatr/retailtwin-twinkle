/**
 * Layout comparison (A = the result being viewed, B = an earlier layout). With matched demand (same seeds, arrivals,
 * duration and mission mix) day k of A and day k of B had the same shoppers come in, so each difference can be checked
 * day by day: "higher in 17 of 20 days". That count is the main signal; a difference that flips from day to day is
 * reported as mixed, not as a finding.
 */
import { MISSION_ORDER } from '../domain/missions';
import type { FloorPlan, MissionType, SimulationResult } from '../domain/types';
import { matchedDemand, replications } from './analysis';
import { categoryRows, fixtureRows, headline, visitorsOf, type ShopperFilter } from './insight';

/** A day-by-day difference counts as consistent when this share of days agree (0.8 = 16 of 20). */
export const CONSISTENT_SHARE = 0.8;

export interface Consistency {
  /** Days where A is higher / lower / equal. */
  higher: number;
  lower: number;
  same: number;
  days: number;
  /** 'up' / 'down' when at least CONSISTENT_SHARE of days agree, else 'mixed'; 'none' without per-day data. */
  verdict: 'up' | 'down' | 'mixed' | 'none';
}

export function consistency(a: readonly number[] | undefined, b: readonly number[] | undefined, eps = 1e-9): Consistency {
  if (!a || !b || a.length !== b.length || a.length < 2) return { higher: 0, lower: 0, same: 0, days: 0, verdict: 'none' };
  let higher = 0;
  let lower = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] > b[i] + eps) higher++;
    else if (a[i] < b[i] - eps) lower++;
  }
  const days = a.length;
  const same = days - higher - lower;
  const verdict = higher >= CONSISTENT_SHARE * days ? 'up' : lower >= CONSISTENT_SHARE * days ? 'down' : 'mixed';
  return { higher, lower, same, days, verdict };
}

export const consistencyText = (c: Consistency, more = 'higher', less = 'lower') =>
  c.verdict === 'none' ? '' : c.verdict === 'up' ? `${more} in ${c.higher} of ${c.days} days` : c.verdict === 'down' ? `${less} in ${c.lower} of ${c.days} days` : `mixed: ${more} in ${c.higher}, ${less} in ${c.lower} of ${c.days} days`;

/* ------------------------------------------------------------------ */
/* Which results can be compared                                       */
/* ------------------------------------------------------------------ */

/** Earlier results of the same scenario on another layout version, with the same shoppers (matched demand), newest first. */
export function comparableResults(r: SimulationResult, all: readonly SimulationResult[]): SimulationResult[] {
  return all
    .filter((x) => x.id !== r.id && x.meta.scenarioId === r.meta.scenarioId && x.meta.layoutVersion !== r.meta.layoutVersion && matchedDemand(r, x))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/** The plan a result ran on: its saved snapshot, else the current plan (when it is the same version). */
export function planOf(r: SimulationResult, current: FloorPlan): FloorPlan | null {
  if (r.layout) return { ...current, ...r.layout, underlay: null, model3d: current.model3d };
  return r.meta.layoutVersion === current.layoutVersion ? current : null;
}

/* ------------------------------------------------------------------ */
/* Headline                                                             */
/* ------------------------------------------------------------------ */

export type HeadKey = 'timeInStoreMin' | 'stops' | 'unplannedStops' | 'pathM' | 'quickTripMin';

export interface HeadDiff {
  key: HeadKey;
  label: string;
  unit: string;
  digits: number;
  a: number;
  b: number;
  c: Consistency;
  /** Which direction is better for the store, if any (used for colour only). */
  better?: 'up' | 'down';
}

const missionSeries = (r: SimulationResult, m: MissionType, k: 'avgTimeInStoreMin' | 'avgStops' | 'avgUnplannedStops' | 'avgPathM') => r.ensemble?.perSeed?.missions[m]?.[k];
const kpiSeries = (r: SimulationResult, k: 'avgTimeInStoreMin' | 'avgStops' | 'avgUnplannedStops' | 'avgPathM') => r.ensemble?.perSeed?.kpis[k];

export function headlineDiffs(a: SimulationResult, b: SimulationResult, f: ShopperFilter): HeadDiff[] {
  const ha = headline(a, f);
  const hb = headline(b, f);
  const series = (r: SimulationResult, k: 'avgTimeInStoreMin' | 'avgStops' | 'avgUnplannedStops' | 'avgPathM') => (f === 'all' ? kpiSeries(r, k) : missionSeries(r, f, k));
  return [
    { key: 'timeInStoreMin', label: 'Time in store', unit: 'min', digits: 1, a: ha.timeInStoreMin.mean, b: hb.timeInStoreMin.mean, c: consistency(series(a, 'avgTimeInStoreMin'), series(b, 'avgTimeInStoreMin')) },
    { key: 'stops', label: 'Stops per shopper', unit: '', digits: 2, a: ha.stops.mean, b: hb.stops.mean, c: consistency(series(a, 'avgStops'), series(b, 'avgStops')) },
    { key: 'unplannedStops', label: 'Spontaneous stops', unit: 'per shopper', digits: 2, a: ha.unplannedStops.mean, b: hb.unplannedStops.mean, c: consistency(series(a, 'avgUnplannedStops'), series(b, 'avgUnplannedStops')), better: 'up' },
    { key: 'pathM', label: 'Path walked', unit: 'm', digits: 0, a: ha.pathM.mean, b: hb.pathM.mean, c: consistency(series(a, 'avgPathM'), series(b, 'avgPathM')) },
    { key: 'quickTripMin', label: 'Quick-trip time', unit: 'min', digits: 1, a: ha.quickTripMin.mean, b: hb.quickTripMin.mean, c: consistency(missionSeries(a, 'quick', 'avgTimeInStoreMin'), missionSeries(b, 'quick', 'avgTimeInStoreMin')), better: 'down' },
  ];
}

/* ------------------------------------------------------------------ */
/* Fixtures and categories                                              */
/* ------------------------------------------------------------------ */

export interface FixtureChange {
  id: string;
  name: string;
  categoryId: string | null;
  status: 'both' | 'new' | 'removed';
  passedA: number;
  passedB: number;
  stopsA: number;
  stopsB: number;
  /** Day-by-day "% who walk past" (all shoppers only; per-day data is not split by shopper type). */
  c: Consistency;
  /** The fixture moved or changed size between the layouts. */
  moved: boolean;
}

const perDayPassedPct = (r: SimulationResult, k: number) => {
  const ps = r.ensemble?.perSeed;
  return ps?.fixtures[k] ? ps.fixtures[k].shoppersPassed.map((v, i) => (ps.kpis.visitors[i] > 0 ? (v / ps.kpis.visitors[i]) * 100 : 0)) : undefined;
};

export function fixtureChanges(a: SimulationResult, b: SimulationResult, f: ShopperFilter): FixtureChange[] {
  const ra = fixtureRows(a, f);
  const rb = fixtureRows(b, f);
  const ib = new Map(rb.map((x, k) => [x.id, k]));
  const ia = new Map(ra.map((x, k) => [x.id, k]));
  const objA = new Map((a.layout?.objects ?? []).map((o) => [o.id, o]));
  const objB = new Map((b.layout?.objects ?? []).map((o) => [o.id, o]));
  const out: FixtureChange[] = ra.map((x, k) => {
    const j = ib.get(x.id);
    const y = j === undefined ? undefined : rb[j];
    const oa = objA.get(x.id);
    const ob = objB.get(x.id);
    const moved = !!(oa && ob && (Math.abs(oa.x - ob.x) > 0.05 || Math.abs(oa.y - ob.y) > 0.05 || oa.rotation !== ob.rotation || Math.abs(oa.width - ob.width) > 0.05 || Math.abs(oa.depth - ob.depth) > 0.05));
    return {
      id: x.id, name: x.name, categoryId: x.categoryId, status: y ? 'both' : 'new',
      passedA: x.passedPct, passedB: y?.passedPct ?? NaN, stopsA: x.stops, stopsB: y?.stops ?? NaN,
      c: y && f === 'all' ? consistency(perDayPassedPct(a, k), perDayPassedPct(b, j!)) : consistency(undefined, undefined),
      moved,
    };
  });
  for (const y of rb) if (!ia.has(y.id)) out.push({ id: y.id, name: y.name, categoryId: y.categoryId, status: 'removed', passedA: NaN, passedB: y.passedPct, stopsA: NaN, stopsB: y.stops, c: consistency(undefined, undefined), moved: false });
  return out;
}

export interface CategoryChange {
  id: string;
  passedA: number;
  passedB: number;
  stoppedA: number;
  stoppedB: number;
  cPassed: Consistency;
  cStopped: Consistency;
}

export function categoryChanges(a: SimulationResult, b: SimulationResult, f: ShopperFilter): CategoryChange[] {
  const ca = categoryRows(a, f);
  const cb = new Map(categoryRows(b, f).map((x) => [x.id, x]));
  const idxB = new Map(b.categories.map((c, k) => [c.categoryId, k]));
  return ca.map((x, k) => {
    const y = cb.get(x.id);
    const j = idxB.get(x.id);
    const pa = a.ensemble?.perSeed?.categories[k];
    const pb = j === undefined ? undefined : b.ensemble?.perSeed?.categories[j];
    const all = f === 'all';
    return {
      id: x.id,
      passedA: x.passedPct, passedB: y?.passedPct ?? NaN, stoppedA: x.stoppedPct, stoppedB: y?.stoppedPct ?? NaN,
      cPassed: all ? consistency(pa?.passedPct, pb?.passedPct) : consistency(undefined, undefined),
      cStopped: all ? consistency(pa?.reachPct, pb?.reachPct) : consistency(undefined, undefined),
    };
  });
}

/** Per shopper type: time in store A vs B, day by day. */
export function missionTimes(a: SimulationResult, b: SimulationResult) {
  return MISSION_ORDER.map((m) => ({
    mission: m,
    visitors: visitorsOf(a, m),
    a: headline(a, m).timeInStoreMin.mean,
    b: headline(b, m).timeInStoreMin.mean,
    c: consistency(missionSeries(a, m, 'avgTimeInStoreMin'), missionSeries(b, m, 'avgTimeInStoreMin')),
  }));
}

/** Both results have per-day data for the day-by-day checks. */
export const dayByDay = (a: SimulationResult, b: SimulationResult) => !!a.ensemble?.perSeed && !!b.ensemble?.perSeed && replications(a) > 1 && matchedDemand(a, b);
