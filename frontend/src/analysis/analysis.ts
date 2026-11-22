/**
 * Analysis of a saved SimulationResult: heatmap colour scale, KPIs, observations, comparison and CSV export.
 * Pure functions (no React) so they can be tested. Everything here describes model output from assumed parameters.
 */
import { zoneAt } from '../domain/geometry';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { Category, FloorPlan, MissionType, SimulationResult } from '../domain/types';

/* ------------------------------------------------------------------ */
/* Heatmaps                                                            */
/* ------------------------------------------------------------------ */

export type HeatLayer = 'footfall' | 'dwell' | 'congestion' | 'exposure';

export const HEAT_LAYERS: { id: HeatLayer; label: string; unit: string; help: string }[] = [
  { id: 'footfall', label: 'Footfall', unit: 'entries', help: 'How many times shoppers walked into each 0.5 m cell.' },
  { id: 'dwell', label: 'Dwell', unit: 's browsing', help: 'Seconds shoppers spent browsing in each cell (planned and unplanned stops).' },
  { id: 'congestion', label: 'Congestion', unit: 's crowded', help: 'Shopper-seconds spent in the cell while sharing a 1 m² area with at least one other shopper.' },
  { id: 'exposure', label: 'Exposure', unit: 'exposure-s', help: 'Exposure built up by walkers standing in the cell: seconds × category attractiveness × closeness, summed over categories in view.' },
];

/**
 * Sequential ramp, one hue light → dark (dataviz reference blue, steps 100–700). Continuous magnitude: the lightest
 * step means "near zero" and may recede towards the floor. Zero cells are not painted at all.
 */
export const HEAT_RAMP = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b'];

/** Demand vs visits chart: two shades of the same hue, validated (ordinal) against the app's panel surface #eae8e6. */
export const DEMAND_COLOR = '#5598e7';
export const VISITS_COLOR = '#184f95';

