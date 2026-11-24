import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { pointInZone } from '../domain/geometry';
import { lassoPolygon, polygonArea } from '../domain/lasso';
import { zoneLabelSpot } from '../domain/zoneLabel';
import { makeObject } from '../domain/sample';
import { addZonePolygon } from '../editor/actions';
import { useProject } from '../store/projectStore';

/** A wobbly freehand L shape, sampled every few centimetres as a pointer would. */
function wobblyL(): { x: number; y: number }[] {
  const corners = [[1, 1], [6, 1], [6, 3], [3, 3], [3, 6], [1, 6], [1, 1]];
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[i + 1];
    for (let t = 0; t < 1; t += 0.02) out.push({ x: ax + (bx - ax) * t + Math.sin(out.length) * 0.03, y: ay + (by - ay) * t + Math.cos(out.length) * 0.03 });
  }
  return out;
}

describe('lasso zones', () => {
  it('a freehand outline becomes a small clean polygon with the shape and area it was drawn with', () => {
    const path = wobblyL();
    const poly = lassoPolygon(path, { widthM: 10, depthM: 10 })!;
    expect(path.length).toBeGreaterThan(200);
    expect(poly.length).toBeGreaterThanOrEqual(6);
    expect(poly.length).toBeLessThanOrEqual(10);
    expect(polygonArea(poly)).toBeCloseTo(5 * 2 + 2 * 3, 0); // the L's area, 16 m²
  });

  it('stays on the plan, and a tiny scribble is not a zone', () => {
    const poly = lassoPolygon([{ x: -2, y: 1 }, { x: 4, y: -3 }, { x: 4, y: 4 }, { x: -1, y: 4 }], { widthM: 3, depthM: 3 })!;
    expect(poly.every((p) => p.x >= 0 && p.x <= 3 && p.y >= 0 && p.y <= 3)).toBe(true);
    expect(lassoPolygon([{ x: 1, y: 1 }, { x: 1.3, y: 1 }, { x: 1.3, y: 1.2 }], { widthM: 3, depthM: 3 })).toBeNull();
  });

  it('a drawn lasso becomes a zone that holds the fixtures inside its outline only', () => {
    useProject.getState().newBlank();
    const fp0 = useProject.getState().project.floorPlan;
    useProject.getState().editLayout((l) => ({ ...l, widthM: 10, depthM: 10, objects: [makeObject('shelf', 2, 5), makeObject('shelf', 5, 5)] }));
    expect(addZonePolygon(wobblyL())).toBe(true);
    const z = useProject.getState().project.floorPlan.zones.at(-1)!;
    expect(z.polygon?.length).toBeGreaterThanOrEqual(6);
    expect(pointInZone({ x: 2, y: 5 }, z)).toBe(true); // in the L's upright
    expect(pointInZone({ x: 5, y: 5 }, z)).toBe(false); // in the L's notch, though inside its bounding box
    expect(useProject.getState().project.context.categories.some((c) => c.id === z.categoryId)).toBe(true);
    expect(fp0).toBeTruthy();
  });

  it("a lasso zone's name sits inside its outline", () => {
    const L = { polygon: [{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 6, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 6 }, { x: 1, y: 6 }] };
    const inside = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].every(([px, py]) => pointInZone({ x: px, y: py }, { ...L, id: 'z', name: 'L', categoryId: null, x: 3.5, y: 3.5, width: 5, depth: 5 }));
    const shelfOnTop = { minX: 1, minY: 1, maxX: 6, maxY: 1.6 };
    const p = zoneLabelSpot({ minX: 1, minY: 1, maxX: 6, maxY: 6 }, [shelfOnTop], 1.5, 0.3, 0.5, 0.1, 0.1, inside);
    expect(inside(p.x, p.y, 1.5, 0.3)).toBe(true);
    expect(p.y).toBeGreaterThanOrEqual(1.6);
  });
});
