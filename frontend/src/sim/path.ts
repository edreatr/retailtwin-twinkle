import { cellCentre, NEIGHBOURS, type SimGrid } from './grid';

export interface Pt {
  x: number;
  y: number;
}

const isBlocked = (g: SimGrid, c: number, r: number) => c < 0 || r < 0 || c >= g.cols || r >= g.rows || g.blocked[r * g.cols + c] === 1;

export const cellAt = (g: SimGrid, x: number, y: number) =>
  Math.min(g.rows - 1, Math.max(0, Math.floor(y / g.cell))) * g.cols + Math.min(g.cols - 1, Math.max(0, Math.floor(x / g.cell)));

export const walkableAt = (g: SimGrid, x: number, y: number) =>
  x >= 0 && y >= 0 && x < g.cols * g.cell && y < g.rows * g.cell && !g.blocked[cellAt(g, x, y)];

/**
 * True if the straight segment a→b crosses only walkable cells (exact grid traversal, Amanatides–Woo). Where the
 * segment passes exactly through a cell corner, both side cells must be walkable too. The NavGrid already inflates
 * obstacles by the shopper's radius, so a clear centre line means the shopper's body clears the obstacles.
 * `maxMult`: also refuse any cell whose walking cost is above it (used by smoothPath so a shortcut never leaves a
 * walkpath the route was following).
 */
export function lineOfSight(g: SimGrid, a: Pt, b: Pt, maxMult = Infinity): boolean {
  const s = g.cell;
  let c = Math.floor(a.x / s);
  let r = Math.floor(a.y / s);
  const bad = (cc: number, rr: number) => isBlocked(g, cc, rr) || g.mult[rr * g.cols + cc] > maxMult + 1e-6;
  if (bad(c, r)) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const stepC = Math.sign(dx);
  const stepR = Math.sign(dy);
  const tDeltaX = dx !== 0 ? s / Math.abs(dx) : Infinity;
  const tDeltaY = dy !== 0 ? s / Math.abs(dy) : Infinity;
  let tMaxX = dx > 0 ? ((c + 1) * s - a.x) / dx : dx < 0 ? (c * s - a.x) / dx : Infinity;
  let tMaxY = dy > 0 ? ((r + 1) * s - a.y) / dy : dy < 0 ? (r * s - a.y) / dy : Infinity;
  for (let guard = 0; Math.min(tMaxX, tMaxY) <= 1 && guard < 100000; guard++) {
    if (Math.abs(tMaxX - tMaxY) < 1e-9) {
      if (bad(c + stepC, r) || bad(c, r + stepR)) return false;
      c += stepC;
      r += stepR;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
    } else if (tMaxX < tMaxY) {
      c += stepC;
      tMaxX += tDeltaX;
    } else {
      r += stepR;
      tMaxY += tDeltaY;
    }
    if (bad(c, r)) return false;
  }
  return true;
}

/** Reusable A* buffers per grid (a generation stamp avoids clearing them for every search). */
interface Scratch {
  g: Float64Array;
  from: Int32Array;
  stamp: Uint32Array;
  closed: Uint32Array;
  heapK: Float64Array;
  heapV: Int32Array;
  gen: number;
  minMult: number;
}
const scratch = new WeakMap<SimGrid, Scratch>();

function scratchFor(g: SimGrid): Scratch {
  let s = scratch.get(g);
  if (!s) {
    const n = g.cols * g.rows;
    let minMult = Infinity;
    for (let i = 0; i < n; i++) if (g.mult[i] < minMult) minMult = g.mult[i];
    // Each cell can be pushed at most once per improving neighbour (≤ 8 times), so 8n + 1 entries always suffice.
    s = {
      g: new Float64Array(n), from: new Int32Array(n), stamp: new Uint32Array(n), closed: new Uint32Array(n),
      heapK: new Float64Array(8 * n + 1), heapV: new Int32Array(8 * n + 1), gen: 0, minMult: Math.min(1, minMult),
    };
    scratch.set(g, s);
  }
  return s;
}

