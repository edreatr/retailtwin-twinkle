import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { footprint, insideShift, wallClearShift } from '../domain/bounds';
import { makeObject } from '../domain/sample';
import { boxOf, zoneBox } from '../domain/snap';
import type { FloorPlan } from '../domain/types';
import { addZoneRect, copyMoved, moveObjects, moveZones, placement, placeObject } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const fp = () => useProject.getState().project.floorPlan;
const inside = (b: { minX: number; minY: number; maxX: number; maxY: number }, p: FloorPlan) => b.minX >= -1e-6 && b.minY >= -1e-6 && b.maxX <= p.widthM + 1e-6 && b.maxY <= p.depthM + 1e-6;

describe('nothing leaves the plan', () => {
  it('a zone drawn past the edge is clipped to the plan', () => {
    useProject.getState().newBlank();
    const p = fp();
    addZoneRect({ x: -3, y: 2 }, { x: 4, y: p.depthM + 5 });
    const z = fp().zones.at(-1)!;
    expect(zoneBox(z)).toEqual({ minX: 0, minY: 2, maxX: 4, maxY: p.depthM });
  });

  it('placing, moving and copying stop at the edge (a moved group keeps its shape)', () => {
    useProject.getState().newBlank();
    useEditor.setState({ snap: false });
    placeObject('gondola', { x: -5, y: -5 });
    const g = fp().objects.at(-1)!;
    expect(inside(boxOf(g), fp())).toBe(true);
    placeObject('table', { x: 3, y: 3 });
    const t = fp().objects.at(-1)!;
    const gap = t.x - g.x;
    moveObjects([g.id, t.id], 500, 0);
    const [g2, t2] = [g.id, t.id].map((id) => fp().objects.find((o) => o.id === id)!);
    expect(inside(boxOf(g2), fp()) && inside(boxOf(t2), fp())).toBe(true);
    expect(t2.x - g2.x).toBeCloseTo(gap, 3);
    const [c] = copyMoved('object', [t.id], 0, -500);
    expect(inside(boxOf(fp().objects.find((o) => o.id === c)!), fp())).toBe(true);
    addZoneRect({ x: 1, y: 1 }, { x: 3, y: 3 });
    const z = fp().zones.at(-1)!;
    moveZones([z.id], -10, 100);
    expect(inside(zoneBox(fp().zones.find((q) => q.id === z.id)!), fp())).toBe(true);
    useEditor.setState({ snap: true });
  });

  it('a wall on the plan edge keeps its corner overhang', () => {
    const w = makeObject('wall', 2, 0, { width: 4.2, depth: 0.2, rotation: 0 });
    expect(insideShift(footprint(w), { widthM: 4, depthM: 3 })).toEqual({ dx: 0, dy: 0 });
  });
});

describe('snapping on top of walls', () => {
  const plan = (): FloorPlan => ({ ...fp(), widthM: 10, depthM: 8, objects: [makeObject('wall', 5, 4, { width: 10, depth: 0.2, rotation: 0 }), makeObject('wall', 6, 4, { width: 8, depth: 0.2, rotation: 90 })], zones: [] });

  it('a shelf dropped across a wall moves flush against its nearer face, with a guide on that face', () => {
    const shelf = boxOf({ x: 3, y: 4.1, width: 1.2, depth: 0.5, rotation: 0 }); // mostly below the wall's centre line
    const r = wallClearShift(shelf, plan());
    expect(shelf.minY + r.dy).toBeCloseTo(4.1, 6); // the wall's lower face
    expect(r.guides[0]).toMatchObject({ axis: 'y', v: 4.1 });
  });

  it('placing with snapping on never leaves a shelf inside a wall; a pillar may stay in one', () => {
    useProject.getState().newBlank();
    useProject.getState().editLayout(() => ({ ...plan(), walkpaths: [] }));
    useEditor.setState({ snap: true });
    const p = placement('shelf', { x: 3, y: 4 }, fp(), true);
    const b = boxOf({ x: p.x, y: p.y, width: 1.2, depth: p.depth, rotation: p.rotation });
    const wall = boxOf(fp().objects[0]);
    expect(b.maxY <= wall.minY + 1e-6 || b.minY >= wall.maxY - 1e-6).toBe(true);
    expect(p.snap?.guides.some((g) => g.axis === 'y' && Math.abs(g.v - wall.minY) < 1e-6 || Math.abs(g.v - wall.maxY) < 1e-6)).toBe(true);
    const pillar = placement('pillar', { x: 2, y: 4 }, fp(), true);
    expect(pillar.y).toBeCloseTo(4, 1);
  });
});
