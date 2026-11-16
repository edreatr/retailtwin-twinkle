import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { pointInZone, translateZone, zoneArea } from '../domain/geometry';
import { useProject } from '../store/projectStore';
import { buildSampleProject } from '../domain/sample';
import type { Zone } from '../domain/types';

// L shape: 4 x 4 square with the top-right 2 x 2 notch removed. Bbox is x 0..4, y 0..4.
const L: Zone = {
  id: 'z', name: 'L', categoryId: null, x: 2, y: 2, width: 4, depth: 4,
  polygon: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }, { x: 0, y: 4 }],
};

describe('polygon zones', () => {
  it('area uses the polygon, not the bbox', () => {
    expect(zoneArea(L)).toBeCloseTo(12);
    expect(zoneArea({ ...L, polygon: undefined })).toBeCloseTo(16);
  });

  it('point in zone excludes the notch', () => {
    expect(pointInZone({ x: 1, y: 1 }, L)).toBe(true);
    expect(pointInZone({ x: 3, y: 3 }, L)).toBe(true);
    expect(pointInZone({ x: 3, y: 1 }, L)).toBe(false);
    expect(pointInZone({ x: 5, y: 1 }, L)).toBe(false);
  });

  it('bbox stays consistent with the polygon', () => {
    const xs = L.polygon!.map((p) => p.x);
    const ys = L.polygon!.map((p) => p.y);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([L.x - L.width / 2, L.x + L.width / 2]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([L.y - L.depth / 2, L.y + L.depth / 2]);
  });

  it('translate moves the bbox and every point', () => {
    const m = translateZone(L, 1, -0.5);
    expect([m.x, m.y]).toEqual([3, 1.5]);
    expect(m.polygon![2]).toEqual({ x: 3, y: 1.5 });
    expect(zoneArea(m)).toBeCloseTo(12);
    expect(L.polygon![2]).toEqual({ x: 2, y: 2 });
  });

  it('rectangle zones (no polygon) behave as before', () => {
    const z = buildSampleProject().floorPlan.zones[0];
    expect(z.polygon).toBeUndefined();
    expect(pointInZone({ x: z.x, y: z.y }, z)).toBe(true);
    expect(pointInZone({ x: z.x + z.width, y: z.y }, z)).toBe(false);
    expect(translateZone(z, 1, 1)).not.toHaveProperty('polygon');
  });
});

describe('old saved projects', () => {
  it('a project saved before polygon/confidence existed still loads', () => {
    const old = JSON.parse(JSON.stringify(buildSampleProject()));
    for (const o of old.floorPlan.objects) delete o.confidence;
    const text = JSON.stringify({ format: 'retail-twin-project', schemaVersion: 1, project: old });
    expect(useProject.getState().importJson(text)).toEqual({ ok: true });
    const fp = useProject.getState().project.floorPlan;
    expect(fp.zones).toHaveLength(5);
    expect(fp.zones.every((z) => z.polygon === undefined)).toBe(true);
  });
});
