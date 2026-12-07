import { bounds, distanceToZone, pointInBox, pointInZone, SOLID_KINDS, type Pt } from './geometry';
import type { FloorPlan, FloorPlanObject, Zone } from './types';

export interface NavGrid {
  cell: number;
  cols: number;
  rows: number;
  /** 1 = blocked, 0 = walkable. Row-major. */
  blocked: Uint8Array;
}

/**
 * Rasterise the editable store geometry into a walkable grid. Solid objects (walls, pillars, fixtures,
 * windows) are inflated by the agent radius. Blocked walkpaths are also stamped as obstacles.
 * Entrances (and exits in older plans) deliberately stay walkable; a staff door is closed to shoppers, so it blocks.
 */
export function buildNavGrid(fp: FloorPlan, cell = 0.25, agentRadius = 0.2): NavGrid {
  const cols = Math.ceil(fp.widthM / cell);
  const rows = Math.ceil(fp.depthM / cell);
  const blocked = new Uint8Array(cols * rows);
  const openings = fp.objects.filter((o) => o.visible && (o.kind === 'entrance' || o.kind === 'exit'));

  // Architecture first (walls, columns, windows, staff doors), then the openings cut through it, then the furniture:
  // an opening is a gap in its wall, never a way through a fixture standing in front of it.
  const ARCH: string[] = ['wall', 'pillar', 'window', 'door'];
  const stamp = (o: FloorPlanObject) => {
    const b = bounds(o);
    const c0 = Math.max(0, Math.floor((b.minX - agentRadius) / cell));
    const c1 = Math.min(cols - 1, Math.floor((b.maxX + agentRadius) / cell));
    const r0 = Math.max(0, Math.floor((b.minY - agentRadius) / cell));
    const r1 = Math.min(rows - 1, Math.floor((b.maxY + agentRadius) / cell));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const p = { x: (c + 0.5) * cell, y: (r + 0.5) * cell };
        if (pointInBox(p, o, agentRadius)) blocked[r * cols + c] = 1;
      }
    }
  };
  const solid = (o: FloorPlanObject) => o.visible && (SOLID_KINDS.includes(o.kind) || o.kind === 'door'); // a staff door: closed to shoppers
  for (const o of fp.objects) if (solid(o) && ARCH.includes(o.kind)) stamp(o);
  // Cells inside an opening are always passable so doors cut through their wall: across its width only, but through
  // the whole wall it sits in, plus the agent radius either side (the wall's inflated band), or a thin opening drawn
  // on a thick wall leaves a closed band and nobody gets in.
  const wallHalf = Math.max(0, ...fp.objects.filter((o) => o.visible && o.kind === 'wall').map((w) => Math.min(w.width, w.depth) / 2));
  for (const o of openings) {
    const across = Math.max(o.depth / 2, wallHalf) + agentRadius;
    const t = (-o.rotation * Math.PI) / 180;
    const reach = Math.hypot(o.width / 2, across);
    for (let r = Math.max(0, Math.floor((o.y - reach) / cell)); r <= Math.min(rows - 1, Math.floor((o.y + reach) / cell)); r++) {
      for (let c = Math.max(0, Math.floor((o.x - reach) / cell)); c <= Math.min(cols - 1, Math.floor((o.x + reach) / cell)); c++) {
        const dx = (c + 0.5) * cell - o.x;
        const dy = (r + 0.5) * cell - o.y;
        const u = dx * Math.cos(t) - dy * Math.sin(t); // along the opening's width
        const v = dx * Math.sin(t) + dy * Math.cos(t); // across it, through the wall
        if (Math.abs(u) <= o.width / 2 && Math.abs(v) <= across) blocked[r * cols + c] = 0;
      }
    }
  }
  for (const o of fp.objects) if (solid(o) && !ARCH.includes(o.kind)) stamp(o);
  // Blocked walkpaths act as hard navigation constraints.
  for (const w of fp.walkpaths) {
    if (w.mode !== 'blocked') continue;
    for (let i = 1; i < w.nodes.length; i++) stampSegment(blocked, cols, rows, cell, w.nodes[i - 1], w.nodes[i], w.width / 2);
  }
  return { cell, cols, rows, blocked };
}

