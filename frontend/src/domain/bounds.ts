/**
 * Keeping things on the floor plan, and off walls.
 *
 * - Inside: nothing ends up outside the plan's grid (0..widthM × 0..depthM). Walls and openings count by their centre
 *   line (a perimeter wall's thickness may sit half outside); everything else by its whole footprint. A moved group
 *   shifts as one, so it keeps its shape; a zone drawn or resized past the edge is clipped.
 * - Off walls: a shelf, gondola, table or fixture dropped onto a straight wall moves out to sit flush
 *   against the wall's nearer face, staying on the plan.
 */
import { rad } from './geometry';
import { boxOf, zoneBox, type Box, type Guide } from './snap';
import type { FloorPlan, FloorPlanObject, Zone } from './types';

export const ARCHITECTURE: FloorPlanObject['kind'][] = ['wall', 'door', 'entrance', 'exit', 'window'];
/** Freestanding merchandise furniture: pushed off walls (pillars are structural and may sit in a wall). */
export const OFF_WALL_KINDS: FloorPlanObject['kind'][] = ['shelf', 'gondola', 'table', 'fixture', 'checkout'];
const EPS = 1e-6;

/** What must stay on the plan: a wall's or opening's centre line, anything else's footprint. */
export function footprint(o: Pick<FloorPlanObject, 'kind' | 'x' | 'y' | 'width' | 'depth' | 'rotation'>): Box {
  if (!ARCHITECTURE.includes(o.kind)) return boxOf(o);
  // A wall's length includes half its thickness past each corner, which may hang over the plan edge.
  const half = Math.max(0, o.width / 2 - (o.kind === 'wall' ? o.depth / 2 : 0));
  const hx = Math.abs(Math.cos(rad(o.rotation))) * half;
  const hy = Math.abs(Math.sin(rad(o.rotation))) * half;
  return { minX: o.x - hx, maxX: o.x + hx, minY: o.y - hy, maxY: o.y + hy };
}

export const unionBox = (bs: Box[]): Box | null =>
  bs.length ? { minX: Math.min(...bs.map((b) => b.minX)), maxX: Math.max(...bs.map((b) => b.maxX)), minY: Math.min(...bs.map((b) => b.minY)), maxY: Math.max(...bs.map((b) => b.maxY)) } : null;

/** The smallest shift that puts `b` inside the plan (its top-left edge wins if it is bigger than the plan). */
export function insideShift(b: Box, fp: Pick<FloorPlan, 'widthM' | 'depthM'>): { dx: number; dy: number } {
  const axis = (lo: number, hi: number, max: number) => (lo < -EPS ? -lo : hi > max + EPS ? Math.max(max - hi, -lo) : 0);
  return { dx: axis(b.minX, b.maxX, fp.widthM), dy: axis(b.minY, b.maxY, fp.depthM) };
}

/** A box cut down to the plan. */
export const clipBox = (b: Box, fp: Pick<FloorPlan, 'widthM' | 'depthM'>): Box => ({
  minX: Math.max(0, Math.min(fp.widthM, b.minX)), maxX: Math.max(0, Math.min(fp.widthM, b.maxX)),
  minY: Math.max(0, Math.min(fp.depthM, b.minY)), maxY: Math.max(0, Math.min(fp.depthM, b.maxY)),
});

export const clampPoint = (p: { x: number; y: number }, fp: Pick<FloorPlan, 'widthM' | 'depthM'>) => ({ x: Math.max(0, Math.min(fp.widthM, p.x)), y: Math.max(0, Math.min(fp.depthM, p.y)) });

/**
 * Move a freestanding item's box off any straight (0° / 90°) wall it overlaps, to the nearer face that keeps it on the
 * plan. Returns the shift and a guide at each face it now rests against.
 */
