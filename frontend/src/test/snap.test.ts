import { describe, expect, it } from 'vitest';
import { snapBox, snapCtx, snapPoint } from '../domain/snap';
import { emptyFloorPlan, makeObject } from '../domain/sample';

const plan = () => {
  const fp = emptyFloorPlan('t', 20, 12);
  return { ...fp, objects: [makeObject('shelf', 5, 3, { width: 2, depth: 0.5, rotation: 0 })] }; // spans x 4–6, y 2.75–3.25
};

describe('snapping engine', () => {
  it('pulls the nearest edge of a moving box onto a grid line, axis by axis', () => {
    const ctx = { ...snapCtx(emptyFloorPlan('t', 20, 12), 1, 0.2), xs: [], ys: [] };
    const r = snapBox({ minX: 2.12, maxX: 3.32, minY: 7.93, maxY: 8.53 }, ctx); // left edge 0.12 from x=2, top 0.07 from y=8
    expect(r.dx).toBeCloseTo(-0.12);
    expect(r.dy).toBeCloseTo(0.07);
    expect(r.guides.map((g) => g.kind)).toEqual(['grid', 'grid']);
    expect(r.corners).toEqual([{ x: 2, y: 8 }]);
  });

  it('lines up with another object’s edge, and alignment beats the grid on a tie', () => {
    const ctx = snapCtx(plan(), 1, 0.2);
    const r = snapBox({ minX: 6.1, maxX: 7.3, minY: 9.4, maxY: 9.7 }, ctx); // left edge 0.1 from the shelf's right edge (6)
    expect(r.dx).toBeCloseTo(-0.1);
    expect(r.guides[0]).toMatchObject({ axis: 'x', v: 6, kind: 'align' });
    expect(r.guides[0].from).toBeLessThanOrEqual(2.75); // the guide reaches the shelf
  });

  it('keeps fine 0.1 m steps on an axis with nothing in reach, and nothing when the fine step is off', () => {
    const ctx = { ...snapCtx(emptyFloorPlan('t', 20, 12), 1, 0.05), xs: [], ys: [] };
    expect(snapBox({ minX: 2.33, maxX: 3.37, minY: 5.4, maxY: 5.6 }, ctx).dx).toBeCloseTo(0.05); // centre 2.85 → 2.9
    expect(snapPoint({ x: 2.33, y: 5.47 }, ctx, 0).pt).toEqual({ x: 2.33, y: 5.47 });
  });

  it('snaps a point to a grid corner and reports it', () => {
    const r = snapPoint({ x: 3.91, y: 6.06 }, snapCtx(emptyFloorPlan('t', 20, 12), 1, 0.15));
    expect(r.pt).toEqual({ x: 4, y: 6 });
    expect(r.corner).toBe(true);
  });
});
