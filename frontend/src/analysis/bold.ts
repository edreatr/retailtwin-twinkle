/**
 * Bold mode for the layout search: whole-store rearrangements ("concepts") to try before fine-tuning.
 *
 * Each concept reassigns categories across many zones at once, following a known retail idea:
 *  - Destinations to the back: the categories most shoppers come for go deep, so shoppers walk past the rest.
 *  - Brief first: the categories the brief wants seen go where shoppers already walk.
 *  - Impulse up front: small, unplanned categories on the busiest floor; planned ones further in.
 * Simulating every arrangement would take hours, so each concept is found with a quick estimate (how deep each zone is,
 * how busy it was in the last run, each category's popularity, and how well the zone's size suits the category) and
 * only the few best are simulated. The simulation, not the estimate, decides whether a concept is kept.
 */
import { findInvalidObjectIds, fixtureZone, rad } from '../domain/geometry';
import type { Category, FloorPlan, FloorPlanObject, SimulationResult, Zone } from '../domain/types';
import { fixtureStats } from './analysis';
import type { Brief } from './brief';
import type { Cand } from './moves';
import { placeWords } from './where';

const MERCH = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
const isMerch = (o: FloorPlanObject) => o.visible !== false && MERCH.includes(o.kind);

/** What makes a zone "that category": moved together, so the category itself never changes. */
const who = (z: Zone) => ({ categoryId: z.categoryId, name: z.name, color: z.color, description: z.description });

interface Idea {
  id: string;
  title: string;
  /** Weights of the estimate: destination depth, brief on busy floor, impulse on busy floor. */
  depth: number;
  brief: number;
  impulse: number;
}

const IDEAS: Idea[] = [
  { id: 'destinations', title: 'Destinations to the back', depth: 3, brief: 1, impulse: 1 },
  { id: 'brief', title: 'Brief first', depth: 1, brief: 3, impulse: 1 },
  { id: 'impulse', title: 'Impulse up front', depth: 1.5, brief: 1, impulse: 2.5 },
];

/** A changed zone costs a little (a concept should not reshuffle for nothing); a size mismatch costs more. */
const MOVE_COST = 0.15;
const SIZE_COST = 0.6;
/** At most this many zones change in one concept, so it stays something a designer could carry out. */
const MAX_CHANGED = 8;

