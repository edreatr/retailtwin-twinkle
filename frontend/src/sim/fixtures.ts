import { FIXTURE_KINDS } from '../domain/catalogue';
import { bareZones, fixtureZone, pointInBox, pointInZone, zoneArea } from '../domain/geometry';
import { nearestWalkable, reachableFrom } from '../domain/navgrid';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { cellCentre, distanceField, type SimGrid } from './grid';

/** A walkable cell within this distance of a fixture is in front of it: walking into one is a pass, stopping there is a stop. */
export const BROWSE_REACH = 0.6;
/** Standing spots for planned stops are front cells thinned to a lattice with this spacing (metres). */
export const SPOT_SPACING = 0.5;
/** A fixture longer than this holds proportionally more shoppers before it counts as crowded (metres; the longest catalogue fixture). */
export const CROWD_REF_M = 2.4;
/** Standing spots stop this far short of the end of a shelf or gondola face, so nobody stands at the corner (metres). */
export const FACE_END_INSET = 0.15;
/** Shelves and gondolas are browsed from their long faces only (not the ends); other fixtures from every side. */
const LONG_FACE_ONLY = new Set(['shelf', 'gondola']);

/**
 * Is p beside a face of the fixture (where a shopper stands to browse), rather than past its corners? For shelves and
 * gondolas only the long faces count: shoppers stand along the shelves, not at the ends or corners. A wall shelf's
 * back is against the wall, so only its front is walkable.
 */
export function besideFace(p: { x: number; y: number }, o: Pick<FloorPlanObject, 'kind' | 'x' | 'y' | 'width' | 'depth' | 'rotation'>): boolean {
  const r = (-o.rotation * Math.PI) / 180;
  const dx = p.x - o.x, dy = p.y - o.y;
  const lx = Math.abs(dx * Math.cos(r) - dy * Math.sin(r));
  const ly = Math.abs(dx * Math.sin(r) + dy * Math.cos(r));
  const alongX = lx <= o.width / 2 - FACE_END_INSET; // beside a face running along the width
  const alongY = ly <= o.depth / 2 - FACE_END_INSET;
  if (!LONG_FACE_ONLY.has(o.kind) || o.width === o.depth) return alongX || alongY;
  return o.width > o.depth ? alongX : alongY;
}

export interface SimFixture {
  id: string;
  name: string;
  /** Index into the input categories (every SimFixture has one: uncategorised fixtures are left out). */
  ci: number;
  /** Observed attractiveness multiplier from the plan (missing = 1). Used only when the scenario turns it on. */
  attractiveness: number;
  /** Crowd-tolerance multiplier: max(1, length / CROWD_REF_M). A 6 m run holds more shoppers than a 1.2 m bay. */
  crowdScale: number;
  /** Walkable front cells reachable from an entrance. Empty when the fixture cannot be reached. */
  front: number[];
  /** Front cells beside a face (see besideFace), thinned to about SPOT_SPACING apart: where shoppers stand to browse. */
  spots: number[];
  /** Front cells beside a face: a shopper standing on one browses where they are; elsewhere in the front (an end or
   *  corner) they step to a spot first. */
  face: Set<number>;
  /** Cheapest walking cost from every cell to the nearest front cell (Infinity if unreachable). A* lower bound. */
  cost: Float64Array;
  /** Walking metres along that cheapest route. Used in the Huff draws. */
  metres: Float64Array;
}

export interface FixtureIndex {
  fixtures: SimFixture[];
  /** Fixture indices per category. */
  byCategory: number[][];
  /** Per category: metres from every cell to the category's nearest reachable fixture (Infinity if none). */
  categoryMetres: Float64Array[];
  /** Compressed rows: fixtures whose front contains cell i are frontList[frontStart[i] .. frontStart[i + 1] − 1]. */
  frontStart: Int32Array;
  frontList: Int32Array;
  /** Fixtures standing in no categorised zone (not modelled), for the analysis to mention. */
  uncategorised: number;
}

const isMerch = (o: FloorPlanObject) => (FIXTURE_KINDS as readonly string[]).includes(o.kind);

/**
 * `fields: false` skips the per-fixture walking-cost maps (cost, metres, categoryMetres come back empty): enough to
 * know which fixtures can be reached and where shoppers stand, and much quicker on a large store.
 */
