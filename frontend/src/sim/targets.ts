import { fixtureZone, pointInBox, zoneAt } from '../domain/geometry';
import { nearestWalkable, reachableFrom } from '../domain/navgrid';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { cellCentre, distanceField, type SimGrid } from './grid';

/** A walkable cell within this distance of a category's fixture is a place to browse it from. */
export const BROWSE_REACH = 0.6;
/** Browse spots are thinned to a lattice with this spacing (metres), so neighbouring spots are distinct places. */
export const SPOT_SPACING = 0.5;

export interface CategoryTargets {
  /** Browse-spot cells: every walkable place along the category's fixtures, on a SPOT_SPACING lattice. */
  spots: number[];
  /** Distance field to the nearest spot (Infinity if none). Used for the travel term. */
  field: Float64Array;
  /** Walkable floor of the category's zones, m² (at least one cell), for density. */
  areaM2: number;
}

export interface Opening {
  cells: number[];
  field: Float64Array;
}

export interface Targets {
  /** Walkable cells of each entrance; an arrival picks an entrance, then a cell across its width. */
  entranceCells: number[][];
  /** All entrance cells, flattened. */
  spawnCells: number[];
  /** One entry per exit (per entrance when the plan has no exit). Shoppers leave by the cheapest one. */
  exits: Opening[];
  /** Category index per cell (-1 outside every categorised zone); last-drawn zone wins, as in the editor. */
  cellCategory: Int16Array;
  categories: CategoryTargets[];
}

export function buildTargets(fp: FloorPlan, g: SimGrid, categories: readonly Category[]): Targets {
  const n = g.cols * g.rows;
  const visibleObjs = fp.objects.filter((o) => o.visible);
  const entrances = visibleObjs.filter((o) => o.kind === 'entrance');
  // Shoppers step in anywhere across an entrance's width, not all on one cell.
  const entranceCells = entrances.map((o) => openingCells(g, o)).filter((cells) => cells.length);
  const spawnCells = entranceCells.flat();

  const exitObjs = visibleObjs.filter((o) => o.kind === 'exit');
  const exits = (exitObjs.length ? exitObjs : entrances)
    .map((o) => openingCells(g, o))
    .filter((cells) => cells.length)
    .map((cells) => ({ cells, field: distanceField(g, cells) }));

  const reach = new Uint8Array(n);
  for (const cells of entranceCells) {
    const s = cells[0];
    const r = reachableFrom(g, { c: s % g.cols, r: Math.floor(s / g.cols) });
    for (let i = 0; i < n; i++) reach[i] |= r[i];
  }

  const catIndex = new Map(categories.map((c, i) => [c.id, i]));
  const cellCategory = new Int16Array(n).fill(-1);
  const walkableInCat = new Array(categories.length).fill(0);
  for (let i = 0; i < n; i++) {
    const z = zoneAt(cellCentre(g, i), fp.zones);
    const ci = z?.categoryId ? catIndex.get(z.categoryId) : undefined;
    if (ci === undefined) continue;
    cellCategory[i] = ci;
    if (!g.blocked[i]) walkableInCat[ci]++;
  }

  const fixturesByCat: FloorPlanObject[][] = categories.map(() => []);
  for (const o of visibleObjs) {
    const z = fixtureZone(o, fp.zones);
    const ci = z?.categoryId ? catIndex.get(z.categoryId) : undefined;
    if (ci !== undefined) fixturesByCat[ci].push(o);
  }

  const lattice = Math.max(1, Math.round(SPOT_SPACING / g.cell));
  const onLattice = (i: number) => (i % g.cols) % lattice === 0 && Math.floor(i / g.cols) % lattice === 0;

  const cats = categories.map((_, ci): CategoryTargets => {
    const near: number[] = [];
    const inZone: number[] = [];
    for (let i = 0; i < n; i++) {
      if (g.blocked[i]) continue;
      const p = cellCentre(g, i);
      if (fixturesByCat[ci].some((f) => pointInBox(p, f, BROWSE_REACH))) near.push(i);
      else if (cellCategory[i] === ci) inZone.push(i);
    }
    // Prefer reachable cells next to the category's fixtures, then anywhere reachable in its zones. If nothing is
    // reachable, keep the unreachable candidates so the engine records a route failure instead of hiding it.
    const reachable = (xs: number[]) => xs.filter((i) => reach[i]);
    const pool = [reachable(near), reachable(inZone), near, inZone].find((xs) => xs.length) ?? [];
    const thinned = pool.filter(onLattice);
    const spots = thinned.length ? thinned : pool;
    return { spots, field: distanceField(g, spots), areaM2: Math.max(1, walkableInCat[ci]) * g.cell * g.cell };
  });

  return { entranceCells, spawnCells, exits, cellCategory, categories: cats };
}

/** Walkable cells inside an opening's box, plus the nearest walkable cell to its centre. */
function openingCells(g: SimGrid, o: FloorPlanObject): number[] {
  const out = new Set<number>();
  for (let i = 0; i < g.cols * g.rows; i++) if (!g.blocked[i] && pointInBox(cellCentre(g, i), o, 0)) out.add(i);
  const c = nearestWalkable(g, o);
  if (c) out.add(c.r * g.cols + c.c);
  return [...out].sort((a, b) => a - b);
}
