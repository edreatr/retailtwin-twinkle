/**
 * Single-layout analysis for designers: exposure (how many shoppers walk past), stops, a plain diagnosis per fixture,
 * category exposure vs stopping, and headline numbers, all for one shopper type or for everyone.
 *
 * Trust: exposure, passes, crowding and paths come from the layout. Planned stops (and so stop counts and category
 * shares) mostly follow the category demand weights the user entered. `TRUST` labels each measure so the page can say so.
 */
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { FloorPlan, MissionType, SimulationResult, Stat } from '../domain/types';
import { fixtureStats, kpis, replications } from './analysis';

export type ShopperFilter = 'all' | MissionType;
export type Trust = 'layout' | 'demand';

export const TRUST: Record<Trust, { label: string; help: string }> = {
  layout: { label: 'Layout', help: 'Comes from routes, distances and crowding: the layout. Good for comparing designs.' },
  demand: { label: 'Follows demand inputs', help: 'Mostly reflects the category weights you entered (shoppers choose what to buy from them). Compare layouts with the same weights.' },
};

export const filterLabel = (f: ShopperFilter) => (f === 'all' ? 'All shoppers' : `${MISSIONS[f].label} shoppers`);

const one = (v: number): Stat => ({ mean: v, min: v, max: v });
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

/** Visitors of this shopper type (mean over replications). */
export function visitorsOf(r: SimulationResult, f: ShopperFilter): number {
  if (f === 'all') return kpis(r).visitors.mean;
  return r.ensemble?.missions?.[f]?.visitors?.mean ?? r.missions[f].entered;
}

/** Whether the result has the 0.10.1 data (distinct shoppers, per-mission split). Older results lack it. */
export const hasExposure = (r: SimulationResult) => r.fixtures.some((x) => x.shoppersPassed !== undefined);

/* ------------------------------------------------------------------ */
/* Headline numbers                                                     */
/* ------------------------------------------------------------------ */

export interface Headline {
  visitors: Stat;
  timeInStoreMin: Stat;
  stops: Stat;
  unplannedStops: Stat;
  pathM: Stat;
  /** Quick-trip time: friction for goal-directed shoppers (same whatever the filter). */
  quickTripMin: Stat;
}

export function headline(r: SimulationResult, f: ShopperFilter): Headline {
  const k = kpis(r);
  const ms = r.ensemble?.missions;
  const quick = ms?.quick?.avgTimeInStoreMin ?? one(r.missions.quick.avgTimeInStoreSec / 60);
  if (f === 'all') return { visitors: k.visitors, timeInStoreMin: k.avgTimeInStoreMin, stops: k.avgStops, unplannedStops: k.avgUnplannedStops, pathM: k.avgPathM, quickTripMin: quick };
  const m = ms?.[f];
  const mr = r.missions[f];
  return {
    visitors: m?.visitors ?? one(mr.entered),
    timeInStoreMin: m?.avgTimeInStoreMin ?? one(mr.avgTimeInStoreSec / 60),
    stops: m?.avgStops ?? one(mr.avgStops),
    unplannedStops: m?.avgUnplannedStops ?? one(mr.avgUnplannedStops),
    pathM: m?.avgPathM ?? one(mr.avgPathMetres),
    quickTripMin: quick,
  };
}

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

export interface FixtureRow {
  id: string;
  name: string;
  categoryId: string | null;
  passes: number;
  /** % of this shopper type's visitors who walked past it (exposure). NaN when the result predates 0.10.1. */
  passedPct: number;
  /** Range of passedPct over replications ("all" only), when known. */
  passedPctRange?: [number, number];
  plannedStops: number;
  unplannedStops: number;
  stops: number;
  /** Unplanned stops per pass. */
  stopsPerPass: number;
  skips: number;
  /** Crowding turned shoppers away in every replication. */
  skipsEveryRun: boolean;
  avgDwellSec: number;
  peak: number;
  unreachable: boolean;
  /** Share of this fixture's passes made by quick-trip shoppers (to explain low stopping). */
  quickShareOfPasses: number;
}

