import { describe, expect, it } from 'vitest';
import { assistStraight, isClosingClick, MIN_WALL_M, snapWallPoint, wallClickPoint, wallEnd } from '../editor/wallDraw';
import { GONDOLA_TINT, tintToward } from '../domain/gondola';
import type { FloorPlan } from '../domain/types';

const fp = { objects: [] } as unknown as FloorPlan;
const opts = { snap: true, radiusM: 0.3 };

describe('wallDraw (PLAN-8 A1)', () => {
  it('assist straightens near-horizontal and near-vertical, Shift forces horizontal', () => {
    expect(assistStraight({ x: 0, y: 0 }, { x: 4, y: 0.1 })).toEqual({ x: 4, y: 0 });
    expect(assistStraight({ x: 0, y: 0 }, { x: 0.1, y: 3 })).toEqual({ x: 0, y: 3 });
    expect(assistStraight({ x: 0, y: 0 }, { x: 2, y: 2 })).toEqual({ x: 2, y: 2 });
    expect(assistStraight({ x: 0, y: 0 }, { x: 2, y: 2 }, true)).toEqual({ x: 2, y: 0 });
  });
  it('snap off returns the raw point; on, the grid', () => {
    expect(snapWallPoint({ x: 1.234, y: 2.345 }, fp, { snap: false, radiusM: 0.3 })).toEqual({ pt: { x: 1.234, y: 2.345 }, kind: 'none' });
    const s = snapWallPoint({ x: 1.234, y: 2.345 }, fp, opts);
    expect(s.kind).toBe('grid');
    expect(s.pt.x).toBeCloseTo(1.2);
    expect(s.pt.y).toBeCloseTo(2.3);
  });
  it('wall end = assist, then snap', () => {
    expect(wallEnd({ x: 0, y: 0 }, { x: 4.02, y: 0.11 }, fp, opts).pt).toEqual({ x: 4, y: 0 });
  });
  it('closing click gets no assist; min length and close radius', () => {
    const chain = { first: { x: 0, y: 0 }, last: { x: 4, y: 3 } };
    expect(wallClickPoint(chain, { x: 0.1, y: 0.1 }, fp, opts).pt).toEqual({ x: 0.1, y: 0.1 });
    expect(isClosingClick(chain.first, { x: 0.2, y: 0 })).toBe(true);
    expect(isClosingClick(null, { x: 0, y: 0 })).toBe(false);
    expect(MIN_WALL_M).toBe(0.3);
  });
});

describe('tint (PLAN-8 A2)', () => {
  it('mixes toward white by ratio', () => {
    expect(tintToward('#c0392b', '#ffffff', 0)).toBe('#c0392b');
    expect(tintToward('#c0392b', '#ffffff', 1)).toBe('#ffffff');
    expect(tintToward('#c0392b', '#ffffff', 0.7)).toBe('#ecc4bf');
    expect(GONDOLA_TINT).toEqual({ light: 0.7, mid: 0.45, graphite: 0.2 });
  });
});
