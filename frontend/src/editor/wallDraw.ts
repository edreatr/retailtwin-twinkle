import { dist, snapPt, type Pt } from '../domain/geometry';
import type { FloorPlan } from '../domain/types';

/** Wall-draw rules shared by 2D and 3D (PLAN-8 A1). Neither view keeps its own copy. */
export const MIN_WALL_M = 0.3;
/** A click this close to the chain's first point closes the room (round 7 G7). */
export const CLOSE_M = 0.3;

export type WallSnapKind = 'end' | 'line' | 'pillar' | 'grid' | 'none';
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

/**
 * Snap a wall end point. Priority: an existing wall's end, then the nearest point on a wall's
 * centreline, then a pillar face, else the grid (PLAN-8 decision 4). T1 body: grid only.
 */
export function snapWallPoint(raw: Pt, _fp: FloorPlan, opts: WallSnapOpts): WallSnap {
  if (!opts.snap) return { pt: raw, kind: 'none' };
  return { pt: snapPt(raw, true), kind: 'grid' };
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
