/**
 * "Design a new layout": build a whole new sales floor from a design concept, inside the store's own shell.
 *
 * Kept: walls, pillars, windows, doors and entrances, checkouts, staff-only zones, and anything the brief locks.
 * New: the zones (one per category, sized by the concept's floor shares and ordered from the entrance to the back) and
 * the main walkway. Moved: the store's OWN fixtures (same ids, sizes and SketchUp source), each into its category's new
 * zone: wall shelves along the walls, feature fixtures (tables, stages, counters) by the walkway, gondolas in rows in
 * the concept's style. Added: up to 2 AI fixture ideas, drawn from simple parts, their effect only estimated.
 *
 * Zoning is a front-to-back treemap: the floor is cut in two, again and again, so each category gets a rectangle of its
 * share of the floor (at least what its own fixtures need), and categories early in the order land near the entrance.
 * Fixtures keep the concept's aisle width between them, clear of the walkway, the doors and the checkout queue.
 * The concept comes from the AI (POST /layout/concepts) or from defaultConcepts(); the simulation decides which is best.
 */
import { uid } from '../domain/categories';
import { isCheckoutCategory, isCheckoutZone } from '../domain/checkoutArea';
import { corners, findInvalidObjectIds, fixtureZone, pointInZone, rad, SOLID_KINDS, zoneArea, type Pt } from '../domain/geometry';
import { makeObject } from '../domain/sample';
import type { Category, FloorPlan, FloorPlanObject, IdeaPart, SimulationResult, Walkpath, Zone } from '../domain/types';
import { fixtureStats } from './analysis';
import type { Brief } from './brief';
import { unreachableIds } from './generate';

export type DesignStyle = 'grid' | 'loop' | 'angled' | 'boutique';

export interface DesignConcept {
  name: string;
  style: DesignStyle;
  /** Aisle angle for 'angled' and 'boutique', degrees. */
  angle: number;
  aisleM: number;
  /** Category ids, from the entrance (first) to the back (last). */
  order: string[];
  /** Floor share per category id, percent. */
  floorPct: Record<string, number>;
  why: string;
  /** New fixtures the AI proposed (at most 2), drawn from simple parts; their effect is only estimated. */
  ideas?: FixtureIdea[];
}

export interface FixtureIdea {
  name: string;
  why: string;
  categoryId: string;
  widthM: number;
  depthM: number;
  heightM: number;
  parts: IdeaPart[];
}

export const STYLE_WORDS: Record<DesignStyle, string> = {
  grid: 'straight aisles',
  loop: 'a racetrack walkway',
  angled: 'angled aisles open to the entrance',
  boutique: 'free-standing tables and islands',
};

const MERCH = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
const isMerch = (o: FloorPlanObject) => o.visible !== false && MERCH.includes(o.kind);
/** Feature fixtures (tables, stages, counters, AI ideas): placed by the main walkway, before the gondolas. */
const isFeature = (o: FloorPlanObject) => !!o.idea || o.kind === 'fixture' || o.kind === 'table' || o.kind === 'counter';
const KIND_WORDS: Record<string, string> = { gondola: 'gondola', shelf: 'shelf', fixture: 'display', table: 'table', counter: 'counter' };

type Side = 'bottom' | 'top' | 'left' | 'right';

/** Services that need privacy: placed at the back, away from the entrance line and off the main walkway. */
const PRIVATE_WORDS = /\b(spa|treatments?|therapy|massage|facials?|consult(ation)?s?|clinic|fitting rooms?|private|salon|beauty rooms?|piercing|brow bar)\b/i;
/** Busy, noisy categories that should not sit next to a private one. */
const NOISY_WORDS = /\b(caf[eé]s?|coffee|food|bar|bakery|juice|snacks?|dining|restaurant|kids?|play|music|gaming|demo)\b/i;
function isNoisy(c: Category, fp: FloorPlan): boolean {
  return NOISY_WORDS.test(c.name) || fp.zones.some((z) => z.categoryId === c.id && NOISY_WORDS.test(z.name));
}
export function isPrivate(c: Category, fp: FloorPlan): boolean {
  return PRIVATE_WORDS.test(c.name) || fp.zones.some((z) => z.categoryId === c.id && PRIVATE_WORDS.test(z.name));
}

/** The store's box: its lease line when there is one, else round its sales zones, else the whole plan. */
function storeBox(fp: FloorPlan) {
  const o = fp.storeOutline && fp.storeOutline.length >= 3 ? fp.storeOutline : fp.zones.filter((z) => z.categoryId && !z.staffOnly).flatMap(zonePts);
  if (o.length >= 3) {
    const xs = o.map((p) => p.x);
    const ys = o.map((p) => p.y);
    return { x0: Math.max(0, Math.min(...xs)), y0: Math.max(0, Math.min(...ys)), x1: Math.min(fp.widthM, Math.max(...xs)), y1: Math.min(fp.depthM, Math.max(...ys)) };
  }
  return { x0: 0, y0: 0, x1: fp.widthM, y1: fp.depthM };
}

const doorsOf = (fp: FloorPlan) => {
  const ins = fp.objects.filter((o) => o.visible !== false && o.kind === 'entrance');
  return ins.length ? ins : fp.objects.filter((o) => o.visible !== false && (o.kind === 'exit' || o.kind === 'door'));
};

/** The wall the entrance is on. */
export function entranceSide(fp: FloorPlan): Side {
  const b = storeBox(fp);
  const d = doorsOf(fp);
  const p = d.length ? { x: d.reduce((s, o) => s + o.x, 0) / d.length, y: d.reduce((s, o) => s + o.y, 0) / d.length } : { x: (b.x0 + b.x1) / 2, y: b.y1 };
  const gaps: [Side, number][] = [['bottom', b.y1 - p.y], ['top', p.y - b.y0], ['left', p.x - b.x0], ['right', b.x1 - p.x]];
  return gaps.sort((a, c) => a[1] - c[1])[0][0];
}

