import { pointInBox } from '../domain/geometry';
import { nearestWalkable } from '../domain/navgrid';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { cellCentre, distanceField, type SimGrid } from './grid';

export interface Opening {
  cells: number[];
  field: Float64Array;
}

/** Where shoppers come in and go out. Fixtures and their front cells are in fixtures.ts. */
export interface Targets {
  /** Walkable cells of each entrance, entrances sorted by id; an arrival picks an entrance, then a cell across its width. */
  entranceCells: number[][];
  /** Stable ids of those entrances (same order), and their widths: the door draw is tied to ids, weighted by width. */
  entranceIds: string[];
  entranceWidths: number[];
  /** All entrance cells, flattened. */
  spawnCells: number[];
  /** One entry per entrance / exit (and per separate exit in older plans). Shoppers leave by the cheapest one. */
  exits: Opening[];
}

// `categories` is kept in the signature so callers need not change when entrances become category-aware.
export function buildTargets(fp: FloorPlan, g: SimGrid, _categories?: readonly Category[]): Targets {
  const visibleObjs = fp.objects.filter((o) => o.visible);
  // Sorted by id, so the same arrival draw lands on the same door in any layout that has that door (spec F).
  const usable = visibleObjs
    .filter((o) => o.kind === 'entrance')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((o) => ({ o, cells: openingCells(g, o) }))
    .filter((e) => e.cells.length);
  // Shoppers step in anywhere across an entrance's width, not all on one cell.
  const entranceCells = usable.map((e) => e.cells);
  const entranceIds = usable.map((e) => e.o.id);
  const entranceWidths = usable.map((e) => Math.max(0.1, e.o.width));
  const spawnCells = entranceCells.flat();
  // An entrance is also an exit, as in most stores; a separate exit object (older plans) adds another way out.
  const exits = visibleObjs.filter((o) => o.kind === 'entrance' || o.kind === 'exit')
    .map((o) => openingCells(g, o))
    .filter((cells) => cells.length)
    .map((cells) => ({ cells, field: distanceField(g, cells) }));
  return { entranceCells, entranceIds, entranceWidths, spawnCells, exits };
}

/** Walkable cells inside an opening's box, plus the nearest walkable cell to its centre. */
function openingCells(g: SimGrid, o: FloorPlanObject): number[] {
  const out = new Set<number>();
  for (let i = 0; i < g.cols * g.rows; i++) if (!g.blocked[i] && pointInBox(cellCentre(g, i), o, 0)) out.add(i);
  const c = nearestWalkable(g, o);
  if (c) out.add(c.r * g.cols + c.c);
  return [...out].sort((a, b) => a - b);
}
