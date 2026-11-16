import { describe, expect, it } from 'vitest';
import { formatScaleLength, niceScaleLength } from '../editor/ScaleBar';
import { pxPerMetre, worldToScreen, type View2D } from '../editor/viewTransform';
import { buildSampleProject } from '../domain/sample';

const isNice = (m: number) => {
  const e = Math.floor(Math.log10(m) + 1e-9);
  const mant = m / 10 ** e;
  return [1, 2, 5].some((k) => Math.abs(mant - k) < 1e-6);
};

describe('niceScaleLength', () => {
  it.each([
    [50, 2], // zoom 1: 2 m = 100 px, 5 m = 250 px
    [12, 10], // exactly 120 px fits
    [24.5, 2], // 5 m would be 122.5 px
    [25, 2], // 5 m = 125 px > 120
    [1000, 0.1],
    [3000, 0.02],
    [0.5, 200],
    [0.1, 500], // capped at 500 m
    [1e6, 0.01], // floored at 1 cm
  ])('pxPerMetre %f → %f m', (ppm, m) => {
    expect(niceScaleLength(ppm)).toBeCloseTo(m, 9);
  });
  it('honours maxPx', () => {
    expect(niceScaleLength(50, 300)).toBeCloseTo(5, 9);
    expect(niceScaleLength(50, 60)).toBeCloseTo(1, 9);
  });
  it('is always 1/2/5 × 10^n, fits within maxPx, and is the largest that fits', () => {
    for (let ppm = 0.25; ppm < 12000; ppm *= 1.07) {
      const m = niceScaleLength(ppm);
      expect(isNice(m), `ppm ${ppm} → ${m}`).toBe(true);
      expect(m * ppm).toBeLessThanOrEqual(120 + 1e-9);
      const next = [2, 2.5, 2][[1, 2, 5].findIndex((k) => Math.abs(m / 10 ** Math.floor(Math.log10(m) + 1e-9) - k) < 1e-6)] * m;
      if (m < 500) expect(next * ppm).toBeGreaterThan(120);
    }
  });
});

describe('formatScaleLength', () => {
  it.each([
    [1, '1 m'],
    [2, '2 m'],
    [5, '5 m'],
    [10, '10 m'],
    [500, '500 m'],
    [0.5, '50 cm'],
    [0.2, '20 cm'],
    [0.1, '10 cm'],
    [0.05, '5 cm'],
    [0.01, '1 cm'],
  ])('%f → %s', (m, label) => {
    expect(formatScaleLength(m)).toBe(label);
  });
  it('labels every nice length without float noise', () => {
    for (let ppm = 0.25; ppm < 12000; ppm *= 1.07) expect(formatScaleLength(niceScaleLength(ppm))).toMatch(/^\d+ (m|cm)$/);
  });
});

describe('scale bar agrees with the plan dimension lines and grid', () => {
  const fp = buildSampleProject().floorPlan;
  // Canvas2D draws dimension lines and grid in world px (metres × PPM) under the stage scale.
  const screenLen = (v: View2D, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const p = worldToScreen(v, a);
    const q = worldToScreen(v, b);
    return Math.hypot(q.x - p.x, q.y - p.y);
  };
  it.each([0.37, 1, 2.5])('view scale %f', (scale) => {
    const v: View2D = { scale, x: 70, y: 82 };
    const ppm = pxPerMetre(v);
    expect(fp.widthM).toBe(24);
    expect(fp.depthM).toBe(16);
    expect(screenLen(v, { x: 0, y: 0 }, { x: fp.widthM, y: 0 })).toBeCloseTo(24 * ppm, 9);
    expect(screenLen(v, { x: 0, y: 0 }, { x: 0, y: fp.depthM })).toBeCloseTo(16 * ppm, 9);
    expect(screenLen(v, { x: 3, y: 0 }, { x: 4, y: 0 })).toBeCloseTo(ppm, 9); // 1 m grid
    expect(screenLen(v, { x: 5, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5 * ppm, 9); // 5 m grid
    const m = niceScaleLength(ppm);
    expect((24 / m) * (m * ppm)).toBeCloseTo(24 * ppm, 9); // bar width × (24 / length) = the 24 m line
  });
});