export function buildFixtureIndex(fp: FloorPlan, g: SimGrid, categories: readonly Category[], entranceCells: readonly number[][], opts: { fields?: boolean } = {}): FixtureIndex {
  const fields = opts.fields !== false;
  const field = (front: number[]) => {
    if (!fields) return { cost: new Float64Array(0), metres: new Float64Array(0) };
    const metres = new Float64Array(n);
    return { cost: distanceField(g, front, metres), metres };
  };
  const n = g.cols * g.rows;
  const reach = new Uint8Array(n);
  for (const cells of entranceCells) {
    const s = cells[0];
    const r = reachableFrom(g, { c: s % g.cols, r: Math.floor(s / g.cols) });
    for (let i = 0; i < n; i++) reach[i] |= r[i];
  }

  const catIndex = new Map(categories.map((c, i) => [c.id, i]));
  // Nobody stands in a doorway to browse (an open shopfront's entrance can even sit outside the lease line).
  const doors = fp.objects.filter((o) => o.visible !== false && (o.kind === 'entrance' || o.kind === 'exit'));
  const inDoorway = (p: { x: number; y: number }) => doors.some((o) => pointInBox(p, o, g.cell));
  // Thin cells to standing spots about SPOT_SPACING apart (greedy, in grid order). A fixed grid lattice could miss a
  // whole face whose one row of cells fell between lattice rows.
  const thin = (cells: number[]) => {
    const kept: { x: number; y: number }[] = [];
    const out: number[] = [];
    const min2 = (SPOT_SPACING - 1e-6) ** 2;
    for (const i of cells) {
      const p = cellCentre(g, i);
      if (kept.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < min2)) continue;
      kept.push(p);
      out.push(i);
    }
    return out;
  };

  const fixtures: SimFixture[] = [];
  let uncategorised = 0;
  for (const o of fp.objects) {
    if (!o.visible || !isMerch(o)) continue;
    const z = fixtureZone(o, fp.zones);
    const ci = z?.categoryId ? catIndex.get(z.categoryId) : undefined;
    if (ci === undefined || z?.staffOnly) { // a staff-only zone (BOH) is never a shopping target
      uncategorised++;
      continue;
    }
    // Only scan the fixture's bounding square (plus reach) instead of the whole grid.
    const rad = Math.hypot(o.width, o.depth) / 2 + BROWSE_REACH;
    const c0 = Math.max(0, Math.floor((o.x - rad) / g.cell));
    const c1 = Math.min(g.cols - 1, Math.floor((o.x + rad) / g.cell));
    const r0 = Math.max(0, Math.floor((o.y - rad) / g.cell));
    const r1 = Math.min(g.rows - 1, Math.floor((o.y + rad) / g.cell));
    const front: number[] = [];
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * g.cols + c;
        if (!g.blocked[i] && reach[i] && pointInBox(cellCentre(g, i), o, BROWSE_REACH)) front.push(i);
      }
    if (!front.length) {
      // A fixture squeezed against a wall can have no front cell inside its reach: use the nearest walkable cell.
      const near = nearestWalkable(g, o);
      if (near && reach[near.r * g.cols + near.c]) front.push(near.r * g.cols + near.c);
    }
    // Where shoppers stand: beside a face, not at the ends or corners (all of the front if no cell qualifies).
    const besideF = front.filter((i) => besideFace(cellCentre(g, i), o) && !inDoorway(cellCentre(g, i)));
    const face = besideF.length ? besideF : front;
    const thinned = thin(face);
    const { cost, metres } = field(front);
    fixtures.push({
      id: o.id,
      name: o.name,
      ci,
      attractiveness: Number.isFinite(o.attractiveness) && (o.attractiveness as number) >= 0 ? (o.attractiveness as number) : 1,
      crowdScale: Math.max(1, Math.max(o.width, o.depth) / CROWD_REF_M),
      front,
      spots: thinned.length ? thinned : face,
      face: new Set(face),
      cost,
      metres,
    });
  }

  // A sales zone with no fixtures in it (e.g. a bare model with a zoning plan) is still shopped: its open floor is one
  // browse target, so shoppers stop and browse there instead of skipping the zone (PLAN-11b Q2).
  for (const z of bareZones(fp)) {
    const ci = catIndex.get(z.categoryId!);
    if (ci === undefined) continue;
    const front: number[] = [];
    for (let i = 0; i < n; i++) if (!g.blocked[i] && reach[i] && pointInZone(cellCentre(g, i), z)) front.push(i);
    if (!front.length) continue;
    // Open floor has no faces: anywhere in the zone is a place to stand, thinned on a SPOT_SPACING lattice (quicker
    // than the face thinning above on a large area).
    const lattice = Math.max(1, Math.round(SPOT_SPACING / g.cell));
    const thinned = front.filter((i) => (i % g.cols) % lattice === 0 && Math.floor(i / g.cols) % lattice === 0);
    const { cost, metres } = field(front);
    fixtures.push({
      id: `zone-floor:${z.id}`,
      name: `${z.name} (open floor)`,
      ci,
      attractiveness: 1,
      crowdScale: Math.max(1, Math.sqrt(zoneArea(z)) / CROWD_REF_M),
      front,
      spots: thinned.length ? thinned : front,
      face: new Set(front),
      cost,
      metres,
    });
  }

  const byCategory: number[][] = categories.map(() => []);
  fixtures.forEach((f, k) => byCategory[f.ci].push(k));
  const categoryMetres = !fields ? [] : byCategory.map((ks) => {
    const out = new Float64Array(n).fill(Infinity);
    for (const k of ks) {
      const m = fixtures[k].metres;
      for (let i = 0; i < n; i++) if (m[i] < out[i]) out[i] = m[i];
    }
    return out;
  });

  // Compressed rows of fixtures per front cell (in fixture order, so iteration is deterministic).
  const frontStart = new Int32Array(n + 1);
  for (const f of fixtures) for (const i of f.front) frontStart[i + 1]++;
  for (let i = 0; i < n; i++) frontStart[i + 1] += frontStart[i];
  const fill = frontStart.slice(0, n);
  const frontList = new Int32Array(frontStart[n]);
  fixtures.forEach((f, k) => {
    for (const i of f.front) frontList[fill[i]++] = k;
  });

  return { fixtures, byCategory, categoryMetres, frontStart, frontList, uncategorised };
}
