/**
 * The designer's brief for a new layout, and how far a simulated layout gets towards it.
 *
 * A brief has the "What to change" suggestions the designer kept ticked, goals of their own ("more shoppers past
 * Wellness"), and what must stay in place. Each item becomes a target: a number measured on a simulation result, the
 * direction that is better, and the smallest change worth calling progress. The search keeps a move only when the
 * targets, taken together, get better; anything that gets worse outside the brief counts against it a little.
 */
import { pointInZone } from '../domain/geometry';
import type { Category, FloorPlan, SimulationResult, Zone } from '../domain/types';
import { fixtureStats, gridOf, topCells, weightShares, type DesignNote, type Priority } from './analysis';
import { categoryRows, fixtureRows, headline } from './insight';
import { measuresOf } from './variantCompare';

export type GoalKind = 'more-footfall' | 'less-crowding' | 'faster-quick' | 'more-spontaneous' | 'more-seen' | 'fixture' | 'zone';

export interface Goal {
  kind: GoalKind;
  /** For 'more-footfall': which category. */
  categoryId?: string | null;
  /** For 'fixture': which fixture, its name as shown when it was picked, and what the designer wants for it. */
  objectId?: string;
  objectName?: string;
  aim?: FixtureAim;
  /** For 'zone': which zone (its name is kept in objectName). */
  zoneId?: string;
  /** Typed by the designer and turned into this goal by the AI. */
  fromText?: string;
}

export interface Brief {
  /** "What to change" suggestions to work on. */
  noteIds: string[];
  goals: Goal[];
  /** Typed goal, turned into goals by the AI when the search starts. */
  customText: string;
  /** Zones whose category and fixtures must stay; fixtures that must not move. */
  lockedZones: string[];
  lockedObjects: string[];
  /** Notes the designer wrote on a fixture or area, and what the AI read in them. */
  remarks?: Remark[];
  /** Also look for improvements outside the brief (moves anywhere; the whole store's health counts). Missing = on. */
  explore?: boolean;
  /** Improve the layout: fine-tune (small, safe moves) or bold (whole-store rearrangements first); or design a whole new one. Missing = fine. */
  mode?: 'fine' | 'bold' | 'new';
  /** New layout: let the AI add up to 2 new fixture ideas (effect only estimated). Missing = on. */
  aiIdeas?: boolean;
  /** New layout: design principles the designer picked, and their own words. The AI follows them. */
  principles?: string[];
  principlesText?: string;
  /** The brief assistant conversation, and what each answer added. */
  chat?: ChatMsg[];
}

export type ChatChange =
  | { type: 'store'; kind: Exclude<GoalKind, 'fixture' | 'zone'>; categoryId?: string | null }
  | { type: 'zone'; zoneId: string; aim: FixtureAim }
  | { type: 'lock'; zoneId: string }
  | { type: 'fixture'; objectId: string; name: string; aim: FixtureAim }
  | { type: 'lock-fixture'; objectId: string; name: string };

export interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
  /** Written on the map, about this fixture or area (shown as a small label). */
  about?: string;
  /** Logged from a choice made in the map menu (not typed). */
  fromMap?: boolean;
  /** The fixture or zone it is about, so the chat can take you back to it on the map. */
  aboutId?: string;
  aboutKind?: 'fixture' | 'zone';
  changes?: ChatChange[];
  untestable?: string | null;
}

export interface Remark {
  /** The fixture or zone id. */
  id: string;
  kind: 'fixture' | 'zone';
  name: string;
  text: string;
  /** What the AI made of it (applied to the brief; the designer can untick). */
  actions?: ('lock' | FixtureAim)[];
  untestable?: string | null;
  error?: string | null;
}

export const GOALS: { kind: GoalKind; label: string; needsCategory?: boolean }[] = [
  { kind: 'more-footfall', label: 'More shoppers past a category', needsCategory: true },
  { kind: 'less-crowding', label: 'Less crowding' },
  { kind: 'faster-quick', label: 'Faster quick trips' },
  { kind: 'more-spontaneous', label: 'More spontaneous stops' },
  { kind: 'more-seen', label: 'More fixtures seen' },
];

