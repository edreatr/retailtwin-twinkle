import { blockOutsideStore, blockStaffZones, buildNavGrid, type NavGrid } from '../domain/navgrid';
import type { FloorPlan } from '../domain/types';

/**
 * Walking cost per metre (docs/MODEL.md, "Movement"): 1 inside a marked (preferred) walkpath, `offPathCost` on any
 * other walkable cell (default 1.5, a labelled assumption), and RESTRICTED_FACTOR × offPathCost inside a restricted
 * walkpath. Blocked walkpaths are already obstacles in the NavGrid.
 */
export const ON_PATH_COST = 1;
export const RESTRICTED_FACTOR = 2;

export interface SimGrid extends NavGrid {
  /** Per-cell cost multiplier (1 = normal floor). */
  mult: Float32Array;
}

/** 8 neighbours as [dc, dr]; the fixed order makes tie-breaking deterministic. */
export const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

export function buildSimGrid(fp: FloorPlan, cell: number, agentRadius: number, offPathCost = 1): SimGrid {
  const nav = blockOutsideStore(blockStaffZones(buildNavGrid(fp, cell, agentRadius), fp.zones), fp);
  const mult = new Float32Array(nav.cols * nav.rows).fill(offPathCost);
  // Preferred first, then restricted, so restricted wins where corridors overlap.
  for (const mode of ['preferred', 'restricted'] as const) {
    const m = mode === 'preferred' ? ON_PATH_COST : RESTRICTED_FACTOR * offPathCost;
    for (const w of fp.walkpaths) {
      if (w.mode !== mode) continue;
      const half = w.width / 2;
      for (let i = 1; i < w.nodes.length; i++) {
        const a = w.nodes[i - 1];
        const b = w.nodes[i];
        const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - half) / cell));
        const c1 = Math.min(nav.cols - 1, Math.floor((Math.max(a.x, b.x) + half) / cell));
        const r0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - half) / cell));
        const r1 = Math.min(nav.rows - 1, Math.floor((Math.max(a.y, b.y) + half) / cell));
        for (let r = r0; r <= r1; r++)
          for (let c = c0; c <= c1; c++)
            if (segDist((c + 0.5) * cell, (r + 0.5) * cell, a.x, a.y, b.x, b.y) <= half) mult[r * nav.cols + c] = m;
      }
    }
  }
  return { ...nav, mult };
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export const cellCentre = (g: NavGrid, i: number) => ({ x: ((i % g.cols) + 0.5) * g.cell, y: (Math.floor(i / g.cols) + 0.5) * g.cell });

/**
 * Can a shopper step from cell (c, r) by (dc, dr)? The target must be walkable, and a diagonal step needs both
 * orthogonal neighbours walkable too (no corner cutting), so a straight line between the two cell centres never
 * crosses a blocked cell.
 */
export function canStep(g: NavGrid, c: number, r: number, dc: number, dr: number): boolean {
  const cc = c + dc;
  const rr = r + dr;
  if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows || g.blocked[rr * g.cols + cc]) return false;
  if (dc !== 0 && dr !== 0) return !g.blocked[r * g.cols + cc] && !g.blocked[rr * g.cols + c];
  return true;
}

/** Cost of a step between neighbouring cells i and j: length × mean of their multipliers (symmetric). */
export function stepCost(g: SimGrid, i: number, j: number, diagonal: boolean): number {
  return g.cell * (diagonal ? Math.SQRT2 : 1) * ((g.mult[i] + g.mult[j]) / 2);
}

/**
 * Dijkstra distance field: the cheapest walking cost from every cell to the nearest source cell
 * (Infinity where unreachable). Same shortest routes A* would find, but one field answers the route length from
 * every cell at once, which the destination choice needs for every candidate category.
 */
export function distanceField(g: SimGrid, sources: readonly number[], metresOut?: Float64Array): Float64Array {
  const n = g.cols * g.rows;
  const dist = new Float64Array(n).fill(Infinity);
  // Optional: walking metres along the cheapest route (the cost includes the walkpath multipliers; metres do not).
  if (metresOut) metresOut.fill(Infinity);
  const heap = new MinHeap();
  for (const s of sources) {
    if (s < 0 || s >= n || g.blocked[s] || dist[s] === 0) continue;
    dist[s] = 0;
    if (metresOut) metresOut[s] = 0;
    heap.push(0, s);
  }
  while (heap.size) {
    const [d, i] = heap.pop();
    if (d > dist[i]) continue;
    const c = i % g.cols;
    const r = (i - c) / g.cols;
    for (const [dc, dr] of NEIGHBOURS) {
      if (!canStep(g, c, r, dc, dr)) continue;
      const j = (r + dr) * g.cols + (c + dc);
      const diag = dc !== 0 && dr !== 0;
      const nd = d + stepCost(g, i, j, diag);
      if (nd < dist[j]) {
        dist[j] = nd;
        if (metresOut) metresOut[j] = metresOut[i] + g.cell * (diag ? Math.SQRT2 : 1);
        heap.push(nd, j);
      }
    }
  }
  return dist;
}

/** Binary min-heap of (key, value); ties broken by value so the pop order is deterministic. */
export class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] < key || (k[p] === key && v[p] <= val)) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): [number, number] {
    const k = this.k;
    const v = this.v;
    const top: [number, number] = [k[0], v[0]];
    const lk = k.pop()!;
    const lv = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= k.length) break;
        const rr = l + 1;
        const m = rr < k.length && (k[rr] < k[l] || (k[rr] === k[l] && v[rr] < v[l])) ? rr : l;
        if (lk < k[m] || (lk === k[m] && lv <= v[m])) break;
        k[i] = k[m];
        v[i] = v[m];
        i = m;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}
