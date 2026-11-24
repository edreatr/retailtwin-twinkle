/**
 * Lasso zones: a freehand outline drawn with the pointer becomes a clean polygon. The path is kept on the plan,
 * thinned (Ramer–Douglas–Peucker, so the outline keeps its shape with few corners) and checked for size.
 */
import type { Pt } from './geometry';

/** Smallest lasso zone kept, m² (a stray click-drag is ignored). */
export const MIN_LASSO_AREA = 0.5;
/** How far the thinned outline may stray from the drawn one, metres. */
export const LASSO_TOLERANCE = 0.12;

const segDist = (p: Pt, a: Pt, b: Pt) => {
  const vx = b.x - a.x, vy = b.y - a.y;
  const l2 = vx * vx + vy * vy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
};

/** Ramer–Douglas–Peucker on an open path. */
export function simplifyPath(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  let worst = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > worst) { worst = d; at = i; }
  }
  if (worst <= tol) return [pts[0], pts[pts.length - 1]];
  return [...simplifyPath(pts.slice(0, at + 1), tol).slice(0, -1), ...simplifyPath(pts.slice(at), tol)];
}

export const polygonArea = (poly: Pt[]) => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

/** The polygon a drawn lasso path makes on a plan, or null if it is too small to be a zone. */
export function lassoPolygon(path: Pt[], plan: { widthM: number; depthM: number }, tol = LASSO_TOLERANCE): Pt[] | null {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const on = path.map((p) => ({ x: r(Math.max(0, Math.min(plan.widthM, p.x))), y: r(Math.max(0, Math.min(plan.depthM, p.y))) }));
  if (on.length < 3) return null;
  // Thin the closed loop: split at the point farthest from the start so both halves keep their shape.
  let far = 0;
  on.forEach((p, i) => { if (Math.hypot(p.x - on[0].x, p.y - on[0].y) > Math.hypot(on[far].x - on[0].x, on[far].y - on[0].y)) far = i; });
  const a = simplifyPath(on.slice(0, far + 1), tol);
  const b = simplifyPath([...on.slice(far), on[0]], tol);
  const poly = [...a.slice(0, -1), ...b.slice(0, -1)].filter((p, i, all) => i === 0 || Math.hypot(p.x - all[i - 1].x, p.y - all[i - 1].y) > 1e-3);
  return poly.length >= 3 && polygonArea(poly) >= MIN_LASSO_AREA ? poly : null;
}
