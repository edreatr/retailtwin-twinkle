import type { FloorPlan, FloorPlanObject, ObjectKind, Zone } from './types';

export interface Pt {
  x: number;
  y: number;
}

export const SOLID_KINDS: ObjectKind[] = ['wall', 'pillar', 'shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout', 'window'];
export const FURNITURE_KINDS: ObjectKind[] = ['shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout', 'pillar'];
const MERCH_KINDS: ObjectKind[] = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
export const OPENING_KINDS: ObjectKind[] = ['door', 'entrance', 'exit'];

export const rad = (deg: number) => (deg * Math.PI) / 180;
export const round = (v: number, step: number) => Math.round(v / step) * step;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Four corners of an oriented box (clockwise on screen). */
export function corners(o: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>): Pt[] {
  const c = Math.cos(rad(o.rotation));
  const s = Math.sin(rad(o.rotation));
  const hw = o.width / 2;
  const hd = o.depth / 2;
  return [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(([lx, ly]) => ({ x: o.x + lx * c - ly * s, y: o.y + lx * s + ly * c }));
}

/** Axis-aligned bounds of an oriented box. */
export function bounds(o: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>) {
  const cs = corners(o);
  const xs = cs.map((p) => p.x);
  const ys = cs.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** Is point p inside oriented box o (optionally inflated by `margin` metres on each side)? */
export function pointInBox(p: Pt, o: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>, margin = 0): boolean {
  const c = Math.cos(rad(-o.rotation));
  const s = Math.sin(rad(-o.rotation));
  const dx = p.x - o.x;
  const dy = p.y - o.y;
  const lx = dx * c - dy * s;
  const ly = dx * s + dy * c;
  return Math.abs(lx) <= o.width / 2 + margin && Math.abs(ly) <= o.depth / 2 + margin;
}

/** Separating-axis test between two oriented boxes. `eps` shrinks overlap tolerance (touching is OK). */
export function boxesOverlap(
  a: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>,
  b: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>,
  eps = 0.01,
): boolean {
  const aw = a.width / 2, ad = a.depth / 2, bw = b.width / 2, bd = b.depth / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  // Quick reject: apart circumscribed circles mean apart boxes (checks run over every pair, nearly all far apart).
  if (eps >= 0 && Math.hypot(dx, dy) >= Math.hypot(aw, ad) + Math.hypot(bw, bd)) return false;
  // Separating axes (each box's edge directions, unit length): on axis n a box spans centre·n ± (hw|u·n| + hd|v·n|).
  const ac = Math.cos(rad(a.rotation)), as = Math.sin(rad(a.rotation));
  const bc = Math.cos(rad(b.rotation)), bs = Math.sin(rad(b.rotation));
  const apart = (nx: number, ny: number) => {
    const ra = aw * Math.abs(ac * nx + as * ny) + ad * Math.abs(-as * nx + ac * ny);
    const rb = bw * Math.abs(bc * nx + bs * ny) + bd * Math.abs(-bs * nx + bc * ny);
    return Math.abs(dx * nx + dy * ny) >= ra + rb - eps;
  };
  return !(apart(ac, as) || apart(-as, ac) || apart(bc, bs) || apart(-bs, bc));
}

/**
 * IDs of objects in an invalid state: merchandising fixtures / pillars that overlap another solid
 * element, or that sit outside the plan bounds.
 */
/** Overlap two imported-model pieces may have and still count as touching (metres). */
export const IMPORTED_TOUCH_M = 0.05;

export function findInvalidObjectIds(objects: FloorPlanObject[], widthM: number, depthM: number): Set<string> {
  const bad = new Set<string>();
  const solids = objects.filter((o) => o.visible && SOLID_KINDS.includes(o.kind) && o.kind !== 'window');
  for (const o of objects) {
    if (!o.visible || !FURNITURE_KINDS.includes(o.kind)) continue;
    const b = bounds(o);
    if (b.minX < -0.05 || b.minY < -0.05 || b.maxX > widthM + 0.05 || b.maxY > depthM + 0.05) bad.add(o.id);
    for (const s of solids) {
      // Pieces imported together from a 3D model may be modelled a few cm into each other: treat that as touching.
      const eps = o.provenance === 'imported' && s.provenance === 'imported' && (o.mesh || s.mesh) ? IMPORTED_TOUCH_M : 0.01;
      if (s.id !== o.id && boxesOverlap(o, s, eps)) {
        bad.add(o.id);
        break;
      }
    }
  }
  return bad;
}

/** Nearest wall to a point; used to align doors/entrances. Returns snapped centre + wall rotation. */
export function snapToWall(p: Pt, walls: FloorPlanObject[], maxDist = 0.8): { x: number; y: number; rotation: number } | null {
  let best: { x: number; y: number; rotation: number; d: number } | null = null;
  for (const w of walls) {
    if (w.kind !== 'wall') continue;
    const c = Math.cos(rad(w.rotation));
    const s = Math.sin(rad(w.rotation));
    const dx = p.x - w.x;
    const dy = p.y - w.y;
    const along = clamp(dx * c + dy * s, -w.width / 2, w.width / 2);
    const px = w.x + along * c;
    const py = w.y + along * s;
    const d = Math.hypot(p.x - px, p.y - py);
    if (d <= maxDist && (!best || d < best.d)) best = { x: px, y: py, rotation: w.rotation, d };
  }
  return best ? { x: best.x, y: best.y, rotation: best.rotation } : null;
}

export function polylineLength(nodes: Pt[]): number {
  let t = 0;
  for (let i = 1; i < nodes.length; i++) t += dist(nodes[i - 1], nodes[i]);
  return t;
}

export function formatM(v: number, digits = 2): string {
  return `${v.toFixed(digits)} m`;
}

/** Is p inside the zone? Uses the polygon when present (ray casting), otherwise the bounding box. */
export function pointInZone(p: Pt, z: Zone): boolean {
  const poly = z.polygon;
  if (!poly || poly.length < 3) return Math.abs(p.x - z.x) <= z.width / 2 && Math.abs(p.y - z.y) <= z.depth / 2;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Move a zone (and its polygon, if any) by dx, dy metres. */
export function translateZone(z: Zone, dx: number, dy: number): Zone {
  return { ...z, x: z.x + dx, y: z.y + dy, ...(z.polygon && { polygon: z.polygon.map((q) => ({ x: q.x + dx, y: q.y + dy })) }) };
}

/** Zone area in m²: shoelace formula for polygons, width × depth otherwise. */
export function zoneArea(z: Zone): number {
  const poly = z.polygon;
  if (!poly || poly.length < 3) return z.width * z.depth;
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  return Math.abs(a) / 2;
}

/** The grid corner (intersection of `step` lines) nearest p, if it is within `radiusM`; else null. */
export function snapGridCorner(p: Pt, step: number, radiusM: number): Pt | null {
  if (!(step > 0)) return null;
  const c = { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step };
  return Math.hypot(c.x - p.x, c.y - p.y) <= radiusM ? { x: +c.x.toFixed(4), y: +c.y.toFixed(4) } : null;
}

/** Round a point to 0.1 m when snapping is on (2D and 3D share this). */
export function snapPt(p: Pt, on: boolean): Pt {
  return on ? { x: round(p.x, 0.1), y: round(p.y, 0.1) } : p;
}

/** The zone containing p; the last-drawn one wins where zones overlap (it is drawn on top). */
export function zoneAt(p: Pt, zones: Zone[]): Zone | undefined {
  for (let i = zones.length - 1; i >= 0; i--) if (pointInZone(p, zones[i])) return zones[i];
  return undefined;
}

/** How far p lies outside the zone's edge, in metres (0 inside). */
export function distanceToZone(p: Pt, z: Zone): number {
  if (pointInZone(p, z)) return 0;
  const poly =
    z.polygon && z.polygon.length >= 3
      ? z.polygon
      : [
          { x: z.x - z.width / 2, y: z.y - z.depth / 2 },
          { x: z.x + z.width / 2, y: z.y - z.depth / 2 },
          { x: z.x + z.width / 2, y: z.y + z.depth / 2 },
          { x: z.x - z.width / 2, y: z.y + z.depth / 2 },
        ];
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y))));
  }
  return best;
}

