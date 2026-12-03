import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { fixturesOutsideZones, pointInZone, zoneArea } from '../domain/geometry';
import { makeObject } from '../domain/sample';
import { cleanOutline, closesOutline, ellipsePoints, polygonArea, polygonZoneGeometry } from '../domain/zoneShape';
import { addZoneCorner, addZoneShape, finishZoneShape, removeLastDraftPoint, zoneDraftOpen } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const zones = () => useProject.getState().project.floorPlan.zones;

describe('zone shape geometry', () => {
  it('an ellipse fills about π/4 of its box', () => {
    const pts = ellipsePoints({ x: 0, y: 0 }, { x: 4, y: 2 });
    expect(pts).toHaveLength(32);
    expect(polygonArea(pts)).toBeCloseTo(Math.PI * 2 * 1, 0); // π · rx · ry = 6.28
  });

  it('a polygon zone gets its bounding box as centre and size; tiny or degenerate outlines make nothing', () => {
    const g = polygonZoneGeometry([{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 3 }, { x: 3, y: 4 }, { x: 1, y: 3 }])!;
    expect(g).toMatchObject({ x: 3, y: 2.5, width: 4, depth: 3 });
    expect(polygonZoneGeometry([{ x: 0, y: 0 }, { x: 1, y: 0 }])).toBeNull();
    expect(polygonZoneGeometry([{ x: 0, y: 0 }, { x: 0.3, y: 0 }, { x: 0, y: 0.3 }])).toBeNull(); // 0.045 m²
  });

  it('repeated points (a double-click) and a closing point equal to the first are dropped', () => {
    expect(cleanOutline([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 0 }])).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }]);
  });

  it('a click near the first corner closes the outline only from three corners', () => {
    const d = [{ x: 0, y: 0 }, { x: 2, y: 0 }];
    expect(closesOutline(d, { x: 0.1, y: 0 }, 0.3)).toBe(false);
    expect(closesOutline([...d, { x: 2, y: 2 }], { x: 0.1, y: 0 }, 0.3)).toBe(true);
  });
});

describe('drawing zones of other shapes', () => {
  it('an ellipse zone is a polygon; shoppers count fixtures inside its curve only', () => {
    useProject.getState().newBlank();
    addZoneShape('ellipse', { x: 2, y: 2 }, { x: 8, y: 6 });
    const z = zones()[0];
    expect(z.polygon).toHaveLength(32);
    expect(zoneArea(z)).toBeCloseTo(Math.PI * 3 * 2, 0);
    expect(pointInZone({ x: 5, y: 4 }, z)).toBe(true);
    expect(pointInZone({ x: 2.3, y: 2.3 }, z)).toBe(false); // inside the box, outside the ellipse
  });

  it('a free shape: click corners, Backspace removes one, the first corner closes it', () => {
    useProject.getState().newBlank();
    useEditor.getState().setTool('zone');
    useEditor.getState().setZoneShape('polygon');
    addZoneCorner({ x: 1, y: 1 }, 0.3);
    addZoneCorner({ x: 6, y: 1 }, 0.3);
    addZoneCorner({ x: 9, y: 9 }, 0.3);
    expect(zoneDraftOpen()).toBe(true);
    expect(removeLastDraftPoint()).toBe(true); // Ctrl+Z / Backspace
    addZoneCorner({ x: 6, y: 5 }, 0.3);
    addZoneCorner({ x: 1, y: 5 }, 0.3);
    expect(zones()).toHaveLength(0);
    addZoneCorner({ x: 1.1, y: 1 }, 0.3); // on the first corner
    expect(zoneDraftOpen()).toBe(false);
    expect(zones()).toHaveLength(1);
    expect(zones()[0].polygon).toEqual([{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 6, y: 5 }, { x: 1, y: 5 }]);
    expect(zones()[0].name).toBe('Zone 1');
  });

  it('Enter with only two corners makes no zone', () => {
    useProject.getState().newBlank();
    useEditor.getState().setTool('zone');
    useEditor.getState().setZoneShape('polygon');
    addZoneCorner({ x: 1, y: 1 }, 0.3);
    addZoneCorner({ x: 4, y: 1 }, 0.3);
    expect(finishZoneShape()).toBe(false);
    expect(zones()).toHaveLength(0);
    expect(zoneDraftOpen()).toBe(false);
  });
});

describe('fixtures outside zones', () => {
  it('lists shelves, gondolas and tables outside every zone, never walls or pillars', () => {
    const zone = { id: 'z', name: 'A', categoryId: null, x: 2, y: 2, width: 4, depth: 4 };
    const objs = [makeObject('shelf', 1, 1, { id: 'in' }), makeObject('gondola', 8, 8, { id: 'out' }), makeObject('pillar', 9, 9, { id: 'p' }), makeObject('wall', 9, 1, { id: 'w' })];
    expect(fixturesOutsideZones(objs, [zone]).map((o) => o.id)).toEqual(['out']);
  });
});