export function wallClearShift(b: Box, fp: FloorPlan, exclude: Set<string> = new Set()): { dx: number; dy: number; guides: Guide[] } {
  const walls = fp.objects.filter((w) => w.kind === 'wall' && w.visible !== false && !exclude.has(w.id) && Math.abs(((w.rotation % 90) + 90) % 90) < 0.5);
  let dx = 0, dy = 0;
  const guides: Guide[] = [];
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const w of walls) {
      const wb = boxOf(w);
      const m = { minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy };
      if (!(m.maxX > wb.minX + EPS && m.minX < wb.maxX - EPS && m.maxY > wb.minY + EPS && m.minY < wb.maxY - EPS)) continue;
      const alongX = Math.round(((w.rotation % 180) + 180) % 180) === 0; // the wall runs along x: push in y
      const [lo, hi, max] = alongX ? [m.minY, m.maxY, fp.depthM] : [m.minX, m.maxX, fp.widthM];
      const [wlo, whi] = alongX ? [wb.minY, wb.maxY] : [wb.minX, wb.maxX];
      const opts = [{ d: wlo - hi, face: wlo }, { d: whi - lo, face: whi }]
        .map((o) => ({ ...o, fits: lo + o.d >= -EPS && hi + o.d <= max + EPS }))
        .sort((a, c) => Number(c.fits) - Number(a.fits) || Math.abs(a.d) - Math.abs(c.d));
      const pick = opts[0];
      if (alongX) dy += pick.d;
      else dx += pick.d;
      const after = { minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy };
      guides.push(alongX
        ? { axis: 'y', v: pick.face, kind: 'align', from: Math.min(after.minX, wb.minX), to: Math.max(after.maxX, wb.maxX) }
        : { axis: 'x', v: pick.face, kind: 'align', from: Math.min(after.minY, wb.minY), to: Math.max(after.maxY, wb.maxY) });
      moved = true;
    }
    if (!moved) break;
  }
  return { dx, dy, guides };
}

/**
 * After a layout edit: what changed (new or different objects and zones) is brought onto the plan. Zones that are new
 * or resized are clipped to it; everything else that changed moves back by one shared shift, so a moved group keeps
 * its shape. Untouched items are left alone (e.g. an imported plan's walls on the boundary).
 */
export function keepOnPlan<L extends Pick<FloorPlan, 'objects' | 'zones' | 'widthM' | 'depthM'>>(before: Pick<FloorPlan, 'objects' | 'zones'>, after: L): L {
  const oldObj = new Map(before.objects.map((o) => [o.id, o]));
  const oldZone = new Map(before.zones.map((z) => [z.id, z]));
  const changedObj = after.objects.filter((o) => oldObj.get(o.id) !== o);
  const changedZone = after.zones.filter((z) => oldZone.get(z.id) !== z);
  if (!changedObj.length && !changedZone.length) return after;

  const resized = (z: Zone) => {
    const o = oldZone.get(z.id);
    return !o || o.width !== z.width || o.depth !== z.depth || o.polygon !== z.polygon;
  };
  const clipZones = new Set(changedZone.filter((z) => resized(z) && !z.polygon).map((z) => z.id));
  const moving = [...changedObj.map(footprint), ...changedZone.filter((z) => !clipZones.has(z.id)).map(zoneBox)];
  const u = unionBox(moving);
  const { dx, dy } = u ? insideShift(u, after) : { dx: 0, dy: 0 };
  const moveObj = new Set(changedObj.map((o) => o.id));
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    ...after,
    objects: dx || dy ? after.objects.map((o) => (moveObj.has(o.id) ? { ...o, x: r(o.x + dx), y: r(o.y + dy) } : o)) : after.objects,
    zones: after.zones.map((z) => {
      if (clipZones.has(z.id)) {
        const c = clipBox(zoneBox(z), after);
        const w = c.maxX - c.minX, d = c.maxY - c.minY;
        return w === z.width && d === z.depth ? z : { ...z, x: r((c.minX + c.maxX) / 2), y: r((c.minY + c.maxY) / 2), width: r(Math.max(0.3, w)), depth: r(Math.max(0.3, d)) };
      }
      if (!(dx || dy) || oldZone.get(z.id) === z) return z;
      return z.polygon ? { ...z, x: r(z.x + dx), y: r(z.y + dy), polygon: z.polygon.map((p) => ({ x: r(p.x + dx), y: r(p.y + dy) })) } : { ...z, x: r(z.x + dx), y: r(z.y + dy) };
    }),
  };
}
