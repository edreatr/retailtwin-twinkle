import { corners, dist, rad, snapGridCorner, snapPt, type Pt } from '../domain/geometry';
import type { FloorPlan } from '../domain/types';

/** Wall-draw rules shared by 2D and 3D (PLAN-8 A1). Neither view keeps its own copy. */
export const MIN_WALL_M = 0.3;
/** A click this close to the chain's first point closes the room (round 7 G7). */
export const CLOSE_M = 0.3;

export type WallSnapKind = 'end' | 'line' | 'pillar' | 'corner' | 'grid' | 'none';
export interface WallSnap {
  pt: Pt;
  kind: WallSnapKind;
  refId?: string;
}
export interface WallSnapOpts {
  /** The Snap toggle: off means the raw point (no grid either). */
  snap: boolean;
  /** Snap radius in metres; each view converts its ~10 screen px. */
  radiusM: number;
  /** Shift forces a horizontal wall. */
  shift?: boolean;
  /** The visible grid: a point near one of its corners jumps to it (after wall ends, lines and pillars). */
  grid?: { stepM: number; radiusM: number };
}

/** Straight-line assist: near-horizontal or near-vertical (within 6%) becomes exact; Shift forces horizontal. */
export function assistStraight(prev: Pt, raw: Pt, shift = false): Pt {
  const dx = raw.x - prev.x;
  const dy = raw.y - prev.y;
  if (shift || Math.abs(dy) < Math.abs(dx) * 0.06) return { x: raw.x, y: prev.y };
  if (Math.abs(dx) < Math.abs(dy) * 0.06) return { x: prev.x, y: raw.y };
  return raw;
}

export const isClosingClick = (first: Pt | null, pt: Pt, radiusM = CLOSE_M) => !!first && dist(pt, first) < radiusM;

const visibleOf = (fp: FloorPlan, kind: string) => fp.objects.filter((o) => o.kind === kind && o.visible !== false);
const wallEnds = (w: { x: number; y: number; width: number; rotation: number }): [Pt, Pt] => {
  const dx = (w.width / 2) * Math.cos(rad(w.rotation));
  const dy = (w.width / 2) * Math.sin(rad(w.rotation));
  return [{ x: w.x - dx, y: w.y - dy }, { x: w.x + dx, y: w.y + dy }];
};
/** Nearest point to p on segment ab. */
function onSegment(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * Snap a wall end point. Priority: an existing wall's end, then the nearest point on a wall's
 * centreline, then a pillar outline, else the grid (PLAN-8 decision 4). Nearest wins within a kind.
 */
export function snapWallPoint(raw: Pt, fp: FloorPlan, opts: WallSnapOpts): WallSnap {
  if (!opts.snap) return { pt: raw, kind: 'none' };
  const walls = visibleOf(fp, 'wall');
  const pillars = visibleOf(fp, 'pillar');
  const tiers: [WallSnapKind, [Pt, string][]][] = [
    ['end', walls.flatMap((w) => wallEnds(w).map((e): [Pt, string] => [e, w.id]))],
    ['line', walls.map((w): [Pt, string] => [onSegment(raw, ...wallEnds(w)), w.id])],
    ['pillar', pillars.flatMap((p) => { const c = corners(p); return c.map((q, i): [Pt, string] => [onSegment(raw, q, c[(i + 1) % c.length]), p.id]); })],
  ];
  for (const [kind, cands] of tiers) {
    let best: [Pt, string] | undefined;
    for (const c of cands) if (dist(c[0], raw) <= opts.radiusM && (!best || dist(c[0], raw) < dist(best[0], raw))) best = c;
    if (best) return { pt: best[0], kind, refId: best[1] };
  }
  const c = opts.grid && snapGridCorner(raw, opts.grid.stepM, opts.grid.radiusM);
  if (c) return { pt: c, kind: 'corner' };
  return { pt: snapPt(raw, true), kind: 'grid' };
}

/** Clean corners (G8): a new wall's start or end that lands on another wall's end grows by half the thickness so the outer corner has no notch. */
export function extendAtJoints(a: Pt, b: Pt, thickness: number, fp: FloorPlan): { a: Pt; b: Pt } {
  const len = dist(a, b);
  if (!len) return { a, b };
  const ends = visibleOf(fp, 'wall').flatMap(wallEnds);
  const hit = (p: Pt) => ends.some((e) => dist(e, p) < 1e-3);
  const h = thickness / 2;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  return {
    a: hit(a) ? { x: a.x - ux * h, y: a.y - uy * h } : a,
    b: hit(b) ? { x: b.x + ux * h, y: b.y + uy * h } : b,
  };
}

/** The end of a wall that starts at `prev`: assist first, then snap, so a snap to a wall end is never pulled off it. */
export function wallEnd(prev: Pt, raw: Pt, fp: FloorPlan, opts: WallSnapOpts): WallSnap {
  return snapWallPoint(assistStraight(prev, raw, opts.shift), fp, opts);
}

/** Where a Wall-tool click lands, given the open chain. The closing click gets no assist. */
export function wallClickPoint(chain: { first: Pt | null; last: Pt | null }, raw: Pt, fp: FloorPlan, opts: WallSnapOpts): WallSnap {
  const s = snapWallPoint(raw, fp, opts);
  if (!chain.last || isClosingClick(chain.first, s.pt)) return s;
  return wallEnd(chain.last, raw, fp, opts);
}
