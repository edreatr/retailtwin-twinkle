import type { FloorPlan, FloorPlanObject } from './types';

/**
 * The architectural plan look, shared by the Design canvas (Konva) and the read-only drawing (ArchPlan, SVG):
 * graphite line work, poché walls, white openings, fixtures in a light tint of their zone's colour.
 */
export const PLAN_INK = '#1b1c1e';
export const PLAN_LINE = '#3c3e42';
export const PLAN_THIN = '#8f9297';
export const PLAN_PAPER = '#ffffff';
export const PLAN_TONE = '#f2f2ef';
/** How far a zone colour is mixed toward white for the fixtures standing in it. */
export const FIXTURE_TINT = 0.6;

/** Which side of an opening (its local ±y) faces the middle of the plan, so doors swing into the store. */
export function inwardSide(o: Pick<FloorPlanObject, 'x' | 'y' | 'rotation'>, fp: Pick<FloorPlan, 'widthM' | 'depthM'>): 1 | -1 {
  const t = (o.rotation * Math.PI) / 180;
  return (fp.widthM / 2 - o.x) * -Math.sin(t) + (fp.depthM / 2 - o.y) * Math.cos(t) >= 0 ? 1 : -1;
}

/** Structural grid through the pillars along one axis: pillars within 1 m of each other share a line (25 cm grid). */
export function pillarGridLines(values: number[]): number[] {
  const groups: number[][] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    const last = groups[groups.length - 1];
    if (last && v - last[last.length - 1] < 1) last.push(v); else groups.push([v]);
  }
  return groups.map((g) => Math.round((g.reduce((a, b) => a + b, 0) / g.length) * 4) / 4);
}

/** Plan metres → ruler pixels: `a` px per metre, plan origin at `ox` along the top ruler and `oy` down the left one. */
export type RulerMap = { a: number; ox: number; oy: number; w: number; h: number };

/** Tick marks for one ruler: a labelled major step at least ~46 px apart, minor ticks between when they fit. */
export function rulerTicks(map: RulerMap, along: 'x' | 'y') {
  const length = along === 'x' ? map.w : map.h;
  const origin = along === 'x' ? map.ox : map.oy;
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100].find((s) => s * map.a >= 46) ?? 100;
  const minor = (step / 5) * map.a >= 7 ? step / 5 : (step / 2) * map.a >= 7 ? step / 2 : step;
  const ticks: { key: number; p: number; label: string | null }[] = [];
  for (let i = Math.ceil(-origin / map.a / minor); i * minor <= (length - origin) / map.a; i++) {
    const v = i * minor;
    const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
    ticks.push({ key: i, p: origin + v * map.a, label: major ? (step < 1 ? v.toFixed(1) : String(Math.round(v))) : null });
  }
  return ticks;
}

/** Floor area of a zone in m²: its outline when drawn as a shape, else its rectangle. */
export function zoneArea(z: FloorPlan['zones'][number]): number {
  return z.polygon
    ? Math.abs(z.polygon.reduce((sum, p, i, all) => { const q = all[(i + 1) % all.length]; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2
    : z.width * z.depth;
}
