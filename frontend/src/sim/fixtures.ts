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
  /** Front cells on the SPOT_SPACING lattice: where a shopper stands for a planned stop. */
  spots: number[];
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

export function buildFixtureIndex(fp: FloorPlan, g: SimGrid, categories: readonly Category[], entranceCells: readonly number[][]): FixtureIndex {
  const n = g.cols * g.rows;
  const reach = new Uint8Array(n);
  for (const cells of entranceCells) {
    const s = cells[0];
    const r = reachableFrom(g, { c: s % g.cols, r: Math.floor(s / g.cols) });
    for (let i = 0; i < n; i++) reach[i] |= r[i];
  }

  const catIndex = new Map(categories.map((c, i) => [c.id, i]));
  const lattice = Math.max(1, Math.round(SPOT_SPACING / g.cell));
  const onLattice = (i: number) => (i % g.cols) % lattice === 0 && Math.floor(i / g.cols) % lattice === 0;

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
    const thinned = front.filter(onLattice);
    const metres = new Float64Array(n);
    const cost = distanceField(g, front, metres);
    fixtures.push({
      id: o.id,
      name: o.name,
      ci,
      attractiveness: Number.isFinite(o.attractiveness) && (o.attractiveness as number) >= 0 ? (o.attractiveness as number) : 1,
      crowdScale: Math.max(1, Math.max(o.width, o.depth) / CROWD_REF_M),
      front,
      spots: thinned.length ? thinned : front,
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
    const thinned = front.filter(onLattice);
    const metres = new Float64Array(n);
    const cost = distanceField(g, front, metres);
    fixtures.push({
      id: `zone-floor:${z.id}`,
      name: `${z.name} (open floor)`,
      ci,
      attractiveness: 1,
      crowdScale: Math.max(1, Math.sqrt(zoneArea(z)) / CROWD_REF_M),
      front,
      spots: thinned.length ? thinned : front,
      cost,
      metres,
    });
  }

  const byCategory: number[][] = categories.map(() => []);
  fixtures.forEach((f, k) => byCategory[f.ci].push(k));
  const categoryMetres = byCategory.map((ks) => {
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