/** Floor share per category now (zone areas), percent. */
export function floorShares(fp: FloorPlan): Record<string, number> {
  const area = new Map<string, number>();
  for (const z of fp.zones) if (z.categoryId && !z.staffOnly) area.set(z.categoryId, (area.get(z.categoryId) ?? 0) + zoneArea(z));
  const total = [...area.values()].reduce((s, v) => s + v, 0) || 1;
  return Object.fromEntries([...area].map(([k, v]) => [k, (v / total) * 100]));
}

/** The categories a new layout is for: the ones on the floor now (by zone), with their demand. */
export function layoutCategories(fp: FloorPlan, cats: readonly Category[]): Category[] {
  const ids = new Set(fp.zones.filter((z) => z.categoryId && !z.staffOnly).map((z) => z.categoryId!));
  return cats.filter((c) => ids.has(c.id));
}

/** Concepts the app can build without the AI: three retail classics, ordered by demand and the brief. */
export function defaultConcepts(fp: FloorPlan, cats: readonly Category[], brief: Brief): DesignConcept[] {
  const cs = layoutCategories(fp, cats);
  const now = floorShares(fp);
  const demand = (c: Category) => c.weight;
  const want = new Set<string>([...brief.noteIds.filter((i) => i.startsWith('gap-')).map((i) => i.slice(4)), ...brief.goals.filter((g) => g.kind === 'more-footfall' && g.categoryId).map((g) => g.categoryId!)]);
  // Impulse and wanted categories first, destinations (high demand) last.
  const byDemand = [...cs].sort((a, b) => (want.has(b.id) ? 1 : 0) - (want.has(a.id) ? 1 : 0) || demand(a) - demand(b)).map((c) => c.id);
  const mix = (k: number) => Object.fromEntries(cs.map((c) => [c.id, Math.max(3, (1 - k) * (now[c.id] ?? c.weight) + k * c.weight)]));
  return [
    { name: 'Destinations at the back', style: 'grid', angle: 0, aisleM: 1.5, order: byDemand, floorPct: mix(0.3), why: 'Straight aisles with the most-wanted categories deepest, so shoppers walk past everything else to reach them.' },
    { name: 'Racetrack loop', style: 'loop', angle: 0, aisleM: 1.8, order: byDemand, floorPct: mix(0.6), why: 'One clear loop round the store leads every shopper past most categories, with floor sized to demand.' },
    { name: 'Angled open aisles', style: 'angled', angle: 35, aisleM: 1.6, order: [...byDemand].reverse().sort((a, b) => (want.has(b) ? 1 : 0) - (want.has(a) ? 1 : 0)), floorPct: mix(0.5), why: 'Aisles angled towards the entrance so shoppers see into each one as they walk in.' },
  ];
}

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

interface Box { x: number; y: number; width: number; depth: number; rotation: number }

function overlaps(a: Box, b: Box, gap = 0): boolean {
  // Quick reject: boxes whose circumscribed circles don't meet can't overlap. Placement tests thousands of spots
  // against every fixture, and nearly all are far apart (this cut a large store's build from about a minute).
  const aw = a.width / 2 + gap, ad = a.depth / 2 + gap, bw = b.width / 2, bd = b.depth / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.hypot(dx, dy) >= Math.hypot(aw, ad) + Math.hypot(bw, bd)) return false;
  // Separating axes: each box's two edge directions. On an axis n, a box spans centre·n ± (hw|u·n| + hd|v·n|).
  const ac = Math.cos(rad(a.rotation)), as = Math.sin(rad(a.rotation));
  const bc = Math.cos(rad(b.rotation)), bs = Math.sin(rad(b.rotation));
  const apart = (nx: number, ny: number) => {
    const ra = aw * Math.abs(ac * nx + as * ny) + ad * Math.abs(-as * nx + ac * ny);
    const rb = bw * Math.abs(bc * nx + bs * ny) + bd * Math.abs(-bs * nx + bc * ny);
    return Math.abs(dx * nx + dy * ny) >= ra + rb; // touching counts as apart
  };
  return !(apart(ac, as) || apart(-as, ac) || apart(bc, bs) || apart(-bs, bc));
}

/**
 * Boxes bucketed on a coarse grid by their circumscribed circle, so "does this spot hit anything?" looks only at
 * boxes nearby instead of every fixture in the store.
 */
class BoxIndex {
  private cells = new Map<number, Box[]>();
  private static readonly SIZE = 2; // metres
  private static key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
  private span(b: Box, grow: number, f: (k: number) => void) {
    const r = Math.hypot(b.width + 2 * grow, b.depth + 2 * grow) / 2;
    const S = BoxIndex.SIZE;
    for (let i = Math.floor((b.x - r) / S); i <= Math.floor((b.x + r) / S); i++)
      for (let j = Math.floor((b.y - r) / S); j <= Math.floor((b.y + r) / S); j++) f(BoxIndex.key(i, j));
  }
  add(b: Box) {
    this.span(b, 0, (k) => {
      const l = this.cells.get(k);
      if (l) l.push(b);
      else this.cells.set(k, [b]);
    });
  }
  /** Same answer as boxes.some((x) => overlaps(b, x, gap)). */
  hits(b: Box, gap = 0): boolean {
    let hit = false;
    this.span(b, gap, (k) => {
      if (!hit) hit = !!this.cells.get(k)?.some((x) => overlaps(b, x, gap));
    });
    return hit;
  }
}

function inPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const segBox = (a: Pt, b: Pt, width: number): Box => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width: Math.hypot(b.x - a.x, b.y - a.y) + width, depth: width, rotation: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI });

/* ------------------------------------------------------------------ */
/* The sales floor                                                     */
/* ------------------------------------------------------------------ */

/** The sales floor as a grid of STEP-metre cells: near the store's own sales zones, inside its walls (and lease line). */
interface Mask { x0: number; y0: number; nx: number; ny: number; step: number; on: Uint8Array; /** Small rooms behind a door, off the shop floor. */ rooms: Uint8Array }
const STEP = 0.5;

const zonePts = (z: Zone): Pt[] =>
  z.polygon && z.polygon.length >= 3 ? z.polygon : [{ x: z.x - z.width / 2, y: z.y - z.depth / 2 }, { x: z.x + z.width / 2, y: z.y - z.depth / 2 }, { x: z.x + z.width / 2, y: z.y + z.depth / 2 }, { x: z.x - z.width / 2, y: z.y + z.depth / 2 }];

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function distToZone(p: Pt, z: Zone): number {
  if (pointInZone(p, z)) return 0;
  const ps = zonePts(z);
  return Math.min(...ps.map((a, i) => segDist(p, a, ps[(i + 1) % ps.length])));
}