export const gridOf = (r: SimulationResult, layer: HeatLayer): number[] | null => {
  const g = r.grids as Partial<SimulationResult['grids']>;
  const v = g[layer];
  return Array.isArray(v) && v.length === r.grids.cols * r.grids.rows ? v : null;
};

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Colour for t in [0, 1] along HEAT_RAMP (linear between neighbouring steps). */
export function rampColor(t: number): string {
  const x = Math.min(1, Math.max(0, t)) * (HEAT_RAMP.length - 1);
  const i = Math.min(HEAT_RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(HEAT_RAMP[i]);
  const b = hexToRgb(HEAT_RAMP[i + 1]);
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Linear scale from 0 to a cap at the 99th percentile of non-zero cells, so one extreme cell (often a doorway)
 * doesn't wash every other cell out. Values above the cap get the darkest step; the legend says "≥ cap".
 */
export function heatScale(values: readonly number[], percentile = 0.99) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  const max = nz.length ? nz[nz.length - 1] : 0;
  const cap = nz.length ? nz[Math.min(nz.length - 1, Math.floor(percentile * (nz.length - 1)))] : 0;
  return {
    max,
    cap,
    capped: cap < max,
    /** null for zero / empty cells (left unpainted). */
    color: (v: number) => (v > 0 && cap > 0 ? rampColor(v / cap) : null),
  };
}

/** The n highest cells of a grid, with plan coordinates of the cell centre. */
export function topCells(r: SimulationResult, layer: HeatLayer, n: number) {
  const g = gridOf(r, layer);
  if (!g) return [];
  const { cols, cell } = r.grids;
  return g
    .map((v, i) => ({ i, v }))
    .filter((c) => c.v > 0)
    .sort((a, b) => b.v - a.v || a.i - b.i)
    .slice(0, n)
    .map(({ i, v }) => ({ value: v, x: ((i % cols) + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell }));
}

/* ------------------------------------------------------------------ */
/* KPIs                                                                */
/* ------------------------------------------------------------------ */

export interface Kpis {
  visitors: number;
  avgTimeInStoreMin: number;
  avgCategories: number;
  avgPathM: number;
  peakConcurrent: number;
  balked: number;
  unplannedPerVisitor: number;
}

export function kpis(r: SimulationResult): Kpis {
  let t = 0;
  let n = 0;
  for (const m of MISSION_ORDER) {
    const mr = r.missions[m];
    t += mr.avgTimeInStoreSec * mr.finished;
    n += mr.finished;
  }
  return {
    visitors: r.counts.entered,
    avgTimeInStoreMin: n ? t / n / 60 : 0,
    avgCategories: r.avgCategoriesVisited,
    avgPathM: r.avgPathMetres,
    peakConcurrent: r.peakConcurrent,
    balked: r.counts.balked,
    unplannedPerVisitor: r.counts.entered ? (r.counts.impulseStops ?? 0) / r.counts.entered : 0,
  };
}

/** Demand weight share (%) per category id, as recorded when the run was made (not today's weights). */
export function weightShares(r: SimulationResult): Map<string, number> {
  const w = r.meta.params.categoryWeights;
  const total = w.reduce((s, c) => s + Math.max(0, c.weightPct), 0);
  return new Map(w.map((c) => [c.id, total > 0 ? (Math.max(0, c.weightPct) / total) * 100 : 0]));
}

export const categoryName = (r: SimulationResult, id: string, cats: readonly Category[]) =>
  cats.find((c) => c.id === id)?.name ?? r.meta.params.categoryWeights.find((c) => c.id === id)?.name ?? id;

/* ------------------------------------------------------------------ */
/* Observations                                                        */
/* ------------------------------------------------------------------ */

export interface Observation {
  id: string;
  tone: 'info' | 'warn';
  title: string;
  evidence: string;
  /** Heatmap layer that shows it, if any. */
  layer?: HeatLayer;
}

/** Thresholds for observations (illustrative; adjust as needed). */
export const OBS = { demandGapPts: 5, lowReachPct: 20, seenShare: 0.5, lowStopFactor: 0.6, minStopsForBest: 10, crowdedSkipShare: 0.02, timeoutShare: 0.01 };

const pct = (v: number, d = 1) => `${v.toFixed(d)}%`;

/**
 * Factual, evidence-linked observations about one run. They describe what the model produced; they are not
 * recommendations and don't claim causes. `fp` (the current plan) is used only to name zones, and only when the
 * run was made on the current layout version.
 */
export function observations(r: SimulationResult, cats: readonly Category[], fp: FloorPlan | null): Observation[] {
  const out: Observation[] = [];
  const name = (id: string) => categoryName(r, id, cats);
  const entered = r.counts.entered;
  const ws = weightShares(r);
  const attr = new Map(r.meta.params.attractiveness.map((a) => [a.id, a.score]));

  // Problems first.
  if (r.counts.stuck > 0) out.push({ id: 'stuck', tone: 'warn', title: `${r.counts.stuck} shopper(s) never reached an exit`, evidence: 'The engine removed them at its safety limit. Check that every exit can be reached from the shop floor.' });
  if (r.counts.balked > 0)
    out.push({ id: 'balked', tone: 'warn', title: `${r.counts.balked} shoppers gave up at the entrance`, evidence: `${pct((r.counts.balked / Math.max(1, r.counts.arrived)) * 100)} of arrivals; the store reached its cap of ${r.config.maxConcurrent} concurrent shoppers (peak ${r.peakConcurrent}).` });
  if (r.counts.routeFailures > 0) {
    const bad = r.categories.filter((c) => c.routeFailures > 0).map((c) => name(c.categoryId));
    out.push({ id: 'route', tone: 'warn', title: `Some categories could not be reached`, evidence: `${r.counts.routeFailures} destination choices had no walkable route (${bad.join(', ')}). Check walls, blocked walkpaths and zone placement.` });
  }
  if (entered && r.counts.timeouts / entered > OBS.timeoutShare)
    out.push({ id: 'timeouts', tone: 'warn', title: `${r.counts.timeouts} shoppers ran out of time`, evidence: `${pct((r.counts.timeouts / entered) * 100)} of visitors exceeded 3× their mission's expected trip time and headed for the exit.` });
  if (entered && (r.counts.crowdedSkips ?? 0) / entered > OBS.crowdedSkipShare)
    out.push({ id: 'shelves', tone: 'warn', title: 'Shelves were often full', evidence: `${r.counts.crowdedSkips} times a shopper found every browse spot of their chosen category taken and went elsewhere.` });

  // Demand vs actual visits.
  for (const c of r.categories) {
    const w = ws.get(c.categoryId) ?? 0;
    const gap = c.trafficSharePct - w;
    if (Math.abs(gap) < OBS.demandGapPts) continue;
    const a = attr.get(c.categoryId);
    out.push({
      id: `gap-${c.categoryId}`,
      tone: 'info',
      title: `${name(c.categoryId)} gets ${gap > 0 ? 'more' : 'fewer'} visits than its demand weight`,
      evidence: `Weight ${pct(w)} → ${pct(c.trafficSharePct)} of visits (${gap > 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)} pts).${a !== undefined ? ` Layout attractiveness score ${a.toFixed(2)}.` : ''}`,
      layer: 'dwell',
    });
  }

  // Reach.
  for (const c of r.categories)
    if (entered && c.reachPct < OBS.lowReachPct && (ws.get(c.categoryId) ?? 0) > 0)
      out.push({ id: `reach-${c.categoryId}`, tone: 'info', title: `Few shoppers reach ${name(c.categoryId)}`, evidence: `Only ${pct(c.reachPct, 0)} of visitors browsed it.`, layer: 'footfall' });

  // Exposure: seen a lot but rarely stopped at; best at catching passers-by.
  const withStops = r.categories.filter((c) => (c.exposedShoppers ?? 0) > 0);
  const rates = withStops.map((c) => c.stopRatePct ?? 0).sort((a, b) => a - b);
  const median = rates.length ? rates[Math.floor((rates.length - 1) / 2)] : 0;
  if (entered && median > 0)
    for (const c of withStops)
      if ((c.exposedShoppers ?? 0) / entered >= OBS.seenShare && (c.stopRatePct ?? 0) < median * OBS.lowStopFactor)
        out.push({
          id: `seen-${c.categoryId}`,
          tone: 'info',
          title: `${name(c.categoryId)} is seen often but rarely stopped at`,
          evidence: `Seen by ${pct(((c.exposedShoppers ?? 0) / entered) * 100, 0)} of visitors while walking; ${pct(c.stopRatePct ?? 0)} of them stopped (median across categories ${pct(median)}).${attr.has(c.categoryId) ? ` Attractiveness score ${attr.get(c.categoryId)!.toFixed(2)}.` : ''}`,
          layer: 'exposure',
        });
  const best = [...withStops].filter((c) => (c.impulseStops ?? 0) >= OBS.minStopsForBest).sort((a, b) => (b.stopRatePct ?? 0) - (a.stopRatePct ?? 0))[0];
  if (best)
    out.push({ id: `best-${best.categoryId}`, tone: 'info', title: `${name(best.categoryId)} catches passers-by best`, evidence: `${pct(best.stopRatePct ?? 0)} of shoppers who saw it stopped unplanned (${best.impulseStops} stops, ${best.conversions ?? 0} became full visits).`, layer: 'exposure' });

  // Congestion hotspot.
  const hot = topCells(r, 'congestion', 1)[0];
  if (hot) {
    const total = (gridOf(r, 'congestion') ?? []).reduce((s, v) => s + v, 0);
    const zone = fp && fp.layoutVersion === r.meta.layoutVersion ? zoneAt(hot, fp.zones) : undefined;
    const where = zone ? `in ${zone.name}` : `around (${hot.x.toFixed(1)} m, ${hot.y.toFixed(1)} m)`;
    out.push({
      id: 'hotspot',
      tone: 'info',
      title: `Most crowded spot: ${where}`,
      evidence: `${Math.round(hot.value)} crowded shopper-seconds in one 0.5 m cell; ${(total / 3600).toFixed(1)} crowded shopper-hours in the whole store.`,
      layer: 'congestion',
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Comparison                                                          */
/* ------------------------------------------------------------------ */

/**
 * Two runs are on matched demand when the same shoppers came through the door: same seed, scenario mix, arrivals
 * and duration. Then differences come from the layout or behaviour, not from who showed up.
 */
export function matchedDemand(a: SimulationResult, b: SimulationResult): boolean {
  return (
    a.meta.seed === b.meta.seed &&
    a.config.arrivalsPerHour === b.config.arrivalsPerHour &&
    a.config.durationSec === b.config.durationSec &&
    MISSION_ORDER.every((m) => a.meta.params.missionMix[m] === b.meta.params.missionMix[m])
  );
}

export function kpiDelta(a: Kpis, base: Kpis): Kpis {
  return Object.fromEntries(Object.keys(a).map((k) => [k, a[k as keyof Kpis] - base[k as keyof Kpis]])) as unknown as Kpis;
}

/** Share-of-visits change per category id (points), for categories present in both runs. */
export function shareDeltas(a: SimulationResult, base: SimulationResult): Map<string, number> {
  const b = new Map(base.categories.map((c) => [c.categoryId, c.trafficSharePct]));
  return new Map(a.categories.filter((c) => b.has(c.categoryId)).map((c) => [c.categoryId, c.trafficSharePct - b.get(c.categoryId)!]));
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

const csvCell = (v: string | number) => {
  const s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRow = (cells: (string | number)[]) => cells.map(csvCell).join(',');

/** Metrics as CSV: run details, summary, one row per category, one row per mission. */
export function resultCsv(r: SimulationResult, cats: readonly Category[]): string {
  const k = kpis(r);
  const ws = weightShares(r);
  const lines: string[] = [
    csvRow(['section', 'note']),
    csvRow(['run', `Simulated model output, not observed data. Scenario "${r.meta.scenarioName}", seed ${r.meta.seed}, layout v${r.meta.layoutVersion}, engine ${r.meta.engineVersion}`]),
    csvRow(['demand', r.meta.params.demand ? `Area: ${r.meta.params.demand.area}; ${r.meta.params.demand.window}; expected visitors ${Math.round(r.meta.params.demand.expectedVisitors)} (illustrative location / day / time-of-day assumptions)` : 'Flat arrivals, preset mix (no location or day adjustment)']),
    '',
    csvRow(['metric', 'value']),
    csvRow(['arrived', r.counts.arrived]),
    csvRow(['visitors (entered)', k.visitors]),
    csvRow(['balked', r.counts.balked]),
    csvRow(['avg time in store (min)', k.avgTimeInStoreMin]),
    csvRow(['avg categories visited', k.avgCategories]),
    csvRow(['avg path (m)', k.avgPathM]),
    csvRow(['peak concurrent', k.peakConcurrent]),
    csvRow(['unplanned stops', r.counts.impulseStops ?? 0]),
    csvRow(['conversions', r.counts.conversions ?? 0]),
    csvRow(['route failures', r.counts.routeFailures]),
    csvRow(['timeouts', r.counts.timeouts]),
    '',
    csvRow(['category', 'demand weight %', 'visits', 'converted visits', 'share of visits %', 'reach %', 'avg dwell per visit (s)', 'exposed shoppers', 'unplanned stops', 'stop rate %', 'conversion rate %', 'shelf busy', 'planned dwell (s)', 'unplanned dwell (s)']),
    ...r.categories.map((c) =>
      csvRow([
        categoryName(r, c.categoryId, cats), ws.get(c.categoryId) ?? 0, c.visits, c.conversions ?? 0, c.trafficSharePct, c.reachPct, c.avgDwellSec,
        c.exposedShoppers ?? 0, c.impulseStops ?? 0, c.stopRatePct ?? 0, c.conversionRatePct ?? 0, c.shelfBusy ?? 0, c.plannedDwellSec ?? 0, c.unplannedDwellSec ?? 0,
      ]),
    ),
    '',
    csvRow(['mission', 'mix %', 'arrived', 'entered', 'balked', 'avg time in store (min)', 'avg categories visited', 'unplanned stops per shopper', 'timeouts']),
    ...MISSION_ORDER.map((m: MissionType) => {
      const mr = r.missions[m];
      return csvRow([MISSIONS[m].label, r.meta.params.missionMix[m], mr.arrived, mr.entered, mr.balked, mr.avgTimeInStoreSec / 60, mr.avgCategoriesVisited, mr.avgImpulseStops ?? 0, mr.timeouts]);
    }),
  ];
  return lines.join('\r\n') + '\r\n';
}