/**
 * A* over the walking-cost grid (same step costs and no-corner-cutting rule as the distance fields). Returns the
 * cells from start (exclusive) to goal (inclusive), or null when the goal cannot be reached.
 *
 * `lowerBound` is an optional distance field to a set of cells that includes the goal (e.g. all of a category's
 * browse spots). Its value never exceeds the true cost to the goal and it is consistent, so max(octile, field)
 * stays an admissible, consistent heuristic: the route is still optimal, but far fewer cells are expanded.
 */
export function astar(g: SimGrid, start: number, goal: number, lowerBound?: Float64Array): number[] | null {
  if (g.blocked[start] || g.blocked[goal]) return null;
  if (start === goal) return [];
  const s = scratchFor(g);
  s.gen++;
  const gen = s.gen;
  const gc = goal % g.cols;
  const gr = (goal - gc) / g.cols;
  // Octile distance × the cheapest multiplier on the grid keeps the heuristic admissible.
  const h = (i: number) => {
    const c = i % g.cols;
    const dx = Math.abs(c - gc);
    const dy = Math.abs((i - c) / g.cols - gr);
    const oct = g.cell * s.minMult * (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy));
    const lb = lowerBound ? lowerBound[i] : 0;
    return lb > oct && Number.isFinite(lb) ? lb : oct;
  };
  // On open floor many cells tie on f = g + h, and A* would explore the whole plateau. Inflating h by 0.01% breaks
  // ties towards the goal; routes are at most 0.01% longer than optimal.
  const TIE = 1 + 1e-4;
  const cols = g.cols;
  const rows = g.rows;
  const blocked = g.blocked;
  const mult = g.mult;
  const gs = s.g;
  const from = s.from;
  const stamp = s.stamp;
  const closed = s.closed;
  const hk = s.heapK;
  const hv = s.heapV;
  let size = 0;
  // Binary heap on preallocated typed arrays (ties broken by cell index, so the order is deterministic).
  const push = (key: number, val: number) => {
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] < key || (hk[p] === key && hv[p] <= val)) break;
      hk[i] = hk[p];
      hv[i] = hv[p];
      i = p;
    }
    hk[i] = key;
    hv[i] = val;
  };
  const pop = (): number => {
    const top = hv[0];
    size--;
    const lk = hk[size];
    const lv = hv[size];
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= size) break;
      const r = l + 1;
      const m = r < size && (hk[r] < hk[l] || (hk[r] === hk[l] && hv[r] < hv[l])) ? r : l;
      if (lk < hk[m] || (lk === hk[m] && lv <= hv[m])) break;
      hk[i] = hk[m];
      hv[i] = hv[m];
      i = m;
    }
    hk[i] = lk;
    hv[i] = lv;
    return top;
  };

  gs[start] = 0;
  stamp[start] = gen;
  from[start] = -1;
  push(h(start) * TIE, start);
  const half = g.cell / 2;
  const halfDiag = (g.cell * Math.SQRT2) / 2;
  while (size) {
    const i = pop();
    if (closed[i] === gen) continue;
    closed[i] = gen;
    if (i === goal) {
      const out: number[] = [];
      for (let k = goal; k !== start; k = from[k]) out.push(k);
      return out.reverse();
    }
    const c = i % cols;
    const r = (i - c) / cols;
    const gi = gs[i];
    const mi = mult[i];
    for (let k = 0; k < 8; k++) {
      const dc = NB_DC[k];
      const dr = NB_DR[k];
      const cc = c + dc;
      const rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
      const j = rr * cols + cc;
      if (blocked[j] || closed[j] === gen) continue;
      const diag = k >= 4;
      if (diag && (blocked[r * cols + cc] || blocked[rr * cols + c])) continue; // no corner cutting
      // Same cost as stepCost(): length × mean of the two multipliers.
      const ng = gi + (diag ? halfDiag : half) * (mi + mult[j]);
      if (stamp[j] !== gen || ng < gs[j]) {
        stamp[j] = gen;
        gs[j] = ng;
        from[j] = i;
        push(ng + h(j) * TIE, j);
      }
    }
  }
  return null;
}

/** NEIGHBOURS split into two typed arrays for the A* inner loop (orthogonal first, then diagonal). */
const NB_DC = Int8Array.from(NEIGHBOURS.map((n) => n[0]));
const NB_DR = Int8Array.from(NEIGHBOURS.map((n) => n[1]));

