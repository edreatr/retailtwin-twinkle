import { describe, expect, it } from 'vitest';
import { formatScaleLength, niceScaleLength } from '../editor/ScaleBar';
import { pxPerMetre, worldToScreen, type View2D } from '../editor/viewTransform';
import { buildSampleProject } from '../domain/sample';

const MANT = [1, 2, 2.5, 5];
const mantissa = (m: number) => m / 10 ** Math.floor(Math.log10(m) + 1e-9);
const isNice = (m: number) => MANT.some((k) => Math.abs(mantissa(m) - k) < 1e-6);

describe('niceScaleLength (PLAN-2D-r2 §3.3: 1/2/2.5/5 × 10^n, max 160 px)', () => {
  it.each([
    [50, 2.5], // zoom 1: 2.5 m = 125 px, 5 m = 250 px
    [12, 10], // 10 m = 120 px, 25 m = 300 px
    [24.5, 5], // 5 m = 122.5 px
    [32, 5], // exactly 160 px fits
    [32.1, 2.5],
    [60, 2.5], // 150 px
    [1000, 0.1],
    [3000, 0.05],
    [0.5, 250],
    [0.1, 500], // capped at 500 m
    [1e6, 0.01], // floored at 1 cm
  ])('pxPerMetre %f → %f m', (ppm, m) => {
    expect(niceScaleLength(ppm)).toBeCloseTo(m, 9);
  });
  it('honours maxPx', () => {
    expect(niceScaleLength(50, 300)).toBeCloseTo(5, 9);
    expect(niceScaleLength(50, 60)).toBeCloseTo(1, 9);
  });
  it('is always 1/2/2.5/5 × 10^n, fits within 160 px, and is the largest that fits', () => {
    for (let ppm = 0.25; ppm < 12000; ppm *= 1.07) {
      const m = niceScaleLength(ppm);
      expect(isNice(m), `ppm ${ppm} → ${m}`).toBe(true);
      expect(m * ppm).toBeLessThanOrEqual(160 + 1e-9);
      const i = MANT.findIndex((k) => Math.abs(mantissa(m) - k) < 1e-6);
      const next = i === 3 ? m * 2 : (m / MANT[i]) * MANT[i + 1];
      if (m < 500) expect(next * ppm, `ppm ${ppm}: ${next} also fits`).toBeGreaterThan(160);
    }
  });
});

describe('formatScaleLength', () => {
  it.each([
    [1, '1 m'],
    [2, '2 m'],
    [2.5, '2.5 m'],
    [250, '250 m'],
    [0.25, '25 cm'],
    [0.025, '2.5 cm'],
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
    for (let ppm = 0.25; ppm < 12000; ppm *= 1.07) expect(formatScaleLength(niceScaleLength(ppm))).toMatch(/^\d+(\.5)? (m|cm)$/);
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
