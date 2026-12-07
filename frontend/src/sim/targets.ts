import { pointInBox } from '../domain/geometry';
import { nearestWalkable } from '../domain/navgrid';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { cellCentre, distanceField, type SimGrid } from './grid';
import { cellAt, lineOfSight, walkableAt, type Pt } from './path';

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
  /** Checkout counters, sorted by id: the walkable cells in front of each (where a shopper stands to pay) and the
   *  walking cost to them from every cell. Shoppers who buy go to the cheapest one before leaving. */
  checkouts: Checkout[];
}

export interface Checkout extends Opening {
  id: string;
  /** Where the queue stands, front first: queue[0] is the place to pay, the rest run out from the counter QUEUE_SPACING
   *  apart along walkable floor, turning round walls and fixtures rather than crossing them. */
  queue: Pt[];
  queueCells: number[];
}

/** Gap between people in a checkout queue, metres, and the longest line drawn (people past it wait at its end). */
export const QUEUE_SPACING = 0.5;
export const MAX_QUEUE_SPOTS = 16;
/** A queue keeps at least this far from an entrance / exit, so it never blocks the way in or out (metres). */
export const QUEUE_DOOR_CLEARANCE = 1;

/** A walkable cell within this distance of a checkout counter is in front of it (where a shopper stands to pay). */
export const CHECKOUT_REACH = 0.6;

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
  const checkouts = visibleObjs
    .filter((o) => o.kind === 'checkout')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((o) => ({ id: o.id, cells: frontCells(g, o) }))
    .filter((c) => c.cells.length)
    .map((c) => {
      const o = visibleObjs.find((x) => x.id === c.id)!;
      const exitField = exits[0]?.field;
      const queue = queueLine(g, o, exitField, exits.flatMap((e) => e.cells).map((i) => cellCentre(g, i)));
      return { ...c, field: distanceField(g, c.cells), queue, queueCells: queue.map((p) => cellAt(g, p.x, p.y)) };
    });
  return { entranceCells, entranceIds, entranceWidths, spawnCells, exits, checkouts };
}

/**
 * The queue line of a checkout counter. The place to pay is in front of one of the counter's long sides: the side with
 * room for a queue (the longer straight run of floor out from the counter; if equal, the side nearer the way out). From
 * there the line runs straight away from the counter, one place every QUEUE_SPACING; where a wall or fixture is in the
 * way it turns (45°, then 90°) and carries on in the new direction. It never crosses anything, and stops when it cannot
 * go on.
 */
export function queueLine(g: SimGrid, o: FloorPlanObject, exitField?: Float64Array, doors: readonly Pt[] = []): Pt[] {
  const r = (o.rotation * Math.PI) / 180;
  const n = { x: -Math.sin(r), y: Math.cos(r) }; // local +y: across the counter's depth
  const out = o.depth / 2 + 0.45;
  const lines = [1, -1]
    .map((s) => ({ x: o.x + n.x * out * s, y: o.y + n.y * out * s, h: { x: n.x * s, y: n.y * s } }))
    .filter((p) => walkableAt(g, p.x, p.y))
    .map((p) => ({ ...growLine(g, o, p, p.h, doors), exit: exitField ? exitField[cellAt(g, p.x, p.y)] : 0 }))
    .sort((a, b) => b.straight - a.straight || b.line.length - a.line.length || a.exit - b.exit);
  // The place to pay itself may sit by a door; the line then has only that place, and the other side wins on length.
  if (lines.length) return lines[0].line;
  const c = nearestWalkable(g, o);
  return c ? [cellCentre(g, c.r * g.cols + c.c)] : [];
}

function growLine(g: SimGrid, o: FloorPlanObject, start: Pt, dir: Pt, doors: readonly Pt[]): { line: Pt[]; straight: number } {
  const nearDoor = (p: Pt) => doors.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < QUEUE_DOOR_CLEARANCE);
  const line: Pt[] = [{ x: start.x, y: start.y }];
  let h = dir;
  let straight = 0;
  let turned = false;
  const turn = (v: Pt, deg: number) => {
    const a = (deg * Math.PI) / 180;
    return { x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) };
  };
  while (line.length < MAX_QUEUE_SPOTS) {
    const prev = line[line.length - 1];
    let next: Pt | null = null;
    for (const deg of [0, 45, -45, 90, -90]) {
      const d = turn(h, deg);
      const p = { x: prev.x + d.x * QUEUE_SPACING, y: prev.y + d.y * QUEUE_SPACING };
      if (!walkableAt(g, p.x, p.y) || !lineOfSight(g, prev, p) || nearDoor(p)) continue;
      if (pointInBox(p, o, CHECKOUT_REACH * 0.5)) continue; // not back along the counter itself
      if (line.slice(0, -1).some((q) => Math.hypot(q.x - p.x, q.y - p.y) < QUEUE_SPACING * 0.9)) continue; // no doubling back
      next = p;
      if (deg !== 0) turned = true;
      else if (!turned) straight++;
      h = d;
      break;
    }
    if (!next) break;
    line.push(next);
  }
  return { line, straight };
}

/** Walkable cells within CHECKOUT_REACH of a counter (the nearest walkable cell if it stands against a wall). */
function frontCells(g: SimGrid, o: FloorPlanObject): number[] {
  const out: number[] = [];
  for (let i = 0; i < g.cols * g.rows; i++) if (!g.blocked[i] && pointInBox(cellCentre(g, i), o, CHECKOUT_REACH)) out.push(i);
  if (!out.length) {
    const c = nearestWalkable(g, o);
    if (c) out.push(c.r * g.cols + c.c);
  }
  return out;
}

/** Walkable cells inside an opening's box, plus the nearest walkable cell to its centre. */
function openingCells(g: SimGrid, o: FloorPlanObject): number[] {
  const out = new Set<number>();
  for (let i = 0; i < g.cols * g.rows; i++) if (!g.blocked[i] && pointInBox(cellCentre(g, i), o, 0)) out.add(i);
  const c = nearestWalkable(g, o);
  if (c) out.add(c.r * g.cols + c.c);
  return [...out].sort((a, b) => a - b);
}