export function fixtureRows(r: SimulationResult, f: ShopperFilter): FixtureRow[] {
  const stats = fixtureStats(r);
  const vis = visitorsOf(r, f);
  const perSeed = r.ensemble?.perSeed;
  const seedVisitors = perSeed?.kpis.visitors;
  return r.fixtures.map((raw, k) => {
    const st = stats.find((s) => s.fixtureId === raw.fixtureId) ?? stats[k];
    const ensBm = r.ensemble?.fixtures[k]?.byMission;
    const bm = ensBm ?? raw.byMission;
    const quickPasses = bm?.quick?.passes ?? 0;
    const allPasses = bm ? MISSION_ORDER.reduce((s, m) => s + (bm[m]?.passes ?? 0), 0) : 0;
    let passes: number, planned: number, unplanned: number, skips: number, shoppers: number | undefined;
    if (f === 'all') {
      passes = st.passes.mean;
      planned = st.stops.mean - st.unplannedStops.mean;
      unplanned = st.unplannedStops.mean;
      skips = st.congestionSkips.mean;
      shoppers = st.shoppersPassed?.mean ?? raw.shoppersPassed;
    } else {
      const x = bm?.[f];
      passes = x?.passes ?? 0;
      planned = x?.plannedStops ?? 0;
      unplanned = x?.unplannedStops ?? 0;
      skips = x?.congestionSkips ?? 0;
      shoppers = x?.shoppersPassed;
    }
    let range: [number, number] | undefined;
    if (f === 'all' && perSeed && seedVisitors && perSeed.fixtures[k]) {
      const ps = perSeed.fixtures[k].shoppersPassed.map((v, i) => pct(v, seedVisitors[i]));
      range = [Math.min(...ps), Math.max(...ps)];
    }
    return {
      id: raw.fixtureId,
      name: raw.name,
      categoryId: raw.categoryId,
      passes,
      passedPct: shoppers === undefined ? NaN : pct(shoppers, vis),
      passedPctRange: range,
      plannedStops: planned,
      unplannedStops: unplanned,
      stops: planned + unplanned,
      stopsPerPass: passes > 0 ? unplanned / passes : 0,
      skips,
      skipsEveryRun: f === 'all' ? st.congestionSkips.min > 0 : skips > 0 && replications(r) === 1,
      avgDwellSec: st.avgDwellSec.mean,
      peak: st.peakOccupancy.max,
      unreachable: raw.unreachable,
      quickShareOfPasses: allPasses > 0 ? quickPasses / allPasses : 0,
    };
  });
}