const salesZones = (fp: FloorPlan) => fp.zones.filter((z) => z.categoryId && !z.staffOnly);

function floorMask(fp: FloorPlan, keptZones: Zone[]): Mask | null {
  const sales = salesZones(fp);
  if (!sales.length) return null;
  const pts = sales.flatMap(zonePts);
  const x0 = Math.max(0, Math.min(...pts.map((p) => p.x)) - 2);
  const y0 = Math.max(0, Math.min(...pts.map((p) => p.y)) - 2);
  const x1 = Math.min(fp.widthM, Math.max(...pts.map((p) => p.x)) + 2);
  const y1 = Math.min(fp.depthM, Math.max(...pts.map((p) => p.y)) + 2);
  const nx = Math.max(1, Math.ceil((x1 - x0) / STEP));
  const ny = Math.max(1, Math.ceil((y1 - y0) / STEP));
  const cand = new Uint8Array(nx * ny);
  const outline = fp.storeOutline && fp.storeOutline.length >= 3 ? fp.storeOutline : null;
  const kept = keptZones.filter((z) => z.staffOnly || z.categoryId);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const c = { x: x0 + (i + 0.5) * STEP, y: y0 + (j + 0.5) * STEP };
      if (outline && !inPolygon(c, outline)) continue;
      if (kept.some((z) => pointInZone(c, z))) continue;
      if (sales.some((z) => distToZone(c, z) <= 1.5)) cand[j * nx + i] = 1;
    }
  // Walls cut the floor: the sales floor is what can be reached from the biggest sales zone without crossing one.
  for (const w of fp.objects) {
    if (w.visible === false || w.kind !== 'wall') continue;
    const wb = { ...w, width: w.width + 0.2, depth: w.depth + 0.2 };
    const cs = corners(wb);
    const i0 = Math.max(0, Math.floor((Math.min(...cs.map((p) => p.x)) - x0) / STEP)), i1 = Math.min(nx - 1, Math.floor((Math.max(...cs.map((p) => p.x)) - x0) / STEP));
    const j0 = Math.max(0, Math.floor((Math.min(...cs.map((p) => p.y)) - y0) / STEP)), j1 = Math.min(ny - 1, Math.floor((Math.max(...cs.map((p) => p.y)) - y0) / STEP));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (inPolygon({ x: x0 + (i + 0.5) * STEP, y: y0 + (j + 0.5) * STEP }, cs)) cand[j * nx + i] = 0;
  }
  // The connected floor from the cell nearest the biggest sales zone.
  const big = [...sales].sort((a, b) => zoneArea(b) - zoneArea(a))[0];
  const fill = (ok: Uint8Array) => {
    const out = new Uint8Array(nx * ny);
    let seed = -1, bd = Infinity;
    for (let k = 0; k < nx * ny; k++) {
      if (!ok[k]) continue;
      const d = Math.hypot(x0 + ((k % nx) + 0.5) * STEP - big.x, y0 + (Math.floor(k / nx) + 0.5) * STEP - big.y);
      if (d < bd) (bd = d), (seed = k);
    }
    if (seed < 0) return out;
    const q = [seed];
    out[seed] = 1;
    while (q.length) {
      const k = q.pop()!;
      const i = k % nx, j = Math.floor(k / nx);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a2 = i + di, b2 = j + dj;
        if (a2 < 0 || b2 < 0 || a2 >= nx || b2 >= ny) continue;
        const n = b2 * nx + a2;
        if (ok[n] && !out[n]) (out[n] = 1), q.push(n);
      }
    }
    return out;
  };
  // Grow or shrink a set of cells by one cell (eight neighbours).
  const morph = (src: Uint8Array, grow: boolean) => {
    const out = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let any = false, all = true;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const a2 = i + di, b2 = j + dj;
            const v = a2 >= 0 && b2 >= 0 && a2 < nx && b2 < ny ? src[b2 * nx + a2] : 0;
            any ||= !!v;
            all &&= !!v;
          }
        out[j * nx + i] = (grow ? any : all) ? 1 : 0;
      }
    return out;
  };
  const full = fill(cand);
  // Rooms off the shop floor: shrinking the floor by two cells closes openings under about 2.5 m (a door, or a cubicle's
  // open front between wall stubs), so the fill from the shop floor no longer gets in; growing it back returns the
  // floor's own edges, but not the rooms. A big area cut off that way is real floor, and goes back.
  const core = fill(morph(morph(cand, false), false));
  const grown = morph(morph(core, true), true);
  const on = new Uint8Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) on[k] = core.some(Boolean) ? (grown[k] && full[k] ? 1 : 0) : full[k];
  const BIG_ROOM = 40 / (STEP * STEP); // cells in 40 m²
  const seen = new Uint8Array(nx * ny);
  for (let k0 = 0; k0 < nx * ny; k0++) {
    if (!full[k0] || on[k0] || seen[k0]) continue;
    const part = [k0];
    seen[k0] = 1;
    for (let q = 0; q < part.length; q++) {
      const k = part[q], i = k % nx, j = Math.floor(k / nx);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a2 = i + di, b2 = j + dj;
        if (a2 < 0 || b2 < 0 || a2 >= nx || b2 >= ny) continue;
        const n = b2 * nx + a2;
        if (full[n] && !on[n] && !seen[n]) (seen[n] = 1), part.push(n);
      }
    }
    if (part.length >= BIG_ROOM) for (const k of part) on[k] = 1;
  }
  const rooms = new Uint8Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) rooms[k] = full[k] && !on[k] ? 1 : 0;
  return on.some(Boolean) ? { x0, y0, nx, ny, step: STEP, on, rooms } : null;
}

const inRoom0 = (m: Mask, p: Pt) => {
  const i = Math.floor((p.x - m.x0) / m.step), j = Math.floor((p.y - m.y0) / m.step);
  return i >= 0 && j >= 0 && i < m.nx && j < m.ny && m.rooms[j * m.nx + i] === 1;
};

