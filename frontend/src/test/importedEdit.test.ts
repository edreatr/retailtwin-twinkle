import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { handleEditorKey } from '../pages/EditorPage';
import { Inspector } from '../editor/Inspector';
import { addObject, duplicateSelection, moveObjects, patchObjects, rotateSelection } from '../editor/actions';
import { migrateProject } from '../domain/migrate';
import type { FloorPlanObject } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

// An object as the 3D import makes it: furniture with its own mesh, unlocked, "(check)" when guessed.
const imported = (id: string, x: number, y: number, extra: Partial<FloorPlanObject> = {}): FloorPlanObject => ({
  id, kind: 'fixture', name: 'Display / counter 7 (check)', x, y, rotation: 12.5, width: 1.2, depth: 0.8, height: 2.9,
  locked: false, visible: true, permanent: false, provenance: 'imported', confidence: 0.45,
  mesh: { node: id, width: 1.2, depth: 0.8, height: 2.9 }, ...extra,
});
const objs = () => useProject.getState().project.floorPlan.objects;
const one = (id: string) => objs().find((o) => o.id === id)!;
const sel = (ids: string[]) => useEditor.setState({ selection: { kind: 'object', ids } });
const key = (k: string, o: object = {}) => handleEditorKey({ key: k, target: null, preventDefault() {}, ...o } as never);

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'select', selection: { kind: 'object', ids: [] } });
});

describe('editing an imported 3D object (with a mesh)', () => {
  it('moves, rotates and undoes like any fixture, keeping its mesh', () => {
    addObject(imported('m3d-1', 4, 5));
    moveObjects(['m3d-1'], 1.5, -0.5);
    expect(one('m3d-1')).toMatchObject({ x: 5.5, y: 4.5, mesh: { node: 'm3d-1' } });
    sel(['m3d-1']);
    rotateSelection(-45);
    expect(one('m3d-1').rotation).toBeCloseTo(327.5, 6);
    expect(one('m3d-1').mesh).toEqual({ node: 'm3d-1', width: 1.2, depth: 0.8, height: 2.9 });
    useProject.getState().undo();
    expect(one('m3d-1').rotation).toBe(12.5);
    useProject.getState().undo();
    expect(one('m3d-1')).toMatchObject({ x: 4, y: 5 });
  });

  it('8 presses of R (45° each) return rotation and x/y within 1 mm', () => {
    addObject(imported('m3d-1', 4.123, 6.789));
    addObject(imported('m3d-2', 7.5, 3.25, { rotation: 0 }));
    for (const ids of [['m3d-1'], ['m3d-1', 'm3d-2']]) {
      const before = objs().map((o) => ({ x: o.x, y: o.y, r: o.rotation }));
      sel(ids);
      for (let i = 0; i < 8; i++) key('r');
      objs().forEach((o, i) => {
        expect(Math.abs(o.x - before[i].x)).toBeLessThanOrEqual(0.001);
        expect(Math.abs(o.y - before[i].y)).toBeLessThanOrEqual(0.001);
        expect(o.rotation).toBeCloseTo(before[i].r, 6);
        expect(o.mesh?.node).toBe(o.id);
      });
    }
  });

  it('the Inspector offers the Name field, and a rename survives save, export and migrate', () => {
    addObject(imported('m3d-1', 4, 5));
    sel(['m3d-1']);
    Object.assign(useEditor.getInitialState(), useEditor.getState());
    Object.assign(useProject.getInitialState(), useProject.getState());
    expect(renderToStaticMarkup(createElement(Inspector))).toContain('Display / counter 7 (check)');
    patchObjects(['m3d-1'], { name: 'Shoe wall bay' });
    useProject.getState().save();
    const text = useProject.getState().exportJson();
    const migrated = migrateProject(JSON.parse(text).project);
    expect(migrated.floorPlan.objects.find((o) => o.id === 'm3d-1')).toMatchObject({ name: 'Shoe wall bay', mesh: { node: 'm3d-1' }, locked: false });
    useProject.getState().newBlank();
    expect(useProject.getState().importJson(text)).toEqual({ ok: true });
    expect(one('m3d-1').name).toBe('Shoe wall bay');
  });

  it('a duplicate keeps the mesh (it shows the same geometry)', () => {
    addObject(imported('m3d-1', 4, 5));
    sel(['m3d-1']);
    duplicateSelection();
    const copy = objs().find((o) => o.id !== 'm3d-1')!;
    expect(copy.mesh).toEqual({ node: 'm3d-1', width: 1.2, depth: 0.8, height: 2.9 });
    expect(copy).toMatchObject({ x: 4.6, y: 5.6, locked: false });
  });
});
