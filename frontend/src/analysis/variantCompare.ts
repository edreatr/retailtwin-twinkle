/**
 * How a generated option did against the layout it came from, both simulated on the same shoppers (same seeds and
 * inputs): which "What to change" suggestions it ticked off, which remain, which new problems it caused, and what got
 * better or worse in plain words.
 */
import type { SimulationResult } from '../domain/types';
import { fixtureStats, gridOf, topCells, type DesignNote } from './analysis';
import { fixtureRows, headline } from './insight';

export interface Measure {
  key: string;
  label: string;
  unit: string;
  digits: number;
  before: number;
  after: number;
  /** Which direction is better for the store and its shoppers. */
  better: 'up' | 'down';
  /** Smallest change worth calling a win or a trade-off. */
  min: number;
}

export interface VariantOutcome {
  fixed: DesignNote[];
  still: DesignNote[];
  /** Problems the option created (not in the original result). */
  added: DesignNote[];
  measures: Measure[];
  wins: string[];
  tradeoffs: string[];
}

const crowdedHours = (r: SimulationResult) => (gridOf(r, 'congestion') ?? []).reduce((s, v) => s + v, 0) / 3600;
const meanSeen = (r: SimulationResult) => {
  const xs = fixtureRows(r, 'all').map((x) => x.passedPct).filter(Number.isFinite);
  return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN;
};

/**
 * Quiet fixtures, judged fairly: below a fixed bar taken from the BEFORE layout (a quarter of its typical fixture's
 * passes), not below "this layout's own average". So a change that only makes a different fixture the quietest
 * counts as no progress, and one that lifts the quiet ones counts as progress.
 */
export function quietBar(before: SimulationResult): number {
  const ps = fixtureStats(before).map((f) => f.passes.mean).sort((a, b) => a - b);
  return ps.length ? 0.25 * ps[Math.floor((ps.length - 1) / 2)] : 0;
}
export const quietCount = (r: SimulationResult, bar: number) => fixtureStats(r).filter((f) => f.passes.mean < bar).length;

export function measuresOf(before: SimulationResult, after: SimulationResult): Measure[] {
  const bar = quietBar(before);
  const hb = headline(before, 'all');
  const ha = headline(after, 'all');
  return [
    { key: 'quiet', label: 'Quiet fixtures', unit: 'fixtures', digits: 0, before: quietCount(before, bar), after: quietCount(after, bar), better: 'down', min: 1 },
    { key: 'crowd', label: 'Crowded time', unit: 'h', digits: 1, before: crowdedHours(before), after: crowdedHours(after), better: 'down', min: Math.max(0.1, crowdedHours(before) * 0.1) },
    { key: 'seen', label: 'Fixtures seen', unit: '% walk past (avg)', digits: 0, before: meanSeen(before), after: meanSeen(after), better: 'up', min: 2 },
    { key: 'spont', label: 'Spontaneous stops', unit: 'per shopper', digits: 2, before: hb.unplannedStops.mean, after: ha.unplannedStops.mean, better: 'up', min: 0.02 },
    { key: 'quick', label: 'Quick-trip time', unit: 'min', digits: 1, before: hb.quickTripMin.mean, after: ha.quickTripMin.mean, better: 'down', min: 0.1 },
    { key: 'path', label: 'Walked per shopper', unit: 'm', digits: 0, before: hb.pathM.mean, after: ha.pathM.mean, better: 'down', min: 3 },
    { key: 'time', label: 'Time in store', unit: 'min', digits: 1, before: hb.timeInStoreMin.mean, after: ha.timeInStoreMin.mean, better: 'up', min: 0.1 },
  ];
}

