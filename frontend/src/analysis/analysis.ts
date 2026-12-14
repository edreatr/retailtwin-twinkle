/**
 * Analysis of a saved SimulationResult: heatmap colour scale, KPIs (mean and range over replications), design notes,
 * comparison and CSV export. Pure functions (no React) so they can be tested. Everything here describes model output
 * from assumed parameters; design notes are hypotheses to check, not findings about real shoppers.
 */
import { zoneAt } from '../domain/geometry';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { Category, EnsembleSummary, FloorPlan, MissionType, SimulationResult, Stat, Zone } from '../domain/types';
import { zoneLabel } from '../domain/categories';
import { timeInStoreMin } from '../sim/ensemble';
import { PARTIES_PER_COUNTER_HOUR } from '../sim/engine';

/* ------------------------------------------------------------------ */
/* Heatmaps                                                            */
/* ------------------------------------------------------------------ */

export type HeatLayer = 'footfall' | 'dwell' | 'congestion';

export const HEAT_LAYERS: { id: HeatLayer; label: string; unit: string; help: string }[] = [
  { id: 'footfall', label: 'Footfall', unit: 'entries', help: 'How many times shoppers walked into each 0.5 m cell (first replication).' },
  { id: 'dwell', label: 'Dwell', unit: 's stopped', help: 'Seconds shoppers spent stopped in each cell: planned and unplanned stops (first replication). Checkout queueing and paying are not included.' },
  { id: 'congestion', label: 'Congestion', unit: 's crowded', help: 'Shopper-seconds in the cell while sharing a 1 m² area with someone else (first replication).' },
];

/** Sequential ramp, one hue light → dark. Zero cells are not painted at all. */
export const HEAT_RAMP = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b'];

/** Demand vs stops chart: two shades of the same hue, validated against the app's panel surface #eae8e6. */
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

