import { describe, expect, it } from 'vitest';
import { squarify, zonesFromAreas } from '../domain/zoneLayout';
import type { Category } from '../domain/types';

const cat = (id: string, areaM2?: number): Category => ({ id, name: id, color: '#000', weight: 25, areaM2 });
const overlap = (a: { x: number; y: number; width: number; depth: number }, b: typeof a) =>
  Math.max(0, Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2)) *
  Math.max(0, Math.min(a.y + a.depth / 2, b.y + b.depth / 2) - Math.max(a.y - a.depth / 2, b.y - b.depth / 2));

describe('zones from category floor areas', () => {
  it('tiles the whole rectangle with areas in proportion', () => {
    const t = squarify([{ id: 'a', area: 6 }, { id: 'b', area: 6 }, { id: 'c', area: 4 }, { id: 'd', area: 3 }, { id: 'e', area: 2 }, { id: 'f', area: 2 }, { id: 'g', area: 1 }], { x: 0, y: 0, w: 6, h: 4 });
    expect(t.reduce((s, r) => s + r.w * r.h, 0)).toBeCloseTo(24, 6);
    for (const r of t) expect(r.w * r.h).toBeCloseTo(r.area, 6);
  });

  it('gives each category its entered area, leaves the rest free, and never overlaps', () => {
    const { zones, scaledDown } = zonesFromAreas([cat('Makeup', 60), cat('Skincare', 40), cat('Fragrance', 20), cat('Tools')], { x: 0, y: 0, w: 20, h: 10 });
    expect(scaledDown).toBe(false);
    expect(zones.map((z) => z.categoryId).sort()).toEqual(['Fragrance', 'Makeup', 'Skincare']); // no area, no zone
    for (const z of zones) expect(z.width * z.depth).toBeCloseTo({ Makeup: 60, Skincare: 40, Fragrance: 20 }[z.categoryId!]!, 0);
    for (const a of zones) for (const b of zones) if (a !== b) expect(overlap(a, b)).toBeLessThan(0.01);
    for (const z of zones) { expect(z.x - z.width / 2).toBeGreaterThanOrEqual(-0.01); expect(z.y + z.depth / 2).toBeLessThanOrEqual(10.01); }
  });

  it('shrinks areas that add up to more than the floor', () => {
    const { zones, scaledDown } = zonesFromAreas([cat('a', 150), cat('b', 150)], { x: 0, y: 0, w: 20, h: 10 });
    expect(scaledDown).toBe(true);
    expect(zones.reduce((s, z) => s + z.width * z.depth, 0)).toBeCloseTo(200, 0);
  });
});
