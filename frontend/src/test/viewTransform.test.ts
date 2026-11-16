import { describe, expect, it } from 'vitest';
import { PPM, gridStep, pxPerMetre, screenToWorld, worldToScreen, type View2D } from '../editor/viewTransform';

const views: View2D[] = [
  { scale: 1, x: 0, y: 0 },
  { scale: 0.37, x: 70, y: 82 },
  { scale: 4, x: -1234.5, y: 456.25 },
];

describe('viewTransform', () => {
  it('pxPerMetre is PPM × scale', () => {
    expect(PPM).toBe(50);
    expect(pxPerMetre({ scale: 1, x: 0, y: 0 })).toBe(50);
    expect(pxPerMetre({ scale: 0.5, x: 9, y: 9 })).toBe(25);
    expect(pxPerMetre({ scale: 2.4, x: 0, y: 0 })).toBeCloseTo(120);
  });
  it('round-trips world → screen → world and screen → world → screen', () => {
    for (const v of views)
      for (const p of [{ x: 0, y: 0 }, { x: 24, y: 16 }, { x: -3.3, y: 7.25 }]) {
        const w = screenToWorld(v, worldToScreen(v, p));
        expect(w.x).toBeCloseTo(p.x, 9);
        expect(w.y).toBeCloseTo(p.y, 9);
        const s = worldToScreen(v, screenToWorld(v, p));
        expect(s.x).toBeCloseTo(p.x, 9);
        expect(s.y).toBeCloseTo(p.y, 9);
      }
  });
  it('maps the world origin to the view offset', () => {
    expect(worldToScreen({ scale: 3, x: 11, y: -7 }, { x: 0, y: 0 })).toEqual({ x: 11, y: -7 });
    expect(worldToScreen({ scale: 2, x: 10, y: 20 }, { x: 1, y: 1 })).toEqual({ x: 110, y: 120 });
  });
});

describe('gridStep (PLAN-2D-r2 §3.2)', () => {
  it.each([
    [0.02, 10, 50], // 1 px/m: nothing reaches 20 px, falls back to the largest step
    [0.1, 5, 25],
    [0.3, 2.5, 10],
    [0.597, 1, 5], // 24×16 sample at its default fit: 1 m minor, 5 m major
    [1, 0.5, 2.5],
    [2, 0.25, 1],
    [5, 0.1, 0.5],
    [40, 0.1, 0.5],
  ])('scale %f → minor %f m, major %f m', (scale, minor, major) => {
    const g = gridStep({ scale, x: 0, y: 0 });
    expect(g.minor).toBe(minor);
    expect(g.major).toBeCloseTo(major, 9);
  });
  it('minor lines are at least 20 px apart unless at the largest step, and the next smaller step is not', () => {
    const steps = [0.1, 0.25, 0.5, 1, 2.5, 5, 10];
    for (let scale = 0.002; scale < 50; scale *= 1.05) {
      const v = { scale, x: 0, y: 0 };
      const { minor, major } = gridStep(v);
      const ppm = pxPerMetre(v);
      if (minor < 10) expect(minor * ppm).toBeGreaterThanOrEqual(20);
      const i = steps.indexOf(minor);
      if (i > 0) expect(steps[i - 1] * ppm).toBeLessThan(20);
      expect(major / minor).toBe(minor === 0.25 || minor === 2.5 ? 4 : 5);
    }
  });
  it('honours minPx', () => {
    expect(gridStep({ scale: 1, x: 0, y: 0 }, 12).minor).toBe(0.25);
  });
});