export function rampColor(t: number): string {
  const x = Math.min(1, Math.max(0, t)) * (HEAT_RAMP.length - 1);
  const i = Math.min(HEAT_RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(HEAT_RAMP[i]);
  const b = hexToRgb(HEAT_RAMP[i + 1]);
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Linear scale from 0 to a cap at the 99th percentile of non-zero cells, so one extreme cell doesn't wash out the rest. */
export function heatScale(values: readonly number[], percentile = 0.99) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  const max = nz.length ? nz[nz.length - 1] : 0;
  const cap = nz.length ? nz[Math.min(nz.length - 1, Math.floor(percentile * (nz.length - 1)))] : 0;
  return { max, cap, capped: cap < max, color: (v: number) => (v > 0 && cap > 0 ? rampColor(v / cap) : null) };
}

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

export type KpiKey = keyof EnsembleSummary['kpis'];
export type Kpis = Record<KpiKey, Stat>;

const one = (v: number): Stat => ({ mean: v, min: v, max: v });

/** Mean and range over replications; a single-seed result has min = max = mean. */
export function kpis(r: SimulationResult): Kpis {
  if (r.ensemble) return r.ensemble.kpis;
  return {
    visitors: one(r.counts.entered),
    avgTimeInStoreMin: one(timeInStoreMin(r)),
    avgStops: one(r.avgStops),
    avgUnplannedStops: one(r.avgUnplannedStops),
    avgPathM: one(r.avgPathMetres),
    peakConcurrent: one(r.peakConcurrent),
    balked: one(r.counts.balked),
    congestionSkips: one(r.counts.congestionSkips),
  };
}

export const replications = (r: SimulationResult) => r.ensemble?.seeds.length ?? 1;

/** Per-fixture stats: from the ensemble when there is one, else from the single run. */
export function fixtureStats(r: SimulationResult): EnsembleSummary['fixtures'] {
  if (r.ensemble) return r.ensemble.fixtures;
  return r.fixtures.map((f) => ({
    fixtureId: f.fixtureId, name: f.name, categoryId: f.categoryId, passes: one(f.passes), stops: one(f.stops), unplannedStops: one(f.unplannedStops),
    congestionSkips: one(f.congestionSkips), avgDwellSec: one(f.avgDwellSec), peakOccupancy: one(f.peakOccupancy),
  }));
}

export function categoryStats(r: SimulationResult): EnsembleSummary['categories'] {
  if (r.ensemble) return r.ensemble.categories;
  return r.categories.map((c) => ({
    categoryId: c.categoryId, stops: one(c.stops), visits: one(c.visits), unplannedStops: one(c.unplannedStops), passes: one(c.passes),
    congestionSkips: one(c.congestionSkips), trafficSharePct: one(c.trafficSharePct),
  }));
}

/** Demand weight share (%) per category id, as used by the run. */
export function weightShares(r: SimulationResult): Map<string, number> {
  const w = r.meta.params.categoryWeights;
  const total = w.reduce((s, c) => s + Math.max(0, c.weightPct), 0);
  return new Map(w.map((c) => [c.id, total > 0 ? (Math.max(0, c.weightPct) / total) * 100 : 0]));
}

/** The category's name; with `zones`, labelled by its zone name(s) first ("Front · Running shoes"). CSV exports pass no
 *  zones and get the category alone. */
export const categoryName = (r: SimulationResult, id: string | null, cats: readonly Category[], zones?: readonly Zone[]) => {
  if (id === null) return 'Unassigned';
  const name = cats.find((c) => c.id === id)?.name ?? r.meta.params.categoryWeights.find((c) => c.id === id)?.name ?? id;
  const label = zones ? zoneLabel(id, zones) : null;
  return label && label.toLowerCase() !== name.toLowerCase() ? `${label} · ${name}` : name;
};

export const rangeWidth = (s: Stat) => s.max - s.min;

/** "12.3 (10.1–14.0)" — mean with its range over replications; just the mean when there is no spread. */
export function fmtStat(s: Stat, digits = 1): string {
  const f = (v: number) => v.toFixed(digits);
  return s.max - s.min > 0 ? `${f(s.mean)} (${f(s.min)}–${f(s.max)})` : f(s.mean);
}

/* ------------------------------------------------------------------ */
/* Design notes                                                        */
/* ------------------------------------------------------------------ */

export type Priority = 'high' | 'medium' | 'low';

export interface DesignNote {
  id: string;
  tone: 'warn' | 'info';
  /**
   * How urgent the change is. high: shoppers are blocked, turned away or cannot reach something; medium: shoppers miss
   * fixtures or categories they would want; low: worth a look, but not hurting shoppers much.
   */
  priority: Priority;
  /** What the model shows. */
  finding: string;
  /** The numbers behind it, with their range over replications. */
  evidence: string;
  /** What a designer could change. A hypothesis to test, never a forecast. */
  change?: string;
  layer?: HeatLayer;
}

/** Thresholds for design notes (judgement calls; documented in docs/MODEL.md). */
export const NOTES = { demandGapPts: 2, coldPassShare: 0.25, minPassesForCold: 1, checkoutGaveUpShare: 0.02 };

const pct = (v: number, d = 1) => `${v.toFixed(d)}%`;

/**
 * A fixture name people can recognise: imported names lose their import markers ("(check)" for a guessed type, "×3"
 * for pieces joined into one run), "Display / counter" becomes "Display", and the zone is added when known:
 * "Display / counter 4 ×3 (check)" in the Skincare zone → "Display 4, Skincare zone".
 */
export function niceName(name: string, zoneName?: string | null): string {
  const base = name.replace(/\s*\(check\)\s*/gi, ' ').replace(/\s*×\s*\d+/g, '').replace(/display\s*\/\s*counter/gi, 'Display').replace(/\s+/g, ' ').trim() || 'Fixture';
  const z = zoneName?.trim();
  return z && !base.toLowerCase().includes(z.toLowerCase().replace(/\s*zone$/, '')) ? `${base}, ${z}` : base;
}

/**
 * Evidence-linked notes about one result, written for a store designer: what the layout does to shoppers in the model,
 * and what could be changed. A note is only made when the effect is larger than the spread between replications, so
 * seed noise is not reported as a layout effect. Notes rest only on what the model represents (routes, distance,
 * crowding); with fixture attractiveness off, the model says nothing about displays or products, so no note does either.
 */
export function designNotes(r: SimulationResult, cats: readonly Category[], fp: FloorPlan | null): DesignNote[] {
  const out: DesignNote[] = [];
  const name = (id: string | null) => categoryName(r, id, cats);
  const objZone = new Map((fp?.objects ?? []).map((o) => [o.id, fp ? zoneAt(o, fp.zones)?.name : undefined]));
  const fixName = (f: { fixtureId: string; name: string }) => niceName(f.name, objZone.get(f.fixtureId));
  const n = replications(r);
  const per = n > 1 ? `per run, mean of ${n} replications (range)` : 'single replication — run the full simulation for a range';

  // Problems first.
  if (r.counts.stuck > 0) out.push({ id: 'stuck', tone: 'warn', priority: 'high', finding: `${r.counts.stuck} shopper(s) never reached an exit`, evidence: 'The engine removed them at its safety limit.', change: 'Check that every exit can be reached from the shop floor.' });
  const unreachable = r.fixtures.filter((f) => f.unreachable);
  if (unreachable.length)
    out.push({ id: 'unreachable', tone: 'warn', priority: 'high', finding: unreachable.length === 1 ? `${niceName(unreachable[0].name, objZone.get(unreachable[0].fixtureId))} can't be reached` : `${unreachable.length} fixtures can't be reached`, evidence: unreachable.map((f) => niceName(f.name, objZone.get(f.fixtureId))).join(', '), change: 'Open an aisle to them or move them; shoppers never draw them as targets.' });
  if (r.counts.balked > 0)
    out.push({ id: 'balked', tone: 'warn', priority: 'high', finding: `${r.counts.balked} shoppers gave up at the entrance`, evidence: `${pct((r.counts.balked / Math.max(1, r.counts.arrived)) * 100)} of arrivals in the first replication; the store hit its cap of ${r.config.maxConcurrent} (peak ${r.peakConcurrent}).`, change: 'The cap is the fire-code limit (floor area ÷ 5 m² per person) unless you set your own: raise it in Scenario if the real limit is higher, or shorten trips and checkout waits.' });
  // No card for shoppers sent out at the 2-hour safety limit: it names nothing a designer can change. Long checkout
  // lines (the usual cause) have their own note below; closed-in fixtures have "can't be reached". The count stays in the CSV.

  // Checkout line: shoppers who meant to buy but left because the line was longer than they would wait.
  const co = r.checkout;
  const gaveUp = Math.round(co?.gaveUp ?? 0);
  if (co && gaveUp > 0 && gaveUp / Math.max(1, co.people + gaveUp) >= NOTES.checkoutGaveUpShare) {
    const tills = co.counters.length;
    out.push({
      id: 'checkout-line', tone: 'warn', priority: 'high',
      finding: `${gaveUp} shoppers gave up queueing to pay`,
      evidence: `They meant to buy but left without paying: the line was longer than they would wait (5–15 min). ${tills} checkout counter${tills === 1 ? '' : 's'} served about ${Math.round(co.parties)} parties; the average wait was ${Math.round(co.avgWaitSec / 60)} min and the line reached ${co.peakQueue} parties. One counter serves about ${PARTIES_PER_COUNTER_HOUR} parties an hour.`,
      change: tills === 1 ? 'Add checkout counters: more tills in the cashier area, or a second checkout elsewhere.' : 'Add checkout counters, or spread them out so the line does not all form in one place.',
      layer: 'congestion',
    });
  }

  const fs = fixtureStats(r);
  // Crowding: fixtures where shoppers turned away in every replication.
  const crowded = fs.filter((f) => f.congestionSkips.min > 0).sort((a, b) => b.congestionSkips.mean - a.congestionSkips.mean);
  for (const f of crowded.slice(0, 3))
    out.push({
      id: `crowd-${f.fixtureId}`, tone: 'warn', priority: 'high',
      finding: `${fixName(f)} gets too crowded`,
      evidence: `${fmtStat(f.congestionSkips)} skipped stops (${per}); up to ${f.peakOccupancy.max} people stopped there at once.`,
      change: `Give ${name(f.categoryId)} more frontage (a second fixture), widen the aisle in front, or move it off the busiest route.`,
      layer: 'congestion',
    });

  // Cold fixtures: rarely passed in every replication, compared with the median fixture.
  const reachable = fs.filter((f) => !r.fixtures.find((x) => x.fixtureId === f.fixtureId)?.unreachable);
  const sortedPasses = reachable.map((f) => f.passes.mean).sort((a, b) => a - b);
  const median = sortedPasses.length ? sortedPasses[Math.floor((sortedPasses.length - 1) / 2)] : 0;
  if (median >= NOTES.minPassesForCold) {
    const cold = reachable.filter((f) => f.passes.max < NOTES.coldPassShare * median).sort((a, b) => a.passes.mean - b.passes.mean);
    for (const f of cold.slice(0, 3))
      out.push({
        id: `cold-${f.fixtureId}`, tone: 'info', priority: 'medium',
        finding: `Few shoppers walk past ${fixName(f)}`,
        evidence: `${fmtStat(f.passes, 0)} passes vs a median of ${median.toFixed(0)} per fixture; every replication stays below a quarter of the median.`,
        change: 'Put it on a main route (where the footfall heatmap is busy) or nearer the entrance, or use it for destination stock that shoppers seek out anyway.',
        layer: 'footfall',
      });
  }

  // Demand vs stops: layout (distance) pulling a category above or below its demand share, beyond seed noise.
  const ws = weightShares(r);
  for (const c of categoryStats(r)) {
    const w = ws.get(c.categoryId) ?? 0;
    const s = c.trafficSharePct;
    const gap = s.mean - w;
    const beyond = gap > 0 ? s.min > w : s.max < w; // every replication on the same side of the demand share
    if (Math.abs(gap) < NOTES.demandGapPts || !beyond) continue;
    out.push({
      id: `gap-${c.categoryId}`, tone: 'info', priority: gap > 0 ? 'low' : 'medium',
      finding: `${name(c.categoryId)} is ${gap > 0 ? 'busier' : 'quieter'} than expected`,
      evidence: `Expected ${pct(w)} of all stops from its popularity; got ${fmtStat(s)}% (${gap > 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)} pts, in every repeat). The difference comes from where it is.`,
      change: gap > 0
        ? 'It sits where shoppers walk anyway. Fine for impulse stock; destination stock could move to free this space.'
        : 'Shoppers reach it less than demand suggests: it is far from the entrance or off the main routes. Move it closer, or onto a busier route (see the footfall heatmap).',
      layer: 'dwell',
    });
  }

  // Congestion hotspot (first replication's grid), named by zone when the run used the current layout.
  const hot = topCells(r, 'congestion', 1)[0];
  if (hot) {
    const total = (gridOf(r, 'congestion') ?? []).reduce((s2, v) => s2 + v, 0);
    const zone = fp && fp.layoutVersion === r.meta.layoutVersion ? zoneAt(hot, fp.zones) : undefined;
    out.push({
      id: 'hotspot', tone: 'info', priority: 'low',
      finding: `Busiest spot: ${zone ? zone.name : `around (${hot.x.toFixed(1)} m, ${hot.y.toFixed(1)} m)`}`,
      evidence: `Shoppers are packed together on one ½ m spot here for ${Math.round(hot.value / 60)} min of a run, the most anywhere; ${(total / 3600).toFixed(1)} h across the whole store (first repeat).`,
      change: 'Widen the aisle here, or move one of the busy fixtures nearby further away so shoppers spread out.',
      layer: 'congestion',
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Comparison                                                          */
/* ------------------------------------------------------------------ */

/** Same shoppers came through the door: same seeds, scenario mix, arrivals and duration. */
export function matchedDemand(a: SimulationResult, b: SimulationResult): boolean {
  const seedsA = a.ensemble?.seeds.join(',') ?? String(a.meta.seed);
  const seedsB = b.ensemble?.seeds.join(',') ?? String(b.meta.seed);
  return (
    seedsA === seedsB &&
    a.config.arrivalsPerHour === b.config.arrivalsPerHour &&
    a.config.durationSec === b.config.durationSec &&
    MISSION_ORDER.every((m) => Math.abs(a.meta.params.missionMix[m] - b.meta.params.missionMix[m]) < 1e-9)
  );
}

export interface Difference {
  delta: number;
  /** |delta| is at least the larger of the two replication ranges; smaller differences are not reported. */
  reportable: boolean;
}

/**
 * The difference of two means, and whether to report it: only when it is at least as large as the larger of the two
 * ranges over replications. Single-seed results have no range, so their differences are never reportable.
 */
export function difference(a: Stat, base: Stat, aReplicated: boolean, baseReplicated: boolean): Difference {
  const delta = a.mean - base.mean;
  if (!aReplicated || !baseReplicated) return { delta, reportable: false };
  const noise = Math.max(rangeWidth(a), rangeWidth(base));
  return { delta, reportable: Math.abs(delta) > 0 && Math.abs(delta) >= noise };
}

export function kpiDifferences(a: SimulationResult, base: SimulationResult): Record<KpiKey, Difference> {
  const ka = kpis(a);
  const kb = kpis(base);
  const ra = !!a.ensemble;
  const rb = !!base.ensemble;
  return Object.fromEntries((Object.keys(ka) as KpiKey[]).map((k) => [k, difference(ka[k], kb[k], ra, rb)])) as Record<KpiKey, Difference>;
}

/** Share-of-stops difference per category id (points), for categories in both runs. */
export function shareDifferences(a: SimulationResult, base: SimulationResult): Map<string, Difference> {
  const b = new Map(categoryStats(base).map((c) => [c.categoryId, c.trafficSharePct]));
  return new Map(
    categoryStats(a)
      .filter((c) => b.has(c.categoryId))
      .map((c) => [c.categoryId, difference(c.trafficSharePct, b.get(c.categoryId)!, !!a.ensemble, !!base.ensemble)]),
  );
}

/** Stops difference per fixture id, for fixtures in both runs (same layout ids). */
export function fixtureDifferences(a: SimulationResult, base: SimulationResult): Map<string, Difference> {
  const b = new Map(fixtureStats(base).map((f) => [f.fixtureId, f.stops]));
  return new Map(
    fixtureStats(a)
      .filter((f) => b.has(f.fixtureId))
      .map((f) => [f.fixtureId, difference(f.stops, b.get(f.fixtureId)!, !!a.ensemble, !!base.ensemble)]),
  );
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

const csvCell = (v: string | number) => {
  const s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRow = (cells: (string | number)[]) => cells.map(csvCell).join(',');
const s3 = (s: Stat) => [s.mean, s.min, s.max];

/** Metrics as CSV: run details, KPIs, one row per fixture and per category (mean, min, max), one row per mission. */
export function resultCsv(r: SimulationResult, cats: readonly Category[]): string {
  const k = kpis(r);
  const ws = weightShares(r);
  const n = replications(r);
  const lines: string[] = [
    csvRow(['section', 'note']),
    csvRow(['run', `Simulated model output, not observed data. Scenario "${r.meta.scenarioName}", seeds ${r.ensemble?.seeds.join(' ') ?? r.meta.seed} (${n} replication${n > 1 ? 's' : ''}), layout v${r.meta.layoutVersion}, engine ${r.meta.engineVersion}, inputs ${r.meta.params.inputVariant}`]),
    csvRow(['demand', r.meta.params.demand ? `Area: ${r.meta.params.demand.area}; ${r.meta.params.demand.window}; expected visitors ${Math.round(r.meta.params.demand.expectedVisitors)} (illustrative location / day / time-of-day assumptions)` : 'Flat arrivals, scenario mix (no location or day adjustment)']),
    '',
    csvRow(['metric', 'mean', 'min', 'max']),
    csvRow(['visitors (entered)', ...s3(k.visitors)]),
    csvRow(['avg time in store (min)', ...s3(k.avgTimeInStoreMin)]),
    csvRow(['avg stops per visitor', ...s3(k.avgStops)]),
    csvRow(['avg unplanned stops per visitor', ...s3(k.avgUnplannedStops)]),
    csvRow(['avg path (m)', ...s3(k.avgPathM)]),
    csvRow(['peak concurrent', ...s3(k.peakConcurrent)]),
    csvRow(['balked', ...s3(k.balked)]),
    csvRow(['congestion skips', ...s3(k.congestionSkips)]),
    '',
    csvRow(['fixture', 'category', 'passes mean', 'passes min', 'passes max', 'stops mean', 'stops min', 'stops max', 'unplanned stops mean', 'congestion skips mean', 'congestion skips min', 'congestion skips max', 'avg dwell (s) mean', 'peak occupancy max']),
    ...fixtureStats(r).map((f) =>
      csvRow([f.name, categoryName(r, f.categoryId, cats), ...s3(f.passes), ...s3(f.stops), f.unplannedStops.mean, ...s3(f.congestionSkips), f.avgDwellSec.mean, f.peakOccupancy.max]),
    ),
    '',
    csvRow(['category', 'demand weight %', 'stops mean', 'stops min', 'stops max', 'planned stops mean', 'unplanned stops mean', 'share of stops % mean', 'share min', 'share max', 'passes mean', 'congestion skips mean']),
    ...categoryStats(r).map((c) =>
      csvRow([categoryName(r, c.categoryId, cats), ws.get(c.categoryId) ?? 0, ...s3(c.stops), c.visits.mean, c.unplannedStops.mean, ...s3(c.trafficSharePct), c.passes.mean, c.congestionSkips.mean]),
    ),
    '',
    csvRow(['mission (first replication)', 'mix % used', 'arrived', 'entered', 'balked', 'avg time in store (min)', 'avg stops', 'avg unplanned stops', 'avg path (m)', 'timeouts']),
    ...MISSION_ORDER.map((m: MissionType) => {
      const mr = r.missions[m];
      return csvRow([MISSIONS[m].label, r.meta.params.missionMix[m], mr.arrived, mr.entered, mr.balked, mr.avgTimeInStoreSec / 60, mr.avgStops, mr.avgUnplannedStops, mr.avgPathMetres, mr.timeouts]);
    }),
  ];
  return lines.join('\r\n') + '\r\n';
}
