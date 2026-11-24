/** One snapping engine for everything placed on the plan (objects, zones, walkpath nodes, resize handles, points).
 *
 *  Each axis snaps on its own, like design tools: the moving item's left edge, centre or right edge (top, centre,
 *  bottom on y) is pulled onto the nearest of
 *  - a grid line of the visible grid, or
 *  - for the item's CENTRE only: the centre of a grid cell, so an item can sit centred in a square, or
 *  - an edge or centre of another object or zone, or the floor-plan edge or centre (an alignment guide),
 *  when it is within the magnet radius (a few screen pixels). The nearest wins; on a tie, alignment wins over the grid.
 *  An axis that finds nothing keeps the old fine snap (centre on 0.1 m), so items still move in tidy steps.
 *  The result carries guide lines and grid-corner markers for the canvas to draw. */
import { corners, type Pt } from './geometry';
import type { FloorPlan, FloorPlanObject, Zone } from './types';

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
/** A line others can align to: x = v (on the x list) spanning y from..to, or y = v spanning x from..to. */
export interface Target { v: number; from: number; to: number }
export interface SnapCtx {
  /** Visible grid step, metres. */
  stepM: number;
  /** Magnet radius, metres (about 10 screen px). */
  radiusM: number;
  xs: Target[];
  ys: Target[];
  /** Fine step used on an axis that found nothing to snap to (0 = free). */
  fineM?: number;
}
/** grid: an edge on a grid line; cell: the centre in the middle of a grid cell; align: lined up with another item. */
export interface Guide { axis: 'x' | 'y'; v: number; from: number; to: number; kind: 'grid' | 'cell' | 'align'; centre?: boolean }
/** `corners`: grid corners an edge locked onto; `centre`: the item's centre when it is centred on both axes. */
export interface SnapResult { dx: number; dy: number; guides: Guide[]; corners: Pt[]; centre?: Pt }

export const FINE_M = 0.1;
const EPS = 1e-6;

export function boxOf(o: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>): Box {
  const c = corners(o);
  return { minX: Math.min(...c.map((p) => p.x)), maxX: Math.max(...c.map((p) => p.x)), minY: Math.min(...c.map((p) => p.y)), maxY: Math.max(...c.map((p) => p.y)) };
}
export function zoneBox(z: Pick<Zone, 'x' | 'y' | 'width' | 'depth' | 'polygon'>): Box {
  if (z.polygon?.length) return { minX: Math.min(...z.polygon.map((p) => p.x)), maxX: Math.max(...z.polygon.map((p) => p.x)), minY: Math.min(...z.polygon.map((p) => p.y)), maxY: Math.max(...z.polygon.map((p) => p.y)) };
  return { minX: z.x - z.width / 2, maxX: z.x + z.width / 2, minY: z.y - z.depth / 2, maxY: z.y + z.depth / 2 };
}

/** Alignment targets: edges and centres of visible objects, zone edges, and the floor-plan edges; `exclude` = what is moving. */
export function targetsOf(fp: FloorPlan, exclude: Set<string> = new Set()): Pick<SnapCtx, 'xs' | 'ys'> {
  const xs: Target[] = [], ys: Target[] = [];
  const add = (b: Box, centre: boolean) => {
    for (const v of centre ? [b.minX, (b.minX + b.maxX) / 2, b.maxX] : [b.minX, b.maxX]) xs.push({ v, from: b.minY, to: b.maxY });
    for (const v of centre ? [b.minY, (b.minY + b.maxY) / 2, b.maxY] : [b.minY, b.maxY]) ys.push({ v, from: b.minX, to: b.maxX });
  };
  for (const o of fp.objects) {
    if (o.visible === false || exclude.has(o.id)) continue;
    const b = boxOf(o);
    add(b, o.kind !== 'wall');
    // A straight wall also offers its centre line, so zones and items can line up with the middle of a wall too.
    if (o.kind === 'wall' && Math.abs(((o.rotation % 90) + 90) % 90) < 0.5) {
      if (Math.round(((o.rotation % 180) + 180) % 180) === 0) ys.push({ v: o.y, from: b.minX, to: b.maxX });
      else xs.push({ v: o.x, from: b.minY, to: b.maxY });
    }
  }
  // Zones and the floor offer their centres too, so an item can be centred in a zone or in the store.
  for (const z of fp.zones) if (!exclude.has(z.id)) add(zoneBox(z), true);
  add({ minX: 0, minY: 0, maxX: fp.widthM, maxY: fp.depthM }, true);
  return { xs, ys };
}

export function snapCtx(fp: FloorPlan, stepM: number, radiusM: number, exclude?: Set<string>): SnapCtx {
  return { stepM, radiusM, fineM: FINE_M, ...targetsOf(fp, exclude) };
}

interface AxisHit { d: number; v: number; kind: 'grid' | 'cell' | 'align'; t?: Target; centre: boolean }