/**
 * Straighten a cell path into waypoints: from each anchor, walk forward to the farthest path cell still in direct
 * line of sight and make that the next waypoint. Shoppers then walk straight lines and turn only where the layout
 * makes them, instead of zig-zagging through cell centres. The last waypoint is always the goal cell's centre.
 * A shortcut may only cross floor that costs no more than the cells it replaces, so a route that A* laid along a
 * walkpath keeps to it at bends instead of cutting the corner across off-path floor; open floor is cut freely.
 */
export function smoothPath(g: SimGrid, from: Pt, cells: readonly number[]): Pt[] {
  const out: Pt[] = [];
  let anchor = from;
  // A shopper nudged off-centre may not see the first path cell directly; step to their own cell's centre first.
  if (cells.length && !lineOfSight(g, from, cellCentre(g, cells[0]))) {
    anchor = cellCentre(g, cellAt(g, from.x, from.y));
    out.push(anchor);
  }
  let i = 0;
  while (i < cells.length) {
    let j = i;
    let worst = Math.max(g.mult[cellAt(g, anchor.x, anchor.y)] ?? 0, g.mult[cells[i]]);
    while (j + 1 < cells.length) {
      const w = Math.max(worst, g.mult[cells[j + 1]]);
      if (!lineOfSight(g, anchor, cellCentre(g, cells[j + 1]), w)) break;
      worst = w;
      j++;
    }
    const p = cellCentre(g, cells[j]);
    out.push(p);
    anchor = p;
    i = j + 1;
  }
  // Give corners some room: every bend of a smoothed route sits at an obstacle's corner, so nudge it out into the open.
  for (let k = 0; k < out.length - 1; k++) {
    const prev = k ? out[k - 1] : from;
    const q = awayFromCorner(g, out[k], prev, out[k + 1]);
    if (q) out[k] = q;
  }
  return out;
}

/**
 * Walkers pass a corner with some room (engine 0.18.0): a route bend moved up to CORNER_ROOM_M away from the obstacles
 * around it (the furthest of 100%, 66% or 33% of that that works), if the walker can still walk straight to it and on
 * from it at no extra cost per metre. Without it every route turning at a gondola end funnels through the same
 * corner cell. Null when it cannot move.
 */
export const CORNER_ROOM_M = 0.45;
function awayFromCorner(g: SimGrid, p: Pt, prev: Pt, next: Pt): Pt | null {
  const c0 = Math.floor(p.x / g.cell), r0 = Math.floor(p.y / g.cell);
  const R = 3;
  let vx = 0, vy = 0;
  for (let dr = -R; dr <= R; dr++)
    for (let dc = -R; dc <= R; dc++) {
      if (!isBlocked(g, c0 + dc, r0 + dr)) continue;
      const bx = (c0 + dc + 0.5) * g.cell, by = (r0 + dr + 0.5) * g.cell;
      const d2 = (p.x - bx) ** 2 + (p.y - by) ** 2;
      if (d2 > (R * g.cell) ** 2) continue;
      vx += (p.x - bx) / d2;
      vy += (p.y - by) / d2;
    }
  const len = Math.hypot(vx, vy);
  if (len < 1e-9) return null;
  const m = g.mult[cellAt(g, p.x, p.y)];
  for (const f of [1, 2 / 3, 1 / 3]) {
    const q = { x: p.x + (vx / len) * CORNER_ROOM_M * f, y: p.y + (vy / len) * CORNER_ROOM_M * f };
    if (!walkableAt(g, q.x, q.y) || g.mult[cellAt(g, q.x, q.y)] > m + 1e-6) continue;
    if (lineOfSight(g, prev, q, m) && lineOfSight(g, q, next, m)) return q;
  }
  return null;
}

/** A* then smoothing: waypoints from a point to a goal cell, or null if unreachable. */
export function planRoute(g: SimGrid, from: Pt, goal: number, lowerBound?: Float64Array): Pt[] | null {
  const cells = astar(g, cellAt(g, from.x, from.y), goal, lowerBound);
  return cells ? smoothPath(g, from, cells) : null;
}
