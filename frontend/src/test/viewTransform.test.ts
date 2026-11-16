import { describe, expect, it } from 'vitest';
import { PPM, pxPerMetre, screenToWorld, worldToScreen, type View2D } from '../editor/viewTransform';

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