/** What a designer can want for one fixture. */
export type FixtureAim = 'seen' | 'stops' | 'less-crowded' | 'quieter';
export const FIXTURE_AIMS: { aim: FixtureAim; label: string; goal: (name: string) => string }[] = [
  { aim: 'seen', label: 'Get it seen more', goal: (n) => `More shoppers past ${n}` },
  { aim: 'stops', label: 'More stops here', goal: (n) => `More stops at ${n}` },
  { aim: 'less-crowded', label: 'Less crowded here', goal: (n) => `Less crowding at ${n}` },
  { aim: 'quieter', label: 'Fewer shoppers here', goal: (n) => `Fewer shoppers past ${n}` },
];

export const goalLabel = (g: Goal, cats: readonly Category[]) =>
  g.kind === 'more-footfall' ? `More shoppers past ${cats.find((c) => c.id === g.categoryId)?.name ?? 'a category'}`
  : g.kind === 'fixture' || g.kind === 'zone' ? FIXTURE_AIMS.find((a) => a.aim === (g.aim ?? 'seen'))!.goal(g.objectName ?? (g.kind === 'zone' ? 'this area' : 'this fixture'))
  : GOALS.find((x) => x.kind === g.kind)!.label;

/** The starting brief: the high and medium suggestions ticked, nothing locked, no goals of the designer's own yet. */
export const defaultBrief = (notes: readonly DesignNote[]): Brief => ({
  noteIds: notes.filter((n) => n.priority !== 'low').map((n) => n.id),
  goals: [],
  customText: '',
  lockedZones: [],
  lockedObjects: [],
  remarks: [],
  explore: true,
});

export interface Target {
  id: string;
  label: string;
  source: 'suggestion' | 'goal';
  priority?: Priority;
  weight: number;
  better: 'up' | 'down';
  /** Smallest change worth calling progress (in the measure's own unit). */
  step: number;
  measure: (r: SimulationResult) => number;
  /** Whether the suggestion behind it is gone (suggestion targets only). */
  noteGone?: (notesAfter: readonly DesignNote[], before: SimulationResult, after: SimulationResult) => boolean;
}

const WEIGHT: Record<Priority, number> = { high: 3, medium: 2, low: 1 };
const GOAL_WEIGHT = 3;

