import { bounds, boxesOverlap, pointInBox, round, type Pt } from './geometry';
import type { FloorPlan, ObjectKind, Walkpath, WalkpathMode } from './types';

/**
 * 0.5 m walkpath tiles (PLAN-5 §2.1), shared by 2D and 3D. Origin at the plan's (0, 0) corner; only tiles wholly
 * inside the plan exist. A tile is occupied when its centre is inside a visible solid object, and a door tile when
 * its square overlaps a visible entrance (or an older plan's exit; door wins). Staff doors are not doorways. Windows and hidden objects are ignored.
 */
export const TILE = 0.5;
export interface Tile { i: number; j: number }
export type TileState = 'free' | 'occupied' | 'door';
/** state: 0 free, 1 occupied, 2 door; row-major (j * cols + i). */
export interface TileMap { cols: number; rows: number; state: Uint8Array }
export type PlanLike = Pick<FloorPlan, 'objects' | 'widthM' | 'depthM'>;

const BLOCK_KINDS: ObjectKind[] = ['wall', 'pillar', 'shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout'];
// Shopper doorways; a staff door is closed to shoppers, so its tiles stay as the wall it sits in.
const DOOR_KINDS: ObjectKind[] = ['entrance', 'exit'];
const STATES: TileState[] = ['free', 'occupied', 'door'];

export const tileOf = (p: Pt): Tile => ({ i: Math.floor(p.x / TILE), j: Math.floor(p.y / TILE) });
export const tileCentre = (t: Tile): Pt => ({ x: (t.i + 0.5) * TILE, y: (t.j + 0.5) * TILE });
export const sameTile = (a: Pt, b: Pt) => {
  const ta = tileOf(a);
  const tb = tileOf(b);
  return ta.i === tb.i && ta.j === tb.j;
};
export const tilesInPlan = (fp: Pick<FloorPlan, 'widthM' | 'depthM'>) => ({
  // 1e-9 keeps an exact multiple (e.g. 20 m = 40 tiles) from losing a tile to float error
  cols: Math.max(0, Math.floor(fp.widthM / TILE + 1e-9)),
  rows: Math.max(0, Math.floor(fp.depthM / TILE + 1e-9)),
});

export function buildTileMap(fp: PlanLike): TileMap {
  const { cols, rows } = tilesInPlan(fp);
  const state = new Uint8Array(cols * rows);
  const range = (o: Parameters<typeof bounds>[0]) => {
    const b = bounds(o);
    return [Math.max(0, Math.floor(b.minX / TILE)), Math.min(cols - 1, Math.floor(b.maxX / TILE)), Math.max(0, Math.floor(b.minY / TILE)), Math.min(rows - 1, Math.floor(b.maxY / TILE))];
  };
  for (const o of fp.objects) {
    if (!o.visible || !BLOCK_KINDS.includes(o.kind)) continue;
    const [i0, i1, j0, j1] = range(o);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointInBox(tileCentre({ i, j }), o)) state[j * cols + i] = 1;
  }
  for (const o of fp.objects) {
    if (!o.visible || !DOOR_KINDS.includes(o.kind)) continue;
    const [i0, i1, j0, j1] = range(o);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const c = tileCentre({ i, j });
        if (boxesOverlap({ x: c.x, y: c.y, width: TILE, depth: TILE, rotation: 0 }, o, 1e-6)) state[j * cols + i] = 2;
      }
  }
  return { cols, rows, state };
}

/** Memoised on the objects array and plan size, so hover and pointer moves never rebuild it. */
let memo: { objects: PlanLike['objects']; w: number; d: number; map: TileMap } | null = null;
export function tileMapFor(fp: PlanLike): TileMap {
  if (!memo || memo.objects !== fp.objects || memo.w !== fp.widthM || memo.d !== fp.depthM) memo = { objects: fp.objects, w: fp.widthM, d: fp.depthM, map: buildTileMap(fp) };
  return memo.map;
}

export function tileState(t: Tile, fp: PlanLike): TileState | null {
  const m = tileMapFor(fp);
  if (t.i < 0 || t.j < 0 || t.i >= m.cols || t.j >= m.rows) return null;
  return STATES[m.state[t.j * m.cols + t.i]];
}

/** Free and door tiles are pickable; with a Blocked path any tile inside the plan is. */
export function canPick(t: Tile, fp: PlanLike, mode: WalkpathMode): boolean {
  const s = tileState(t, fp);
  return s !== null && (mode === 'blocked' || s !== 'occupied');
}

/** The point a walkpath click or drag gives: the tile centre with Snap on, the raw point (1 mm) with Snap off; null if refused. */
export function pickPoint(raw: Pt, fp: PlanLike, mode: WalkpathMode, snap: boolean): Pt | null {
  const t = tileOf(raw);
  if (!canPick(t, fp, mode)) return null;
  return snap ? tileCentre(t) : { x: round(raw.x, 0.001), y: round(raw.y, 0.001) };
}

/** Nearest pickable tile centre to p, searching outward ring by ring (for inserting a point on a line). */
export function nearestPickable(p: Pt, fp: PlanLike, mode: WalkpathMode): Pt | null {
  const m = tileMapFor(fp);
  const t0 = tileOf(p);
  let best: Pt | null = null;
  let bestD = Infinity;
  for (let r = 0; r <= Math.max(m.cols, m.rows); r++) {
    for (let j = t0.j - r; j <= t0.j + r; j++)
      for (let i = t0.i - r; i <= t0.i + r; i++) {
        if (Math.max(Math.abs(i - t0.i), Math.abs(j - t0.j)) !== r || !canPick({ i, j }, fp, mode)) continue;
        const c = tileCentre({ i, j });
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bestD) [best, bestD] = [c, d];
      }
    // a tile in ring r+1 is at least r*TILE away; stop once nothing closer can exist
    if (best && bestD <= r * TILE) break;
  }
  return best;
}

/** Both ends of the path lie on door tiles (D1). */
export function pathEndsAtDoor(w: Pick<Walkpath, 'nodes'>, fp: PlanLike): boolean {
  const ends = [w.nodes[0], w.nodes[w.nodes.length - 1]];
  return ends.every((n) => !!n && tileState(tileOf(n), fp) === 'door');
}