/**
 * Simulated shoppers never enter a staff-only zone (BOH): every cell whose centre lies in one is blocked, after the
 * openings pass so a door can't reopen it. Walk mode has its own collision and is not affected. Mutates and returns g.
 */
export function blockStaffZones(g: NavGrid, zones: readonly Zone[]): NavGrid {
  // Any cell that touches the zone is blocked (centre within half a cell diagonal), not only cells centred in it: a
  // shopper stands anywhere in a cell, so an edge cell centred outside could still put them a few cm inside BOH.
  const reach = (g.cell * Math.SQRT2) / 2;
  for (const z of zones) {
    if (!z.staffOnly) continue;
    for (let i = 0; i < g.blocked.length; i++) {
      if (distanceToZone({ x: ((i % g.cols) + 0.5) * g.cell, y: (Math.floor(i / g.cols) + 0.5) * g.cell }, z) <= reach) g.blocked[i] = 1;
    }
  }
  return g;
}

/**
 * Simulated shoppers stay on the store's own floor: with a lease line from the zoning plan, every cell outside it is
 * blocked, except the cells of an entrance (an open shopfront's entrance sits on the line). Mutates and returns g.
 */
export function blockOutsideStore(g: NavGrid, fp: Pick<FloorPlan, 'storeOutline' | 'objects'>): NavGrid {
  const ring = fp.storeOutline;
  if (!ring || ring.length < 3) return g;
  const store: Zone = { id: 'store', name: 'store', categoryId: null, x: 0, y: 0, width: 0, depth: 0, polygon: ring };
  const doors = fp.objects.filter((o) => o.visible !== false && (o.kind === 'entrance' || o.kind === 'exit'));
  for (let i = 0; i < g.blocked.length; i++) {
    if (g.blocked[i]) continue;
    const p = { x: ((i % g.cols) + 0.5) * g.cell, y: (Math.floor(i / g.cols) + 0.5) * g.cell };
    if (!pointInZone(p, store) && !doors.some((o) => pointInBox(p, o, g.cell))) g.blocked[i] = 1;
  }
  return g;
}

function stampSegment(blocked: Uint8Array, cols: number, rows: number, cell: number, a: Pt, b: Pt, halfW: number) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(len / (cell / 2)));
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const y = a.y + ((b.y - a.y) * i) / steps;
    for (let r = Math.floor((y - halfW) / cell); r <= Math.floor((y + halfW) / cell); r++) {
      for (let c = Math.floor((x - halfW) / cell); c <= Math.floor((x + halfW) / cell); c++) {
        if (r >= 0 && c >= 0 && r < rows && c < cols) blocked[r * cols + c] = 1;
      }
    }
  }
}

export const cellOf = (g: NavGrid, p: Pt) => ({
  c: Math.min(g.cols - 1, Math.max(0, Math.floor(p.x / g.cell))),
  r: Math.min(g.rows - 1, Math.max(0, Math.floor(p.y / g.cell))),
});

/** Nearest walkable cell to a point (spiral search). */
export function nearestWalkable(g: NavGrid, p: Pt, maxRing = 12): { c: number; r: number } | null {
  const { c, r } = cellOf(g, p);
  for (let ring = 0; ring <= maxRing; ring++) {
    for (let dr = -ring; dr <= ring; dr++) {
      for (let dc = -ring; dc <= ring; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (rr >= 0 && cc >= 0 && rr < g.rows && cc < g.cols && !g.blocked[rr * g.cols + cc]) return { c: cc, r: rr };
      }
    }
  }
  return null;
}

/** 4-connected flood fill. Returns reachable-flag array. */
export function reachableFrom(g: NavGrid, start: { c: number; r: number }): Uint8Array {
  const seen = new Uint8Array(g.cols * g.rows);
  const stack = [start.r * g.cols + start.c];
  seen[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const r = Math.floor(i / g.cols);
    const c = i % g.cols;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols) continue;
      const j = rr * g.cols + cc;
      if (!g.blocked[j] && !seen[j]) {
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  return seen;
}

export function walkableShare(g: NavGrid): number {
  let free = 0;
  for (const b of g.blocked) if (!b) free++;
  return free / g.blocked.length;
}