type FixKey = 'passes' | 'congestionSkips' | 'stops' | 'peakOccupancy';
/** A fixture's stat; in a layout without that fixture (a whole new layout), the average fixture of its category. */
const fixtureStat = (r: SimulationResult, id: string, k: FixKey, catId?: string | null) => {
  const fs = fixtureStats(r);
  const f = fs.find((x) => x.fixtureId === id);
  if (f) return f[k].mean;
  const same = catId ? fs.filter((x) => x.categoryId === catId) : [];
  return same.length ? same.reduce((t, x) => t + x[k].mean, 0) / same.length : 0;
};
const catShare = (r: SimulationResult, id: string) => r.categories.find((c) => c.categoryId === id)?.trafficSharePct ?? 0;
const catPassed = (r: SimulationResult, id: string) => categoryRows(r, 'all').find((c) => c.id === id)?.passedPct ?? NaN;
const catStops = (r: SimulationResult, id: string) => categoryRows(r, 'all').find((c) => c.id === id)?.stops ?? 0;
/** Crowded shopper-hours on one zone's floor. */
const areaCrowd = (r: SimulationResult, z: Zone) => {
  const g = gridOf(r, 'congestion');
  if (!g) return 0;
  const { cols, cell } = r.grids;
  let sum = 0;
  g.forEach((v, i) => {
    if (v > 0 && pointInZone({ x: ((i % cols) + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell }, z)) sum += v;
  });
  return sum / 3600;
};
const crowdedHours = (r: SimulationResult) => (gridOf(r, 'congestion') ?? []).reduce((s, v) => s + v, 0) / 3600;
const peakCrowd = (r: SimulationResult) => topCells(r, 'congestion', 1)[0]?.value ?? 0;
const meanSeen = (r: SimulationResult) => {
  const xs = fixtureRows(r, 'all').map((x) => x.passedPct).filter(Number.isFinite);
  return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0;
};

/** The targets of a brief, measured against the result it was made from (`base`). */
export function targetsOf(brief: Brief, notes: readonly DesignNote[], cats: readonly Category[], base: SimulationResult, plan?: FloorPlan): Target[] {
  const out: Target[] = [];
  const gone = (id: string) => (after: readonly DesignNote[]) => !after.some((n) => n.id === id);
  const catOfFix = (id: string) => fixtureStats(base).find((f) => f.fixtureId === id)?.categoryId ?? null;
  const fstat = (r: SimulationResult, id: string, k: FixKey) => fixtureStat(r, id, k, catOfFix(id));
  for (const n of notes.filter((x) => brief.noteIds.includes(x.id))) {
    const common = { id: n.id, label: n.finding, source: 'suggestion' as const, priority: n.priority, weight: WEIGHT[n.priority] };
    const fid = /^(crowd|cold)-(.+)$/.exec(n.id);
    if (fid?.[1] === 'crowd') out.push({ ...common, better: 'down', step: Math.max(1, fstat(base, fid[2], 'congestionSkips') * 0.2), measure: (r) => fstat(r, fid[2], 'congestionSkips'), noteGone: gone(n.id) });
    else if (fid?.[1] === 'cold') out.push({ ...common, better: 'up', step: Math.max(1, fstat(base, fid[2], 'passes') * 0.25), measure: (r) => fstat(r, fid[2], 'passes'), noteGone: gone(n.id) });
    else if (n.id.startsWith('gap-')) {
      const cat = n.id.slice(4);
      const w = weightShares(base).get(cat) ?? 0;
      // Closer to what its popularity would give, from either side.
      out.push({ ...common, better: 'down', step: 1, measure: (r) => Math.abs(catShare(r, cat) - w), noteGone: gone(n.id) });
    } else if (n.id === 'hotspot') out.push({ ...common, better: 'down', step: Math.max(1, peakCrowd(base) * 0.1), measure: peakCrowd, noteGone: (_a, b, a) => peakCrowd(a) < peakCrowd(b) * 0.8 });
    else if (n.id === 'unreachable') out.push({ ...common, better: 'down', step: 1, measure: (r) => r.fixtures.filter((f) => f.unreachable).length, noteGone: gone(n.id) });
    else if (n.id === 'balked') out.push({ ...common, better: 'down', step: 1, measure: (r) => r.counts.balked, noteGone: gone(n.id) });
    else out.push({ ...common, better: 'down', step: 1, measure: (r) => (n.id === 'stuck' ? r.counts.stuck : r.counts.timeouts), noteGone: gone(n.id) });
  }
  for (const [i, g] of brief.goals.entries()) {
    const common = { id: `goal-${i}`, label: goalLabel(g, cats), source: 'goal' as const, weight: GOAL_WEIGHT };
    if (g.kind === 'more-footfall' && g.categoryId) out.push({ ...common, better: 'up', step: 2, measure: (r) => catPassed(r, g.categoryId!) });
    else if (g.kind === 'less-crowding') out.push({ ...common, better: 'down', step: Math.max(0.1, crowdedHours(base) * 0.1), measure: crowdedHours });
    else if (g.kind === 'faster-quick') out.push({ ...common, better: 'down', step: 0.1, measure: (r) => headline(r, 'all').quickTripMin.mean });
    else if (g.kind === 'more-spontaneous') out.push({ ...common, better: 'up', step: 0.02, measure: (r) => headline(r, 'all').unplannedStops.mean });
    else if (g.kind === 'more-seen') out.push({ ...common, better: 'up', step: 2, measure: meanSeen });
    else if (g.kind === 'fixture' && g.objectId) {
      const id = g.objectId;
      const aim = g.aim ?? 'seen';
      if (aim === 'seen') out.push({ ...common, better: 'up', step: Math.max(1, fstat(base, id, 'passes') * 0.25), measure: (r) => fstat(r, id, 'passes') });
      else if (aim === 'quieter') out.push({ ...common, better: 'down', step: Math.max(1, fstat(base, id, 'passes') * 0.2), measure: (r) => fstat(r, id, 'passes') });
      else if (aim === 'stops') out.push({ ...common, better: 'up', step: Math.max(1, fstat(base, id, 'stops') * 0.2), measure: (r) => fstat(r, id, 'stops') });
      else out.push({ ...common, better: 'down', step: Math.max(1, fstat(base, id, 'peakOccupancy') * 0.25), measure: (r) => fstat(r, id, 'congestionSkips') + fstat(r, id, 'peakOccupancy') });
    } else if (g.kind === 'zone' && g.zoneId) {
      // An area goal: shoppers past it, stops in it, or crowding on its floor. Measured on the area's category
      // as the layout had it, so moving that category elsewhere does not count as "seen less".
      const z = plan?.zones.find((x) => x.id === g.zoneId);
      const cat = z?.categoryId;
      const aim = g.aim ?? 'seen';
      if (aim === 'less-crowded' && z) out.push({ ...common, better: 'down', step: Math.max(0.05, areaCrowd(base, z) * 0.15), measure: (r) => areaCrowd(r, z) });
      else if (cat && aim === 'stops') out.push({ ...common, better: 'up', step: Math.max(1, catStops(base, cat) * 0.1), measure: (r) => catStops(r, cat) });
      else if (cat) out.push({ ...common, better: aim === 'quieter' ? 'down' : 'up', step: 2, measure: (r) => catPassed(r, cat) });
    }
  }
  return out;
}

/** Progress on one target, in steps (+ better, − worse), capped at ±3. */
export function steps(t: Target, before: SimulationResult, after: SimulationResult): number {
  const d = t.measure(after) - t.measure(before);
  if (!Number.isFinite(d)) return 0;
  return Math.max(-3, Math.min(3, (d / t.step) * (t.better === 'up' ? 1 : -1)));
}

/**
 * How much better `after` is than `before` for the brief: the weighted progress on every target, minus a quarter of
 * any worsening in the usual measures the brief does not ask about (so side effects count, but less).
 */
export function briefScore(targets: readonly Target[], before: SimulationResult, after: SimulationResult, explore = false): number {
  let s = 0;
  for (const t of targets) s += t.weight * steps(t, before, after);
  // The rest of the store: a worsening always counts against; with "also look for other improvements", gains count too.
  for (const m of measuresOf(before, after)) {
    const d = m.after - m.before;
    if (!Number.isFinite(d)) continue;
    const st = Math.max(-3, Math.min(3, (d / m.min) * (m.better === 'up' ? 1 : -1)));
    if (st < 0) s += (explore ? 0.5 : 0.25) * st;
    else if (explore) s += 0.5 * st;
  }
  return s;
}

/**
 * The whole store, every measure counted equally (in steps of its smallest real change, each capped at 3): below
 * zero, the store got worse overall, whatever the brief gained. A new layout is only "better" when this is not negative.
 */
export function storeNet(before: SimulationResult, after: SimulationResult): number {
  let s = 0;
  for (const m of measuresOf(before, after)) {
    const d = m.after - m.before;
    if (Number.isFinite(d)) s += Math.max(-3, Math.min(3, (d / m.min) * (m.better === 'up' ? 1 : -1)));
  }
  return s;
}
/** How far below zero the store may go before it counts as worse (small moves are noise between runs). */
export const STORE_SLACK = 0.5;

export type Verdict = 'done' | 'partly' | 'not';

/** Where each target ended up, for the scorecard. */
export function verdict(t: Target, before: SimulationResult, after: SimulationResult, notesAfter: readonly DesignNote[]): Verdict {
  if (t.noteGone?.(notesAfter, before, after)) return 'done';
  const st = steps(t, before, after);
  if (t.source === 'goal' && st >= 1) return 'done';
  return st > 0.25 ? 'partly' : 'not';
}
