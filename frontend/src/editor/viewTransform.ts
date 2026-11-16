/** Shared 2D view transform (PLAN-2D §2). Canvas2D, the scale bar and tests all read the view from useEditor().view2d. */
export const PPM = 50; // world px per metre at zoom 1

/** Konva stage scale and offset, in CSS px. */
export interface View2D {
  scale: number;
  x: number;
  y: number;
}

type P = { x: number; y: number };

/** CSS px per metre on screen. */
export const pxPerMetre = (v: View2D) => PPM * v.scale;
export const worldToScreen = (v: View2D, p: P): P => ({ x: v.x + p.x * PPM * v.scale, y: v.y + p.y * PPM * v.scale });
export const screenToWorld = (v: View2D, p: P): P => ({ x: (p.x - v.x) / (PPM * v.scale), y: (p.y - v.y) / (PPM * v.scale) });

const GRID_STEPS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/** Adaptive grid (PLAN-2D-r2 §3.2): smallest step at least `minPx` apart on screen; a major line every 4 (0.25/2.5) or 5 minor lines. */
export function gridStep(v: View2D, minPx = 20): { minor: number; major: number } {
  const ppm = pxPerMetre(v);
  const minor = GRID_STEPS.find((s) => s * ppm >= minPx) ?? GRID_STEPS[GRID_STEPS.length - 1];
  return { minor, major: minor * (minor === 0.25 || minor === 2.5 ? 4 : 5) };
}