const inMask = (m: Mask, p: Pt) => {
  const i = Math.floor((p.x - m.x0) / m.step), j = Math.floor((p.y - m.y0) / m.step);
  return i >= 0 && j >= 0 && i < m.nx && j < m.ny && m.on[j * m.nx + i] === 1;
};

/** The outline of the largest connected piece of a set of cells, as a polygon in metres (collinear points dropped). */
function outlineOf(cells: Set<number>, m: Mask): Pt[] | null {
  // Largest 4-connected piece.
  const seen = new Set<number>();
  let best: number[] = [];
  for (const s of cells) {
    if (seen.has(s)) continue;
    const comp = [s];
    seen.add(s);
    for (let h = 0; h < comp.length; h++) {
      const k = comp[h], i = k % m.nx;
      for (const n of [i + 1 < m.nx ? k + 1 : -1, i > 0 ? k - 1 : -1, k + m.nx, k - m.nx]) if (n >= 0 && cells.has(n) && !seen.has(n)) (seen.add(n), comp.push(n));
    }
    if (comp.length > best.length) best = comp;
  }
  if (!best.length) return null;
  const mine = new Set(best);
  const has = (i: number, j: number) => i >= 0 && j >= 0 && i < m.nx && j < m.ny && mine.has(j * m.nx + i);
  // Boundary edges, clockwise round each cell (y down), keyed by their start corner.
  const next = new Map<string, string[]>();
  const add = (a: [number, number], b: [number, number]) => {
    const k = `${a[0]},${a[1]}`;
    next.set(k, [...(next.get(k) ?? []), `${b[0]},${b[1]}`]);
  };
  for (const k of mine) {
    const i = k % m.nx, j = Math.floor(k / m.nx);
    if (!has(i, j - 1)) add([i, j], [i + 1, j]);
    if (!has(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
    if (!has(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
    if (!has(i - 1, j)) add([i, j + 1], [i, j]);
  }
  let loop: string[] = [];
  let bestA = 0;
  while (next.size) {
    const start = next.keys().next().value as string;
    const path = [start];
    let cur = start;
    for (let guard = 0; guard < 100000; guard++) {
      const outs = next.get(cur);
      if (!outs?.length) break;
      const to = outs.shift()!;
      if (!outs.length) next.delete(cur);
      if (to === start) break;
      path.push(to);
      cur = to;
    }
    const ps = path.map((s) => s.split(',').map(Number));
    let a = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], q = ps[(i + 1) % ps.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    if (Math.abs(a) > bestA) (bestA = Math.abs(a)), (loop = path);
  }
  const raw = loop.map((s) => s.split(',').map(Number)).map(([i, j]) => ({ x: m.x0 + i * m.step, y: m.y0 + j * m.step }));
  const out = raw.filter((p, i) => {
    const a = raw[(i - 1 + raw.length) % raw.length], b = raw[(i + 1) % raw.length];
    return Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-9;
  });
  return out.length >= 3 ? out : null;
}

/* ------------------------------------------------------------------ */
/* Build                                                               */
/* ------------------------------------------------------------------ */

export interface BuiltLayout {
  fp: FloorPlan;
  /** Floor share per category before and after, percent, and how deep its zone is (0 at the entrance … 1 at the back). */
  shares: { id: string; before: number; after: number; depth: number }[];
  /** The store's own fixtures, moved into the new layout. */
  fixtures: number;
  /** Own fixtures that did not fit anywhere (left out of the new layout). */
  notPlaced: number;
  /** The AI ideas that were placed, by name. */
  ideas: string[];
  /** Private zones (spa, treatment…): at the back, off the main walkway. */
  private: string[];
}

export function buildLayout(fp: FloorPlan, cats: readonly Category[], brief: Brief, concept: DesignConcept): BuiltLayout | null {
  const aisle = Math.max(1.2, Math.min(2.4, concept.aisleM));

  // The sales floor: reachable from the main sales zones without crossing a wall.
  // The checkout area stays where it is, with its counter: the counter never moves, so neither does its zone.
  const lockedZones = new Set([
    ...brief.lockedZones,
    ...fp.zones.filter((z) => isCheckoutZone(z) || cats.some((c) => c.id === z.categoryId && isCheckoutCategory(c))).map((z) => z.id),
  ]);
  const mask = floorMask(fp, fp.zones.filter((z) => z.staffOnly || lockedZones.has(z.id)));
  if (!mask) return null;
  // Sales zones in walled rooms (mostly off that floor) stay as they are, with their fixtures.
  const onFloor = (z: Zone) => {
    let n = 0, hit = 0;
    for (let x = z.x - z.width / 2 + 0.25; x < z.x + z.width / 2; x += 0.5)
      for (let y = z.y - z.depth / 2 + 0.25; y < z.y + z.depth / 2; y += 0.5)
        if (pointInZone({ x, y }, z)) (n++, inMask(mask, { x, y }) && hit++);
    return n ? hit / n : 0;
  };
  const rooms = new Set(salesZones(fp).filter((z) => !lockedZones.has(z.id) && onFloor(z) < 0.3).map((z) => z.id));

  // What stays.
  const keptZones = fp.zones.filter((z) => z.staffOnly || lockedZones.has(z.id) || !z.categoryId || rooms.has(z.id));
  const keptZoneIds = new Set(keptZones.map((z) => z.id));
  const lockedObjs = new Set(brief.lockedObjects);
  const keep = fp.objects.filter((o) => !isMerch(o) || lockedObjs.has(o.id) || keptZoneIds.has(fixtureZone(o, fp.zones)?.id ?? ''));
  const box = storeBox(fp);
  const side = entranceSide(fp);
  const lateral = side === 'bottom' || side === 'top';
  const Lu = lateral ? box.x1 - box.x0 : box.y1 - box.y0;
  const Lv = lateral ? box.y1 - box.y0 : box.x1 - box.x0;
  if (Lu < 4 || Lv < 4) return null;
  const P = (u: number, v: number): Pt =>
    side === 'bottom' ? { x: box.x0 + u, y: box.y1 - v } : side === 'top' ? { x: box.x0 + u, y: box.y0 + v } : side === 'left' ? { x: box.x0 + v, y: box.y0 + u } : { x: box.x1 - v, y: box.y0 + u };
  const UV = (p: Pt) =>
    side === 'bottom' ? { u: p.x - box.x0, v: box.y1 - p.y } : side === 'top' ? { u: p.x - box.x0, v: p.y - box.y0 } : side === 'left' ? { u: p.y - box.y0, v: p.x - box.x0 } : { u: p.y - box.y0, v: box.x1 - p.x };
  const depthRot = lateral ? 90 : 0; // a fixture with this rotation runs from the entrance towards the back

  // Never build here: solids (with a little room), the doors (room to arrive), the checkout and its queue.
  const blocked: Box[] = [];
  for (const o of keep) {
    if (o.visible === false) continue;
    if (o.kind === 'checkout') blocked.push({ ...o, width: o.width + 3, depth: o.depth + 3 });
    else if (o.kind === 'entrance' || o.kind === 'exit' || o.kind === 'door') blocked.push({ x: o.x, y: o.y, width: Math.max(o.width, 1) + 4, depth: 4.5, rotation: o.rotation });
    else if (SOLID_KINDS.includes(o.kind)) blocked.push({ ...o, width: o.width + 0.3, depth: o.depth + 0.3 });
  }
  const keptZoneBoxes = keptZones.filter((z) => z.staffOnly || lockedZones.has(z.id) || rooms.has(z.id));

  // The floor cells, in the store's frame.
  const cells: { k: number; u: number; v: number }[] = [];
  for (let k = 0; k < mask.on.length; k++) {
    if (!mask.on[k]) continue;
    const c = { x: mask.x0 + ((k % mask.nx) + 0.5) * mask.step, y: mask.y0 + (Math.floor(k / mask.nx) + 0.5) * mask.step };
    cells.push({ k, ...UV(c) });
  }
  const vMin = Math.min(...cells.map((c) => c.v));
  const vMax = Math.max(...cells.map((c) => c.v));

  // The decompression zone: a strip inside the entrance kept open as people arrive.
  const front = vMin + Math.min((vMax - vMin) * 0.12, Math.max(1.5, aisle));
  const doors = doorsOf(fp);
  const doorU = (() => {
    if (!doors.length) return Lu / 2;
    const d = doors.reduce((s, o) => ({ x: s.x + o.x / doors.length, y: s.y + o.y / doors.length }), { x: 0, y: 0 });
    return Math.max(aisle, Math.min(Lu - aisle, UV(d).u));
  })();

  // The store's own fixtures, each with its category (its zone's, or the nearest zone's), and the AI's ideas.
  const cs = layoutCategories({ ...fp, zones: fp.zones.filter((z) => !keptZoneIds.has(z.id)) }, cats);
  const catOf = (id: string) => cats.find((c) => c.id === id)!;
  const keepIds = new Set(keep.map((o) => o.id));
  const inRoom = (p: Pt) => inRoom0(mask, p);
  const catZones = salesZones(fp).filter((z) => !keptZoneIds.has(z.id));
  const catOfObj = (o: FloorPlanObject) => {
    const z = fixtureZone(o, fp.zones);
    if (z?.categoryId && !z.staffOnly) return z.categoryId;
    let best: string | undefined;
    let bd = Infinity;
    for (const c of catZones) {
      const d = distToZone(o, c);
      if (d < bd) (bd = d), (best = c.categoryId!);
    }
    return best;
  };
  // A shelf against a wall: just behind its back there is no floor.
  const onWall = (o: FloorPlanObject) => {
    if (o.kind !== 'shelf') return false;
    const r = rad(o.rotation);
    const n = { x: -Math.sin(r), y: Math.cos(r) };
    return [1, -1].some((s) => !inMask(mask, { x: o.x + s * n.x * (o.depth / 2 + 0.4), y: o.y + s * n.y * (o.depth / 2 + 0.4) }));
  };
  const ideas = (concept.ideas ?? []).filter((i) => cs.some((c) => c.id === i.categoryId));
  const byCat = new Map<string, FloorPlanObject[]>();
  const add = (cat: string, o: FloorPlanObject) => byCat.set(cat, [...(byCat.get(cat) ?? []), o]);
  for (const i of ideas) add(i.categoryId, makeObject('fixture', 0, 0, { width: i.widthM, depth: i.depthM, height: i.heightM, name: `${i.name} (AI idea)`, provenance: 'inferred', idea: { why: i.why, parts: i.parts } }));
  for (const o of fp.objects) {
    if (!isMerch(o) || keepIds.has(o.id)) continue;
    if (inRoom(o)) {
      keep.push(o); // in a room behind a door: it stays where it is
      continue;
    }
    const cat = catOfObj(o);
    if (cat && cs.some((c) => c.id === cat)) add(cat, o);
    else keep.push(o); // no category to move with: it stays where it is
  }
  const wallish = new Set(fp.objects.filter(onWall).map((o) => o.id));
  // Floor each category's fixtures need, with their aisles.
  const usable = cells.filter((c) => c.v >= front);
  const floorArea = Math.max(1, usable.length * mask.step * mask.step);
  const need = (id: string) => (byCat.get(id) ?? []).reduce((s, o) => s + (wallish.has(o.id) ? (o.width + 0.3) * (o.depth + aisle * 0.6) : (o.width + aisle * 0.9) * (o.depth + aisle)), 0);

  // Zones: a front-to-back treemap of the sales floor behind the decompression strip, cut by floor cells so each
  // category gets its share of the real floor, however the store is shaped.
  const rank = new Map(concept.order.map((id, i) => [id, i]));
  const items = cs
    .map((c) => ({ id: c.id, pct: Math.max(3, concept.floorPct[c.id] ?? c.weight, (need(c.id) / floorArea) * 100 * 1.15), r: rank.get(c.id) ?? 1e3 }))
    .sort((a, b) => a.r - b.r);
  if (!items.length || !usable.length) return null;
  const leaves: { id: string; cells: typeof usable }[] = [];

  // Private categories (spa, treatment, consultation…) first: a compact rectangle in the back corner farthest from the
  // entrance line, grown until it holds its share of the floor; the treemap shares out the rest.
  const privateCells = new Set<number>();
  const totalPct = items.reduce((s, x) => s + x.pct, 0);
  for (const it of items.filter((x) => isPrivate(catOf(x.id), fp))) {
    const free = usable.filter((c) => !privateCells.has(c.k));
    const want = Math.max(4, Math.round((usable.length * it.pct) / totalPct));
    if (free.length < want * 2) break;
    const uLo = Math.min(...free.map((c) => c.u)), uHi = Math.max(...free.map((c) => c.u));
    const vTop = Math.max(...free.map((c) => c.v)) + mask.step;
    const farLow = doorU - uLo > uHi - doorU; // the far side from the entrance line
    let d = Math.sqrt((want * mask.step * mask.step) / 1.3);
    let got: typeof free = [];
    for (let g = 0; g < 40; g++) {
      const w = d * 1.3;
      got = free.filter((c) => c.v >= vTop - d && (farLow ? c.u <= uLo + w : c.u >= uHi - w));
      if (got.length >= want) break;
      d *= 1.06;
    }
    for (const c of got) privateCells.add(c.k);
    leaves.push({ id: it.id, cells: got });
  }
  const privateIds = new Set(leaves.map((l) => l.id));
  const tm = (its: typeof items, cl: typeof usable) => {
    if (its.length === 1 || cl.length < 2) return void leaves.push({ id: its[0].id, cells: cl });
    const total = its.reduce((s, x) => s + x.pct, 0);
    const us = cl.map((c) => c.u), vs = cl.map((c) => c.v);
    const du = Math.max(...us) - Math.min(...us), dv = Math.max(...vs) - Math.min(...vs);
    let a: typeof its, b: typeof its, key: 'u' | 'v';
    if (dv >= du * 0.8) {
      // Cut across: the front of the order goes nearer the entrance.
      let k = 1, best = Infinity;
      for (let i = 1, s = 0; i < its.length; i++) {
        s += its[i - 1].pct;
        if (Math.abs(s - total / 2) < best) (best = Math.abs(s - total / 2)), (k = i);
      }
      a = its.slice(0, k);
      b = its.slice(k);
      key = 'v';
    } else {
      // Cut side by side: both halves keep the front-to-back order.
      a = its.filter((_, i) => i % 2 === 0);
      b = its.filter((_, i) => i % 2 === 1);
      key = 'u';
    }
    const sorted = [...cl].sort((x, y) => x[key] - y[key]);
    const n = Math.max(1, Math.min(sorted.length - 1, Math.round((sorted.length * a.reduce((s, x) => s + x.pct, 0)) / total)));
    tm(a, sorted.slice(0, n));
    tm(b, sorted.slice(n));
  };
  const rest = items.filter((x) => !privateIds.has(x.id));
  if (rest.length) tm(rest, usable.filter((c) => !privateCells.has(c.k)));
  // Privacy: a busy zone (café, kids…) never borders a private one. Within 3 m of a private zone, it swaps places with
  // the quiet zone of the most similar size that is clear of every private zone.
  if (privateCells.size) {
    const R = Math.round(3 / mask.step);
    const near = new Set<number>();
    for (const k of privateCells) {
      const i = k % mask.nx, j = Math.floor(k / mask.nx);
      for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
        const a2 = i + di, b2 = j + dj;
        if (a2 >= 0 && b2 >= 0 && a2 < mask.nx && b2 < mask.ny) near.add(b2 * mask.nx + a2);
      }
    }
    const touches = (l: (typeof leaves)[number]) => l.cells.some((c) => near.has(c.k));
    for (const l of leaves) {
      if (privateIds.has(l.id) || !isNoisy(catOf(l.id), fp) || !touches(l)) continue;
      const other = leaves
        .filter((o) => o !== l && !privateIds.has(o.id) && !isNoisy(catOf(o.id), fp) && !touches(o))
        .sort((a, b) => Math.abs(a.cells.length - l.cells.length) - Math.abs(b.cells.length - l.cells.length))[0];
      if (other) [l.id, other.id] = [other.id, l.id];
    }
  }
  const oldZone = (id: string) => fp.zones.find((z) => z.categoryId === id);
  const newZones: Zone[] = [];
  const zoneDepth = new Map<string, number>();
  for (const { id, cells: cl } of leaves) {
    const poly = outlineOf(new Set(cl.map((c) => c.k)), mask);
    if (!poly) continue;
    const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
    const c = catOf(id);
    const old = oldZone(id);
    newZones.push({
      id: uid('zone'), name: old?.name ?? c.name, categoryId: id, color: old?.color ?? c.color, description: old?.description,
      x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, width: Math.max(...xs) - Math.min(...xs), depth: Math.max(...ys) - Math.min(...ys), polygon: poly,
    });
    zoneDepth.set(id, (cl.reduce((s, x) => s + x.v, 0) / cl.length - front) / Math.max(1e-6, vMax - front));
  }
  const zonesAll = [...newZones, ...keptZones]; // kept zones last: they win where they overlap
  const norm = (r: number) => ((r % 360) + 360) % 360;

  // The main walkway, from the entrance to the back of the sales floor.
  // The walkway stops short of private zones: it never runs through them.
  const open = cells.filter((c) => !privateCells.has(c.k));
  const backAt = (u: number) => {
    const near = open.filter((c) => Math.abs(c.u - u) < 1);
    return near.length ? Math.max(...near.map((c) => c.v)) - aisle : vMax - aisle;
  };
  const walkW = aisle * 1.25;
  let walkNodes: Pt[];
  if (concept.style === 'loop') {
    const us = open.map((c) => c.u);
    const uA = Math.min(...us), uB = Math.max(...us);
    const u0 = uA + (uB - uA) * 0.24, u1 = uA + (uB - uA) * 0.76, v0 = front + (vMax - front) * 0.15, v1 = Math.min(backAt(u0), backAt(u1));
    walkNodes = [P(doorU, vMin), P(doorU, v0), P(u1, v0), P(u1, v1), P(u0, v1), P(u0, v0), P(doorU, v0)];
  } else {
    walkNodes = [P(doorU, vMin), P(doorU, backAt(doorU))];
  }
  const corridors = walkNodes.slice(1).map((b, i) => segBox(walkNodes[i], b, walkW));
  blocked.push(...corridors);
  const walkpath: Walkpath = { id: uid('walk'), name: `Main walkway (${concept.name})`, mode: 'preferred', nodes: walkNodes, width: walkW };


  // A fixture fits when it, and a margin round it, is on this zone's floor and clear of everything placed.
  const placed = new BoxIndex();
  const blockedIdx = new BoxIndex();
  for (const x of blocked) blockedIdx.add(x);
  const inZone = (b: Box, z: Zone, margin: number) => {
    const big = corners({ ...b, width: b.width + 2 * margin, depth: b.depth + 2 * margin });
    const pts = [...big, ...big.map((p, i) => ({ x: (p.x + big[(i + 1) % 4].x) / 2, y: (p.y + big[(i + 1) % 4].y) / 2 })), { x: b.x, y: b.y }];
    return pts.every((p) => pointInZone(p, z)) && corners(b).every((p) => inMask(mask, p));
  };
  const fits = (b: Box, z: Zone, gap: number, margin: number) => {
    if (!inZone(b, z, margin)) return false;
    if (blockedIdx.hits(b)) return false;
    if (keptZoneBoxes.some((x) => pointInZone(b, x) || corners(b).some((p) => pointInZone(p, x)))) return false;
    return !placed.hits(b, gap);
  };
  const moved: FloorPlanObject[] = [];
  const left: FloorPlanObject[] = [];
  const put = (o: FloorPlanObject, b: Box) => {
    placed.add(b);
    moved.push({ ...o, x: b.x, y: b.y, rotation: norm(b.rotation) });
  };
  const toWalk = (p: Pt) => Math.min(...walkNodes.slice(1).map((b, i) => segDist(p, walkNodes[i], b)));
  const zoneOfCat = new Map(newZones.map((z) => [z.categoryId!, z]));

  for (const z of newZones) {
    const mine = byCat.get(z.categoryId!) ?? [];
    if (!mine.length) continue;
    const sign = UV(z).u < doorU ? -1 : 1; // left or right of the walkway
    const phi = concept.style === 'angled' || concept.style === 'boutique' ? depthRot + concept.angle * sign : depthRot;
    const gap = aisle * (concept.style === 'boutique' ? 0.75 : 0.9);
    const wallQ = mine.filter((o) => wallish.has(o.id)).sort((a, b) => b.width - a.width);
    const features = mine.filter((o) => !wallish.has(o.id) && isFeature(o)).sort((a, b) => (b.idea ? 1 : 0) - (a.idea ? 1 : 0) || b.width * b.depth - a.width * a.depth);
    const gonds = mine.filter((o) => !wallish.has(o.id) && !isFeature(o));
    const poly = z.polygon!;
    let area2 = 0;
    for (let i = 0; i < poly.length; i++) area2 += poly[i].x * poly[(i + 1) % poly.length].y - poly[(i + 1) % poly.length].x * poly[i].y;
    const cw = area2 > 0; // y down: positive = clockwise on screen

    // 1. Wall shelves along the zone's edges that are walls (no floor just outside), back to the wall.
    for (let e = 0; e < poly.length && wallQ.length; e++) {
      const a = poly[e], b = poly[(e + 1) % poly.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1) continue;
      const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      const n = cw ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x }; // inward
      const mid = { x: (a.x + b.x) / 2 - n.x * 0.4, y: (a.y + b.y) / 2 - n.y * 0.4 };
      if (inMask(mask, mid)) continue; // floor carries on: not a wall
      const rot = (Math.atan2(d.y, d.x) * 180) / Math.PI;
      let t = 0;
      while (wallQ.length && t < len) {
        let done = false;
        for (let k = 0; k < wallQ.length && !done; k++) {
          const o = wallQ[k];
          if (t + o.width > len + 1e-6) continue;
          for (let off = 0.05; off <= 0.8 && !done; off += 0.15) {
            const c = { x: a.x + d.x * (t + o.width / 2) + n.x * (off + o.depth / 2), y: a.y + d.y * (t + o.width / 2) + n.y * (off + o.depth / 2) };
            const bx: Box = { x: c.x, y: c.y, width: o.width, depth: o.depth, rotation: rot };
            if (fits(bx, z, 0.02, 0)) {
              put(o, bx);
              wallQ.splice(k, 1);
              t += o.width + 0.02;
              done = true;
            }
          }
        }
        if (!done) t += 0.3;
      }
    }
    gonds.push(...wallQ); // shelves with no wall left stand free

    // 2. Feature fixtures as near the main walkway as they fit.
    const pts: { p: Pt; d: number }[] = [];
    for (let x = z.x - z.width / 2; x <= z.x + z.width / 2 + 1e-6; x += 0.3)
      for (let y = z.y - z.depth / 2; y <= z.y + z.depth / 2 + 1e-6; y += 0.3) if (pointInZone({ x, y }, z)) pts.push({ p: { x, y }, d: toWalk({ x, y }) });
    pts.sort((a, b) => a.d - b.d);
    for (const o of features) {
      let ok: Box | null = null;
      for (const { p } of pts) {
        for (const rot of [phi, phi + 90, o.rotation]) {
          const bx: Box = { x: p.x, y: p.y, width: o.width, depth: o.depth, rotation: rot };
          if (fits(bx, z, gap, aisle * 0.25)) {
            ok = bx;
            break;
          }
        }
        if (ok) break;
      }
      if (ok) put(o, ok);
      else left.push(o);
    }

    // 3. Gondolas in rows at the concept's angle; a few row offsets are tried and the one that fits the most is kept.
    if (!gonds.length) continue;
    const rowStep = Math.max(...gonds.map((o) => o.depth)) + aisle;
    const half = (r: number) => {
      const d = { x: Math.cos(rad(r)), y: Math.sin(rad(r)) };
      const n = { x: -d.y, y: d.x };
      return { d, n, Hn: (z.width / 2) * Math.abs(n.x) + (z.depth / 2) * Math.abs(n.y), Hd: (z.width / 2) * Math.abs(d.x) + (z.depth / 2) * Math.abs(d.y) };
    };
    const lay = (sOff: number) => {
      const got: { o: FloorPlanObject; b: Box }[] = [];
      const rest: FloorPlanObject[] = [];
      for (const o of [...gonds].sort((a, b) => b.width - a.width)) {
        let ok: Box | null = null;
        for (const r of [phi, phi + 90]) {
          const { d, n, Hn, Hd } = half(r);
          for (let s2 = -Hn + o.depth / 2 + aisle * 0.5 + sOff; s2 <= Hn - o.depth / 2 + 1e-6 && !ok; s2 += rowStep)
            for (let t = -Hd + o.width / 2; t <= Hd - o.width / 2 + 1e-6; t += 0.25) {
              const bx: Box = { x: z.x + s2 * n.x + t * d.x, y: z.y + s2 * n.y + t * d.y, width: o.width, depth: o.depth, rotation: r };
              if (fits(bx, z, gap, aisle * 0.5) && !got.some((x) => overlaps(bx, x.b, gap))) {
                ok = bx;
                break;
              }
            }
          if (ok) break;
        }
        if (ok) got.push({ o, b: ok });
        else rest.push(o);
      }
      return { got, rest, area: got.reduce((s3, x) => s3 + x.b.width * x.b.depth, 0) };
    };
    let best = lay(0);
    for (const k of [1 / 3, 2 / 3]) {
      const t = lay(k * rowStep);
      if (t.area > best.area + 1e-6) best = t;
    }
    for (const { o, b } of best.got) put(o, b);
    left.push(...best.rest);
  }

  // Second pass: what did not fit tries again in its own zone with narrower (still walkable, ≥ 0.9 m) aisles.
  const squeeze = Math.max(0.9, aisle * 0.6);
  const catOfLeft = new Map<string, string>();
  for (const [cat, list] of byCat) for (const o of list) catOfLeft.set(o.id, cat);
  for (const o of left.splice(0)) {
    const z = zoneOfCat.get(catOfLeft.get(o.id) ?? '');
    let ok: Box | null = null;
    if (z) {
      for (let x = z.x - z.width / 2; x <= z.x + z.width / 2 + 1e-6 && !ok; x += 0.25)
        for (let y = z.y - z.depth / 2; y <= z.y + z.depth / 2 + 1e-6 && !ok; y += 0.25)
          for (const r of [depthRot, depthRot + 90, o.rotation]) {
            const bx: Box = { x, y, width: o.width, depth: o.depth, rotation: r };
            if (fits(bx, z, squeeze, squeeze * 0.5)) {
              ok = bx;
              break;
            }
          }
    }
    if (ok) put(o, ok);
    else left.push(o);
  }

  let next: FloorPlan = {
    ...fp,
    objects: [...keep, ...moved],
    zones: zonesAll,
    walkpaths: [...fp.walkpaths.filter((w) => w.mode !== 'preferred'), walkpath],
  };
  // Drop anything moved that overlaps or that no shopper can reach.
  const movedIds = new Set(moved.map((o) => o.id));
  const bad = findInvalidObjectIds(next.objects, next.widthM, next.depthM);
  const lost = unreachableIds(next, cats);
  const dropped = next.objects.filter((o) => movedIds.has(o.id) && (bad.has(o.id) || lost.has(o.id)));
  next = { ...next, objects: next.objects.filter((o) => !dropped.includes(o)) };
  const fixtures = next.objects.filter((o) => movedIds.has(o.id) && !o.idea).length;
  if (!fixtures) return null;
  const notPlaced = [...left, ...dropped].filter((o) => !o.idea);
  const placedIdeas = next.objects.filter((o) => o.idea);

  const before = floorShares(fp);
  const after = floorShares(next);
  const shares = newZones.map((z) => ({ id: z.categoryId!, before: before[z.categoryId!] ?? 0, after: after[z.categoryId!] ?? 0, depth: zoneDepth.get(z.categoryId!) ?? 0 }));
  return { fp: next, shares, fixtures, notPlaced: notPlaced.length, ideas: placedIdeas.map((o) => o.name), private: newZones.filter((z) => privateIds.has(z.categoryId!)).map((z) => z.name) };
}

/** The store's own fixtures per category, for the AI: "Skincare: 3 gondolas, 1 table". */
export function fixtureMix(fp: FloorPlan, cats: readonly Category[]): string[] {
  const by = new Map<string, Map<string, number>>();
  for (const o of fp.objects) {
    if (!isMerch(o)) continue;
    const z = fixtureZone(o, fp.zones);
    if (!z?.categoryId || z.staffOnly) continue;
    const word = isFeature(o) && o.name && !/^(fixture|table|counter)\b/i.test(o.name) ? o.name.replace(/\s*\d+$/, '').toLowerCase() : KIND_WORDS[o.kind] ?? o.kind;
    const m = by.get(z.categoryId) ?? new Map<string, number>();
    m.set(word, (m.get(word) ?? 0) + 1);
    by.set(z.categoryId, m);
  }
  return [...by].map(([id, m]) => `${cats.find((c) => c.id === id)?.name ?? id}: ${[...m].map(([w, n]) => `${n} ${w}${n > 1 && !w.endsWith('s') ? 's' : ''}`).join(', ')}`);
}

/** What the simulation found about the current layout, in short lines for the AI. */
export function findingsOf(r: SimulationResult, fp: FloorPlan, cats: readonly Category[]): string[] {
  const name = (id: string | null | undefined) => cats.find((c) => c.id === id)?.name ?? 'a fixture';
  const fx = fixtureStats(r).filter((f) => f.categoryId);
  const by = [...fx].sort((a, b) => a.passes.mean - b.passes.mean);
  const out: string[] = [];
  if (by.length) out.push(`Quietest fixtures: ${by.slice(0, 3).map((f) => name(f.categoryId)).join(', ')}.`);
  if (by.length) out.push(`Busiest fixtures: ${by.slice(-3).reverse().map((f) => name(f.categoryId)).join(', ')}.`);
  out.push(`${fp.objects.filter(isMerch).length} merchandise fixtures now.`);
  return out;
}