export function storeConcepts(fp: FloorPlan, r: SimulationResult, cats: readonly Category[], brief: Brief): Cand[] {
  const locked = new Set(brief.lockedObjects);
  const lockedZones = new Set(brief.lockedZones);
  const zoneOf = (o: FloorPlanObject) => fixtureZone(o, fp.zones);
  const merch = fp.objects.filter(isMerch);
  const holdsLocked = (z: Zone) => merch.some((o) => locked.has(o.id) && zoneOf(o)?.id === z.id);
  const zones = fp.zones.filter((z) => z.categoryId && !z.staffOnly && !lockedZones.has(z.id) && !holdsLocked(z) && merch.some((o) => zoneOf(o)?.id === z.id));
  if (zones.length < 3) return [];

  // The zones: how deep (0 at the door … 1 at the back) and how busy (0 … 1) each one is.
  const doors = fp.objects.filter((o) => o.visible !== false && o.kind === 'entrance');
  const ins = doors.length ? doors : fp.objects.filter((o) => o.visible !== false && o.kind === 'exit');
  const dist = (z: Zone) => (ins.length ? Math.min(...ins.map((d) => Math.hypot(d.x - z.x, d.y - z.y))) : 0);
  const passes = new Map(fixtureStats(r).map((f) => [f.fixtureId, f.passes.mean]));
  const busy = (z: Zone) => {
    const fx = merch.filter((o) => zoneOf(o)?.id === z.id);
    return fx.length ? fx.reduce((s, o) => s + (passes.get(o.id) ?? 0), 0) / fx.length : 0;
  };
  const norm = (xs: number[]) => {
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    return xs.map((x) => (hi - lo > 1e-9 ? (x - lo) / (hi - lo) : 0.5));
  };
  const depth = norm(zones.map(dist));
  const traffic = norm(zones.map(busy));
  const area = zones.map((z) => Math.max(0.5, z.width * z.depth));

  // The categories (one label per zone): popularity (0 … 1) and what the brief wants of it (+ more, − less).
  const cat = (z: Zone) => cats.find((c) => c.id === z.categoryId);
  const maxW = Math.max(1e-9, ...zones.map((z) => cat(z)?.weight ?? 0));
  const pop = zones.map((z) => {
    const c = cat(z);
    const p = (c?.weight ?? 0) / maxW;
    return c?.role === 'destination' ? Math.max(p, 0.7) : c?.role === 'impulse' ? Math.min(p, 0.3) : p;
  });
  const want = new Map<string, number>();
  for (const id of brief.noteIds) if (id.startsWith('gap-')) want.set(id.slice(4), 1);
  for (const g of brief.goals) {
    if (g.kind === 'more-footfall' && g.categoryId) want.set(g.categoryId, 2);
    if (g.kind === 'zone' && g.zoneId) {
      const z = fp.zones.find((x) => x.id === g.zoneId);
      if (z?.categoryId) want.set(z.categoryId, g.aim === 'quieter' ? -1 : g.aim === 'less-crowded' ? 0 : 2);
    }
  }
  const wants = zones.map((z) => want.get(z.categoryId!) ?? 0);

  // label[i] = the zone whose category zone i holds. The estimate of an arrangement:
  const value = (idea: Idea, label: number[]) => {
    let s = 0;
    for (let i = 0; i < label.length; i++) {
      const k = label[i];
      s += idea.depth * pop[k] * depth[i];
      s += idea.brief * wants[k] * traffic[i];
      s += idea.impulse * (1 - pop[k]) * traffic[i];
      if (k !== i) s -= MOVE_COST + SIZE_COST * Math.abs(Math.log(area[i] / area[k]));
    }
    return s;
  };
  const changed = (label: number[]) => label.reduce((n, k, i) => n + (k !== i ? 1 : 0), 0);

  // Best swaps first, until no swap helps (a quick climb on the estimate: thousands of arrangements, no simulation).
  const climb = (idea: Idea) => {
    const label = zones.map((_, i) => i);
    let cur = value(idea, label);
    for (let round = 0; round < 60; round++) {
      let best = { gain: 1e-6, i: -1, j: -1 };
      for (let i = 0; i < label.length; i++)
        for (let j = i + 1; j < label.length; j++) {
          [label[i], label[j]] = [label[j], label[i]];
          const ok = changed(label) <= MAX_CHANGED;
          const v = ok ? value(idea, label) : -Infinity;
          [label[i], label[j]] = [label[j], label[i]];
          if (v - cur > best.gain) best = { gain: v - cur, i, j };
        }
      if (best.i < 0) break;
      [label[best.i], label[best.j]] = [label[best.j], label[best.i]];
      cur += best.gain;
    }
    return label;
  };

  const catName = (z: Zone) => cat(z)?.name ?? z.name;
  const out: Cand[] = [];
  const seen = new Set<string>();
  for (const idea of IDEAS) {
    if (idea.id === 'brief' && !wants.some((w) => w > 0)) continue;
    const label = climb(idea);
    const key = label.join(',');
    if (changed(label) < 2 || seen.has(key)) continue;
    seen.add(key);
    // Absolute: zone i gets zone label[i]'s category as it is now, whatever layout the change is applied to.
    const give = new Map(zones.map((z, i) => [z.id, who(zones[label[i]])]));
    const moved = zones.map((z, i) => ({ z, k: label[i] })).filter((x) => x.k !== zones.indexOf(x.z));
    // Read in plain words: the most popular categories first.
    const words = [...moved].sort((a, b) => pop[b.k] - pop[a.k]).map(({ z, k }) => `${catName(zones[k])} to the ${placeWords(z, fp)}`);
    out.push({
      id: `concept-${idea.id}-${key}`,
      kind: 'rearrange',
      text: `${idea.title}: ${words.slice(0, 3).join(', ')}${words.length > 3 ? ` (+${words.length - 3} more)` : ''}`,
      ids: moved.map((x) => x.z.id),
      apply: (f) => ({ ...f, zones: f.zones.map((z) => (give.has(z.id) ? { ...z, ...give.get(z.id)! } : z)) }),
      relevance: 10,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Fixture blocks: turn, re-space or shift a zone's free-standing fixtures together */
/* ------------------------------------------------------------------ */

/** First angles tried for a block (degrees, clockwise); a kept turn is then refined either side, so any angle can win. */
const FIRST_ANGLES = [90, -90, 45, -45, 30, -30, 60, -60, 15, -15];
/** A refined turn tries ±step, then halves it, down to this (degrees). */
const MIN_STEP = 2.5;
const near360 = (a: number) => ((a % 360) + 360) % 360;

interface Block { zone: Zone; fixtures: FloorPlanObject[]; cx: number; cy: number; name: string }

/** The free-standing fixtures of each unlocked zone (wall shelves stay where they are), at least two per block. */
function blocks(fp: FloorPlan, cats: readonly Category[], brief: Brief): Block[] {
  const locked = new Set(brief.lockedObjects);
  const lockedZones = new Set(brief.lockedZones);
  const free = (o: FloorPlanObject) => {
    const reach = Math.max(o.width, o.depth) / 2 + 0.6;
    return o.x > reach && o.y > reach && fp.widthM - o.x > reach && fp.depthM - o.y > reach;
  };
  const out: Block[] = [];
  for (const z of fp.zones) {
    if (lockedZones.has(z.id) || z.staffOnly) continue;
    const fx = fp.objects.filter((o) => isMerch(o) && !locked.has(o.id) && free(o) && fixtureZone(o, fp.zones)?.id === z.id);
    if (fx.length < 2) continue;
    const name = cats.find((c) => c.id === z.categoryId)?.name ?? z.name;
    out.push({ zone: z, fixtures: fx, cx: fx.reduce((t, o) => t + o.x, 0) / fx.length, cy: fx.reduce((t, o) => t + o.y, 0) / fx.length, name });
  }
  return out;
}

/** New places for a block's fixtures, absolute (from where they stood when the move was made). */
type Place = { id: string; x: number; y: number; rotation: number };
const placeAll = (f: FloorPlan, ps: Place[]): FloorPlan => {
  const by = new Map(ps.map((p) => [p.id, p]));
  return { ...f, objects: f.objects.map((o) => (by.has(o.id) ? { ...o, ...by.get(o.id)! } : o)) };
};

/** A block change is worth testing only if the fixtures overlap nothing new and stay in their zone (else their category would change). */
function fits(fp: FloorPlan, b: Block, ps: Place[], bad0: Set<string>): boolean {
  const next = placeAll(fp, ps);
  const bad = findInvalidObjectIds(next.objects, next.widthM, next.depthM);
  if (ps.some((p) => bad.has(p.id) && !bad0.has(p.id))) return false;
  return next.objects.filter((o) => ps.some((p) => p.id === o.id)).every((o) => fixtureZone(o, next.zones)?.id === b.zone.id);
}

function turnPlaces(b: Block, deg: number): Place[] {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return b.fixtures.map((o) => {
    const dx = o.x - b.cx;
    const dy = o.y - b.cy;
    return { id: o.id, x: b.cx + dx * c - dy * s, y: b.cy + dx * s + dy * c, rotation: near360(o.rotation + deg) };
  });
}

const angleWords = (deg: number) => {
  const a = Math.abs(deg);
  const dir = deg > 0 ? 'clockwise' : 'anticlockwise';
  return a === 90 ? `a quarter turn ${dir}` : `${Number.isInteger(a) ? a : a.toFixed(1)}° ${dir}${a <= 60 ? ' (angled aisles)' : ''}`;
};

/** Turning a block by `deg`, with finer turns either side to try once it is kept (so the best angle is found, not picked from a list). */
function turnCand(fp: FloorPlan, b: Block, deg: number, step: number, bad0: Set<string>, relevance: number): Cand | null {
  const ps = turnPlaces(b, deg);
  if (!fits(fp, b, ps, bad0)) return null;
  const ids = b.fixtures.map((o) => o.id);
  return {
    id: `block-turn-${b.zone.id}-${deg}`,
    kind: 'block',
    family: `block-${b.zone.id}`,
    text: `Turn the ${b.name} fixtures ${angleWords(deg)}`,
    ids,
    apply: (f) => placeAll(f, ps),
    relevance,
    refine: step >= MIN_STEP
      ? () => [deg + step, deg - step].map((d) => turnCand(fp, b, d, step / 2, bad0, relevance)).filter((c): c is Cand => !!c)
      : undefined,
  };
}

/**
 * Bold fixture moves for each zone's free-standing block: turn it (any angle, refined once kept), spread its aisles
 * wider or closer, or shift the whole run. Each keeps the fixtures inside their zone and overlapping nothing new;
 * whether every fixture can still be reached is checked when it is tried.
 */
export function fixtureBlockMoves(fp: FloorPlan, cats: readonly Category[], brief: Brief, focus: (zoneId: string) => number): Cand[] {
  const bad0 = findInvalidObjectIds(fp.objects, fp.widthM, fp.depthM);
  const out: Cand[] = [];
  for (const b of blocks(fp, cats, brief)) {
    const rel = 0.9 + focus(b.zone.id);
    const ids = b.fixtures.map((o) => o.id);
    let turns = 0;
    for (const deg of FIRST_ANGLES) {
      if (turns >= 4) break; // the best few angles that fit; refining finds the rest
      const c = turnCand(fp, b, deg, Math.abs(deg) >= 45 ? 10 : 7.5, bad0, rel - turns * 0.05);
      if (c) (out.push(c), turns++);
    }
    // Aisles wider or closer: spread along each fixture's facing direction (its depth axis), from the block's centre.
    const main = b.fixtures[0].rotation;
    for (const k of [1.2, 0.85]) {
      const n = { x: -Math.sin(rad(main)), y: Math.cos(rad(main)) };
      const ps = b.fixtures.map((o) => {
        const d = (o.x - b.cx) * n.x + (o.y - b.cy) * n.y;
        return { id: o.id, x: o.x + (k - 1) * d * n.x, y: o.y + (k - 1) * d * n.y, rotation: o.rotation };
      });
      const moves = ps.some((q, i) => Math.hypot(q.x - b.fixtures[i].x, q.y - b.fixtures[i].y) > 0.1); // in one line: no aisles to change
      if (moves && fits(fp, b, ps, bad0))
        out.push({ id: `block-space-${b.zone.id}-${k}`, kind: 'block', text: `${k > 1 ? 'Widen' : 'Narrow'} the aisles between the ${b.name} fixtures`, ids, apply: (f) => placeAll(f, ps), relevance: rel - 0.2 });
    }
    // The whole run shifted a metre.
    for (const [dx, dy, word] of [[1, 0, 'right'], [-1, 0, 'left'], [0, 1, 'down'], [0, -1, 'up']] as const) {
      const ps = b.fixtures.map((o) => ({ id: o.id, x: o.x + dx, y: o.y + dy, rotation: o.rotation }));
      if (fits(fp, b, ps, bad0))
        out.push({ id: `block-shift-${b.zone.id}-${word}`, kind: 'block', text: `Shift the ${b.name} fixtures 1 m ${word} on the plan`, ids, apply: (f) => placeAll(f, ps), relevance: rel - 0.4 });
    }
  }
  return out;
}

