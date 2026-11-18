import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { moveObjects, patchZone } from '../editor/actions';
import { fixtureZone, zoneArea, zoneAt } from '../domain/geometry';
import { planFromImport } from '../domain/importers';
import { makeObject } from '../domain/sample';
import type { FloorPlanObject, Zone } from '../domain/types';
import { useProject } from '../store/projectStore';

const rect = (id: string, x: number, y: number, width: number, depth: number, categoryId: string | null = null): Zone => ({ id, name: id, categoryId, x, y, width, depth });
// L shape: 4 x 4 square with the top-right 2 x 2 notch removed. Bbox is x 0..4, y 0..4.
const L: Zone = {
  ...rect('L', 2, 2, 4, 4),
  polygon: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }, { x: 0, y: 4 }],
};

describe('zoneAt / fixtureZone (PLAN-3 §2.2)', () => {
  const A = rect('A', 5, 5, 10, 10);
  const B = rect('B', 8, 8, 4, 4);

  it('finds the rectangle containing the point', () => {
    expect(zoneAt({ x: 1, y: 1 }, [A, B])?.id).toBe('A');
    expect(zoneAt({ x: 20, y: 1 }, [A, B])).toBeUndefined();
  });

  it('uses the polygon, not its bbox', () => {
    expect(zoneAt({ x: 1, y: 3 }, [L])?.id).toBe('L');
    expect(zoneAt({ x: 3, y: 1 }, [L])).toBeUndefined(); // in the notch
  });

  it('overlap: the last-drawn zone wins', () => {
    expect(zoneAt({ x: 8, y: 8 }, [A, B])?.id).toBe('B');
    expect(zoneAt({ x: 8, y: 8 }, [B, A])?.id).toBe('A');
  });

  it('fixtureZone only for merch, by the fixture centre', () => {
    for (const kind of ['shelf', 'gondola', 'fixture', 'table', 'counter'] as const) expect(fixtureZone({ kind, x: 8, y: 8 }, [A, B])?.id).toBe('B');
    for (const kind of ['wall', 'pillar', 'door', 'entrance', 'exit', 'window'] as const) expect(fixtureZone({ kind, x: 8, y: 8 }, [A, B])).toBeUndefined();
  });

  it('zoneArea: shoelace for polygons, width x depth otherwise', () => {
    expect(zoneArea(L)).toBeCloseTo(12);
    expect(zoneArea(rect('r', 0, 0, 3, 2.5))).toBeCloseTo(7.5);
    // a triangle, either winding
    const tri = { ...rect('t', 1, 1, 2, 2), polygon: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }] };
    expect(zoneArea(tri)).toBeCloseTo(2);
    expect(zoneArea({ ...tri, polygon: [...tri.polygon].reverse() })).toBeCloseTo(2);
  });
});

describe('fixture colour comes from its zone (decision 4)', () => {
  beforeEach(() => useProject.getState().loadSample());
  const fp = () => useProject.getState().project.floorPlan;
  const derived = (o: FloorPlanObject) => fixtureZone(o, fp().zones)?.categoryId ?? null;
  const gondola = () => fp().objects.find((o) => o.kind === 'gondola' && o.x === 3.6 && o.y === 2.4)!;

  it('objects no longer carry a category of their own', () => {
    expect(fp().objects.every((o) => !('categoryId' in o))).toBe(true);
  });

  it("changing a zone's category changes the category of the fixtures in it", () => {
    const z = fixtureZone(gondola(), fp().zones)!;
    expect(derived(gondola())).toBe(z.categoryId);
    patchZone(z.id, { categoryId: 'cat-wellness' });
    expect(derived(gondola())).toBe('cat-wellness');
    patchZone(z.id, { categoryId: null });
    expect(derived(gondola())).toBeNull(); // uncategorised zone → neutral
  });

  it('moving a fixture into another zone changes it; outside every zone it is neutral', () => {
    const g = gondola();
    const target = fp().zones.find((z) => z.categoryId === 'cat-fragrance')!;
    expect(derived(g)).not.toBe('cat-fragrance');
    moveObjects([g.id], target.x - g.x, target.y - g.y);
    expect(derived(fp().objects.find((o) => o.id === g.id)!)).toBe('cat-fragrance');
    const moved = fp().objects.find((o) => o.id === g.id)!;
    const outside = { x: 11.5, y: 6 }; // the aisle between the sample zones
    expect(zoneAt(outside, fp().zones)).toBeUndefined();
    moveObjects([g.id], outside.x - moved.x, outside.y - moved.y);
    expect(derived(fp().objects.find((o) => o.id === g.id)!)).toBeNull();
  });
});

describe('planFromImport never categorises a zone (decision 3)', () => {
  const zones: Zone[] = [
    { ...rect('imp-zone-1', 3, 3, 4, 4), name: 'Skincare', suggestedCategory: 'Skincare', confidence: 0.9 },
    { ...rect('imp-zone-2', 9, 3, 4, 4), name: 'Cafe / Wellness', suggestedCategory: 'Cafe / Wellness', confidence: 0.9 },
    { ...rect('imp-zone-3', 15, 3, 4, 4), name: 'Zone 3', confidence: 0.9 },
  ];
  const result: ImportResult = {
    scale: { metresPerUnit: 1, source: 'file-units', needsConfirmation: false },
    origin: { x: 0, y: 0 },
    floorPlan: { widthM: 20, depthM: 15, objects: [{ ...makeObject('gondola', 3, 3), provenance: 'imported', confidence: 0.9 }], zones },
    warnings: [],
  };
  const fp = planFromImport(result, { name: 'A103.dxf', type: 'dxf', underlay: null })!;

  it('even when the name matches a category', () => {
    expect(fp.zones.map((z) => z.categoryId)).toEqual([null, null, null]);
  });

  it('keeps the suggestion from the file', () => {
    expect(fp.zones.map((z) => z.suggestedCategory ?? null)).toEqual(['Skincare', 'Cafe / Wellness', null]);
  });

  it('so its fixtures are neutral until a category is accepted', () => {
    expect(fixtureZone(fp.objects[0], fp.zones)?.categoryId).toBeNull();
  });
});
