import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { renamedDoor, withoutExitOnly } from '../domain/doorTypes';
import { migrateProject } from '../domain/migrate';
import { buildNavGrid, cellOf } from '../domain/navgrid';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { FloorPlan } from '../domain/types';
import { placeObject, setDoorType } from '../editor/actions';
import { entryTool, isEntryActive, toolInfo } from '../editor/ToolPanel';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const objects = () => useProject.getState().project.floorPlan.objects;

describe('door types: entrance & exit, staff door', () => {
  beforeEach(() => {
    useProject.getState().newBlank();
    useEditor.getState().setTool('select');
    useEditor.setState({ doorKind: 'entrance' });
  });

  it('a default name follows the new type and keeps its number; a name the designer chose is kept', () => {
    expect(renamedDoor('Entrance / Exit 2', 'door')).toBe('Staff door 2');
    expect(renamedDoor('Inside door 3', 'entrance')).toBe('Entrance & exit 3');
    expect(renamedDoor('Exit only', 'entrance')).toBe('Entrance & exit');
    expect(renamedDoor('', 'door')).toBe('Staff door');
    expect(renamedDoor('Main entrance', 'door')).toBe('Main entrance');
    expect(renamedDoor('Loading bay 2', 'entrance')).toBe('Loading bay 2');
  });

  it("changing a door's type keeps its size and place, is one undo step, and leaves other objects alone", () => {
    placeObject('entrance', { x: 6, y: 0.1 });
    placeObject('shelf', { x: 4, y: 4 });
    const [door, shelf] = objects();
    useProject.getState().editLayout((l) => ({ ...l, objects: l.objects.map((o) => (o.id === door.id ? { ...o, width: 4.2 } : o)) }));
    setDoorType([door.id, shelf.id], 'door');
    const after = objects().find((o) => o.id === door.id)!;
    expect(after).toMatchObject({ kind: 'door', name: 'Staff door 1', width: 4.2, x: door.x, y: door.y });
    expect(objects().find((o) => o.id === shelf.id)!.kind).toBe('shelf');
    useProject.getState().undo();
    expect(objects().find((o) => o.id === door.id)!.kind).toBe('entrance');
  });

  it('the one Door tool places the last type picked, and stays highlighted for both types', () => {
    expect(entryTool('entrance')).toBe('entrance');
    useEditor.getState().setTool('door');
    useEditor.getState().setTool('select');
    expect(entryTool('entrance')).toBe('door'); // E or the Door button: back to Staff door
    for (const t of ['entrance', 'door'] as const) {
      expect(toolInfo(t)?.label).toBe('Door');
      expect(isEntryActive('entrance', t)).toBe(true);
    }
    expect(isEntryActive('entrance', 'shelf')).toBe(false);
  });

  it('a separate exit in an older plan, an opened file or an imported drawing becomes an entrance & exit', () => {
    const fp = { objects: [makeObject('exit', 15, 16, { width: 2.4, name: 'Exit' }), makeObject('exit', 3, 16, { name: 'Fire exit' })] };
    const out = withoutExitOnly(fp);
    expect(out.objects.map((o) => [o.kind, o.name, o.width])).toEqual([['entrance', 'Entrance & exit', 2.4], ['entrance', 'Fire exit', out.objects[1].width]]);
    const plain = { objects: [makeObject('entrance', 1, 1)] };
    expect(withoutExitOnly(plain)).toBe(plain);

    const old = buildSampleProject();
    old.floorPlan.objects.push(makeObject('exit', 20, 16));
    expect(migrateProject(old).floorPlan.objects.some((o) => o.kind === 'exit')).toBe(false);

    useProject.getState().replaceFloorPlan({ ...useProject.getState().project.floorPlan, objects: fp.objects });
    expect(objects().map((o) => o.kind)).toEqual(['entrance', 'entrance']);
    useProject.getState().loadSample();
    expect(objects().filter((o) => o.kind === 'entrance').map((o) => o.name)).toEqual(['Main entrance', 'Entrance & exit']);
  });

  it('shoppers walk through an entrance but never through a staff door in the same wall', () => {
    const plan = (kind: 'entrance' | 'door'): FloorPlan => ({
      ...buildSampleProject().floorPlan,
      widthM: 10, depthM: 6, zones: [], walkpaths: [],
      objects: [makeObject('wall', 5, 3, { width: 6, depth: 0.2, rotation: 90 }), makeObject(kind, 5, 3, { width: 1.2, rotation: 90 })],
    });
    const at = (fp: FloorPlan) => {
      const g = buildNavGrid(fp);
      const { c, r } = cellOf(g, { x: 5, y: 3 });
      return g.blocked[r * g.cols + c];
    };
    expect(at(plan('entrance'))).toBe(0);
    expect(at(plan('door'))).toBe(1);
  });
});