/** Best shift for one axis: the candidate coordinate (edges, then the centre if `centreIdx` says which) closest to a
 *  grid line, a cell centre (centre only) or a target. Ties: alignment, then grid line, then cell centre. */
function snapAxis(cands: number[], ctx: SnapCtx, targets: Target[], centreIdx = -1): AxisHit | null {
  let best: AxisHit | null = null;
  const rank = { align: 0, grid: 1, cell: 2 } as const;
  const better = (h: AxisHit) => !best || Math.abs(h.d) < Math.abs(best.d) - EPS || (Math.abs(Math.abs(h.d) - Math.abs(best.d)) <= EPS && rank[h.kind] < rank[best.kind]);
  cands.forEach((c, i) => {
    const centre = i === centreIdx;
    if (ctx.stepM > 0) {
      const g = Math.round(c / ctx.stepM) * ctx.stepM;
      const h: AxisHit = { d: g - c, v: g, kind: 'grid', centre };
      if (Math.abs(h.d) <= ctx.radiusM && better(h)) best = h;
      if (centre) {
        const m = (Math.floor(c / ctx.stepM) + 0.5) * ctx.stepM;
        const hc: AxisHit = { d: m - c, v: m, kind: 'cell', centre };
        if (Math.abs(hc.d) <= ctx.radiusM && better(hc)) best = hc;
      }
    }
    for (const t of targets) {
      const h: AxisHit = { d: t.v - c, v: t.v, kind: 'align', t, centre };
      if (Math.abs(h.d) <= ctx.radiusM && better(h)) best = h;
    }
  });
  return best;
}

const fine = (c: number, step?: number) => (step ? Math.round(c / step) * step - c : 0);
const onGrid = (v: number, step: number) => step > 0 && Math.abs(v / step - Math.round(v / step)) < 1e-6;

/** Snap a moving box (an object's or zone's bounds after the raw move). */
export function snapBox(b: Box, ctx: SnapCtx): SnapResult {
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const hx = snapAxis([b.minX, cx, b.maxX], ctx, ctx.xs, 1);
  const hy = snapAxis([b.minY, cy, b.maxY], ctx, ctx.ys, 1);
  const dx = hx ? hx.d : fine(cx, ctx.fineM);
  const dy = hy ? hy.d : fine(cy, ctx.fineM);
  const m = { minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy };
  const guides: Guide[] = [];
  if (hx) guides.push({ axis: 'x', v: hx.v, kind: hx.kind, centre: hx.centre, from: Math.min(m.minY, hx.t?.from ?? m.minY), to: Math.max(m.maxY, hx.t?.to ?? m.maxY) });
  if (hy) guides.push({ axis: 'y', v: hy.v, kind: hy.kind, centre: hy.centre, from: Math.min(m.minX, hy.t?.from ?? m.minX), to: Math.max(m.maxX, hy.t?.to ?? m.maxX) });
  const pts = [{ x: m.minX, y: m.minY }, { x: m.maxX, y: m.minY }, { x: m.maxX, y: m.maxY }, { x: m.minX, y: m.maxY }];
  return {
    dx, dy, guides,
    corners: hx?.kind === 'grid' && hy?.kind === 'grid' ? pts.filter((p) => onGrid(p.x, ctx.stepM) && onGrid(p.y, ctx.stepM)) : [],
    ...(hx?.centre && hy?.centre && { centre: { x: cx + dx, y: cy + dy } }),
  };
}

/** Snap a single point (zone corners, walkpath nodes, resize handles, measure points). `fineM` overrides the fallback. */
export function snapPoint(p: Pt, ctx: SnapCtx, fineM = ctx.fineM): { pt: Pt; guides: Guide[]; corner: boolean } {
  const hx = snapAxis([p.x], ctx, ctx.xs);
  const hy = snapAxis([p.y], ctx, ctx.ys);
  const pt = { x: +(p.x + (hx ? hx.d : fine(p.x, fineM))).toFixed(4), y: +(p.y + (hy ? hy.d : fine(p.y, fineM))).toFixed(4) };
  const guides: Guide[] = [];
  if (hx) guides.push({ axis: 'x', v: hx.v, kind: hx.kind, from: Math.min(pt.y, hx.t?.from ?? pt.y), to: Math.max(pt.y, hx.t?.to ?? pt.y) });
  if (hy) guides.push({ axis: 'y', v: hy.v, kind: hy.kind, from: Math.min(pt.x, hy.t?.from ?? pt.x), to: Math.max(pt.x, hy.t?.to ?? pt.x) });
  return { pt, guides, corner: !!hx && !!hy && onGrid(pt.x, ctx.stepM) && onGrid(pt.y, ctx.stepM) };
}

/** Snapping used where no view is at hand (3D placement and drags): a 0.5 m grid with a 0.15 m magnet. */
export const defaultCtx = (fp: FloorPlan, exclude?: Set<string>) => snapCtx(fp, 0.5, 0.15, exclude);