const median = (xs: number[]) => {
  const s = xs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export interface Typical {
  passedPct: number;
  stopsPerPass: number;
  /** Quick-trip share of all passes in the store. */
  quickShareOfPasses: number;
}

export function typical(rows: FixtureRow[]): Typical {
  const ok = rows.filter((x) => !x.unreachable);
  const passes = ok.reduce((s, x) => s + x.passes, 0);
  return {
    passedPct: median(ok.map((x) => x.passedPct)),
    stopsPerPass: median(ok.filter((x) => x.passes > 0).map((x) => x.stopsPerPass)),
    quickShareOfPasses: passes > 0 ? ok.reduce((s, x) => s + x.quickShareOfPasses * x.passes, 0) / passes : 0,
  };
}

export type DiagnosisKind = 'unreachable' | 'crowded' | 'unseen' | 'passed-not-stopped' | 'well-placed' | 'average' | 'no-data';

export interface Diagnosis {
  kind: DiagnosisKind;
  tone: 'bad' | 'warn' | 'ok' | 'neutral';
  title: string;
  detail: string;
  action?: string;
}

/** Thresholds (assumptions; tune as needed). */
export const DIAG = { unseenShare: 0.5, lowStopShare: 0.6, quickHeavyPts: 15 };

const f0 = (v: number) => `${Math.round(v)}%`;

/** A plain-language reading of one fixture, pointing at a design action. */
export function diagnose(x: FixtureRow, t: Typical, attractivenessOn: boolean): Diagnosis {
  if (x.unreachable) return { kind: 'unreachable', tone: 'bad', title: 'No shopper can reach it', detail: 'There is no walkable route to its front from an entrance.', action: 'Open an aisle to it, or move it.' };
  if (x.skipsEveryRun) return {
    kind: 'crowded', tone: 'warn', title: 'Shoppers turn away when it is full',
    detail: `About ${Math.round(x.skips)} stops per run are skipped because too many people are already there (up to ${x.peak} at once).`,
    action: 'Widen the aisle in front, add frontage for this category, or move it off the busiest route.',
  };
  if (!Number.isFinite(x.passedPct)) return { kind: 'no-data', tone: 'neutral', title: 'Exposure not recorded', detail: 'This result is from an older engine. Re-run the simulation to see how many shoppers walk past.' };
  if (t.passedPct > 0 && x.passedPct < DIAG.unseenShare * t.passedPct) return {
    kind: 'unseen', tone: 'warn', title: 'Few shoppers see it',
    detail: `${f0(x.passedPct)} of shoppers walk past it; a typical fixture gets ${f0(t.passedPct)}.`,
    action: 'Move it onto a main route, for example between the entrance and a popular category, or use it for stock people seek out anyway.',
  };
  if (x.passedPct >= t.passedPct && t.stopsPerPass > 0 && x.passes > 0 && x.stopsPerPass < DIAG.lowStopShare * t.stopsPerPass) {
    const quickHeavy = (x.quickShareOfPasses - t.quickShareOfPasses) * 100 >= DIAG.quickHeavyPts;
    return {
      kind: 'passed-not-stopped', tone: 'neutral', title: 'Many pass, few stop',
      detail: quickHeavy
        ? `${f0(x.quickShareOfPasses * 100)} of the people passing are quick-trip shoppers (store average ${f0(t.quickShareOfPasses * 100)}), who rarely stop.`
        : attractivenessOn
          ? 'Passers-by stop here less often than at a typical fixture.'
          : 'Passers-by stop here less often than at a typical fixture. The model treats every display alike, so this comes from who passes, not from the display.',
      action: quickHeavy ? 'Good spot for grab-and-go stock; put browse-heavy stock where exploratory and social shoppers walk.' : 'Check the display and sightlines in the real store before moving it.',
    };
  }
  if (x.passedPct >= t.passedPct) return { kind: 'well-placed', tone: 'ok', title: 'Well placed', detail: `${f0(x.passedPct)} of shoppers walk past it, above the typical ${f0(t.passedPct)}.` };
  return { kind: 'average', tone: 'neutral', title: 'Average exposure', detail: `${f0(x.passedPct)} of shoppers walk past it; a typical fixture gets ${f0(t.passedPct)}.` };
}

/* ------------------------------------------------------------------ */
/* Categories                                                          */
/* ------------------------------------------------------------------ */

export interface CategoryRow {
  id: string;
  /** % of visitors who walked past any of its fixtures (layout). NaN before 0.10.1. */
  passedPct: number;
  /** % of visitors who stopped there at least once (follows demand). */
  stoppedPct: number;
  stops: number;
  sharePct: number;
}

export function categoryRows(r: SimulationResult, f: ShopperFilter): CategoryRow[] {
  const vis = visitorsOf(r, f);
  return r.categories.map((raw, k) => {
    const e = r.ensemble?.categories[k];
    if (f === 'all') {
      return {
        id: raw.categoryId,
        passedPct: e?.passedPct?.mean ?? raw.passedPct ?? NaN,
        stoppedPct: e?.reachPct?.mean ?? raw.reachPct,
        stops: e?.stops.mean ?? raw.stops,
        sharePct: e?.trafficSharePct.mean ?? raw.trafficSharePct,
      };
    }
    const x = (e?.byMission ?? raw.byMission)?.[f];
    const totalStops = r.categories.reduce((s, _, j) => s + (((r.ensemble?.categories[j]?.byMission ?? r.categories[j].byMission)?.[f]?.stops) ?? 0), 0);
    return {
      id: raw.categoryId,
      passedPct: x ? pct(x.shoppersPassed, vis) : NaN,
      stoppedPct: x ? pct(x.shoppersStopped, vis) : NaN,
      stops: x?.stops ?? 0,
      sharePct: x ? pct(x.stops, totalStops) : 0,
    };
  });
}

/** The plan a result ran on: its saved snapshot, else the current plan (when it is the same version). */
export function planOf(r: SimulationResult, current: FloorPlan): FloorPlan | null {
  if (r.layout) return { ...current, ...r.layout, underlay: null, model3d: current.model3d };
  return r.meta.layoutVersion === current.layoutVersion ? current : null;
}