/** Plain-words line for a measure that moved, or null when the change is too small to mention. */
function sentence(m: Measure): { good: boolean; text: string } | null {
  const d = m.after - m.before;
  if (!Number.isFinite(d) || Math.abs(d) < m.min) return null;
  const good = (d > 0) === (m.better === 'up');
  const amt = (v: number) => Math.abs(v).toFixed(m.digits);
  switch (m.key) {
    case 'quiet': return { good, text: d < 0 ? `${amt(d)} fewer quiet fixture${Math.abs(d) === 1 ? '' : 's'}` : `${amt(d)} more quiet fixture${Math.abs(d) === 1 ? '' : 's'}` };
    case 'crowd': return { good, text: d < 0 ? `Less crowding: ${amt(d)} h fewer crowded shopper-hours (${Math.round((-d / Math.max(1e-9, m.before)) * 100)}% less)` : `More crowding: ${amt(d)} h more crowded shopper-hours` };
    case 'seen': return { good, text: d > 0 ? `Fixtures are seen more: +${amt(d)} pts walk past on average` : `Fixtures are seen less: −${amt(d)} pts walk past on average` };
    case 'spont': return { good, text: d > 0 ? `More spontaneous stops (+${amt(d)} per shopper)` : `Fewer spontaneous stops (−${amt(d)} per shopper)` };
    case 'quick': return { good, text: d > 0 ? `Quick trips take ${amt(d)} min longer` : `Quick trips are ${amt(d)} min faster` };
    case 'path': return { good, text: d > 0 ? `Shoppers walk ${amt(d)} m more` : `Shoppers walk ${amt(d)} m less` };
    case 'time': return { good, text: d > 0 ? `Shoppers stay ${amt(d)} min longer (more browsing)` : `Shoppers leave ${amt(d)} min sooner` };
  }
  return null;
}

/** Compare an option's result with the original; `notes` are the original result's suggestions. */
export function compareVariant(before: SimulationResult, after: SimulationResult, notes: readonly DesignNote[], afterNotes: readonly DesignNote[]): VariantOutcome {
  const ids = new Set(afterNotes.map((n) => n.id));
  // There is always a busiest spot: it counts as fixed when its crowding drops by a fifth or more.
  const hotBefore = topCells(before, 'congestion', 1)[0]?.value ?? 0;
  const hotAfter = topCells(after, 'congestion', 1)[0]?.value ?? 0;
  const gone = (n: DesignNote) => (n.id === 'hotspot' ? hotAfter < hotBefore * 0.8 : !ids.has(n.id));
  const fixed = notes.filter(gone);
  const still = notes.filter((n) => !gone(n));
  const before0 = new Set(notes.map((n) => n.id));
  // A different fixture being the quietest is not a new problem (see quietBar); it shows in 'Quiet fixtures' instead.
  const added = afterNotes.filter((n) => !before0.has(n.id) && n.priority !== 'low' && !n.id.startsWith('cold-'));
  const measures = measuresOf(before, after);
  const lines = measures.map(sentence).filter((x): x is { good: boolean; text: string } => !!x);
  const tradeoffs = lines.filter((l) => !l.good).map((l) => l.text);
  for (const n of added) tradeoffs.push(`New problem: ${n.finding}`);
  return { fixed, still, added, measures, wins: lines.filter((l) => l.good).map((l) => l.text), tradeoffs };
}

const FIX_WEIGHT = { high: 3, medium: 2, low: 1 } as const;

/**
 * One number for how good an option is, for the "Best" badge:
 * - each suggestion it fixed: high 3, medium 2, low 1;
 * - each measure: how far it moved in the good (+) or bad (−) direction, in steps of what counts as a real change
 *   for it (0.1 min for a quick trip, 3 m walked, …), capped at ±3 steps and counted at half weight;
 * - each new problem: −3 if high, −2 if medium.
 */
export function scoreOutcome(o: VariantOutcome): number {
  let s = o.fixed.reduce((t, n) => t + FIX_WEIGHT[n.priority], 0);
  for (const m of o.measures) {
    const d = m.after - m.before;
    if (!Number.isFinite(d)) continue;
    const steps = Math.max(-3, Math.min(3, (d / m.min) * (m.better === 'up' ? 1 : -1)));
    s += 0.5 * steps;
  }
  for (const n of o.added) s -= n.priority === 'high' ? 3 : 2;
  return s;
}

/** The option with the clearly highest score (at least one point ahead), or null when it is too close to call. */
export function bestOption<K extends string>(scores: [K, number][]): K | null {
  const sorted = [...scores].sort((a, b) => b[1] - a[1]);
  if (!sorted.length || sorted[0][1] <= 0) return null;
  if (sorted.length > 1 && sorted[0][1] - sorted[1][1] < 1) return null;
  return sorted[0][0];
}