/** A fixture whose centre is this close outside a zone still belongs to it (shelves against a zone's edge or a core wall). */
export const FIXTURE_ZONE_REACH = 0.5;

/**
 * The zone a merchandising fixture stands in (by its centre), or else the nearest zone within FIXTURE_ZONE_REACH.
 * Its category and colour come from this zone.
 */
export function fixtureZone(o: Pick<FloorPlanObject, 'kind' | 'x' | 'y'>, zones: Zone[]): Zone | undefined {
  if (!MERCH_KINDS.includes(o.kind)) return undefined;
  const inside = zoneAt(o, zones);
  if (inside) return inside;
  let best: Zone | undefined;
  let bestD = FIXTURE_ZONE_REACH;
  for (const z of zones) {
    const d = distanceToZone(o, z);
    if (d <= bestD) [best, bestD] = [z, d];
  }
  return best;
}

/** Sales zones (categorised, not staff-only) with no fixture in them: the simulation browses their open floor. */
export function bareZones(fp: Pick<FloorPlan, 'objects' | 'zones'>): Zone[] {
  const held = new Set(fp.objects.filter((o) => o.visible !== false).map((o) => fixtureZone(o, fp.zones)?.id));
  return fp.zones.filter((z) => z.categoryId && !z.staffOnly && !held.has(z.id));
}

/**
 * Merchandising fixtures (shelves, gondolas, tables, counters, displays) that stand outside every zone. Shoppers only
 * choose fixtures inside a zone, so these are walked past; the Design page shows them faded and offers to select them.
 */
export function fixturesOutsideZones(objects: FloorPlanObject[], zones: Zone[]): FloorPlanObject[] {
  return objects.filter((o) => o.visible !== false && MERCH_KINDS.includes(o.kind) && !fixtureZone(o, zones));
}
