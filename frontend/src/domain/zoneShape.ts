/**
 * Zone shapes the Draw zone tool can make. A rectangle is stored as centre and size (it keeps its resize handles); an
 * ellipse and a free shape are stored as a polygon (with their bounding box as centre and size), which everything that
 * reads zones already understands: pointInZone, zoneArea, the 3D floor tint and moving.
 */
import type { Pt } from './geometry';

export type ZoneShape = 'rect' | 'ellipse' | 'polygon';

export const ZONE_SHAPES: { id: ZoneShape; label: string; hint: string }[] = [
  { id: 'rect', label: 'Rectangle', hint: 'Drag over a sales area to draw a rectangular zone.' },
  { id: 'ellipse', label: 'Ellipse', hint: 'Drag to draw an oval or round zone, e.g. around a display island.' },
  { id: 'polygon', label: 'Free shape', hint: 'Click each corner; click the first point, double-click or press Enter to finish. Backspace removes the last point.' },
];

/** The smallest zone worth making, in m² (a stray click makes nothing). */
export const MIN_ZONE_AREA = 0.25;
/** Points on an ellipse zone's outline. */
export const ELLIPSE_POINTS = 32;

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Shoelace area of a closed outline, m². */
export function polygonArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y);
  return Math.abs(a / 2);
}

/** The ellipse that fits the box between two corners, as an outline of `n` points. */
export function ellipsePoints(a: Pt, b: Pt, n = ELLIPSE_POINTS): Pt[] {
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  const rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return { x: r2(cx + rx * Math.cos(t)), y: r2(cy + ry * Math.sin(t)) };
  });
}

/** Drop repeated points (a double-click adds the same corner twice) and a closing point equal to the first. */
export function cleanOutline(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) out.push(p);
  }
  if (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-6) out.pop();
  return out;
}

/** A polygon zone's centre, size and outline, or null when the outline is too small to be a zone. */
export function polygonZoneGeometry(pts: Pt[]): { x: number; y: number; width: number; depth: number; polygon: Pt[] } | null {
  const poly = cleanOutline(pts).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
  if (poly.length < 3 || polygonArea(poly) < MIN_ZONE_AREA) return null;
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return { x: r2((minX + maxX) / 2), y: r2((minY + maxY) / 2), width: r2(maxX - minX), depth: r2(maxY - minY), polygon: poly };
}

/** Would a click at p close the outline (on its first point, with at least three corners)? `tolM` is the reach in metres. */
export const closesOutline = (draft: Pt[], p: Pt, tolM: number) => draft.length >= 3 && Math.hypot(p.x - draft[0].x, p.y - draft[0].y) <= tolM;
