import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { deleteSelection, moveObjects, placeObject, placement } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const fp = () => useProject.getState().project.floorPlan;
const past = () => useProject.getState().past.length;
const pos = (ids: string[]) => ids.map((id) => fp().objects.find((o) => o.id === id)!).map((o) => [o.x, o.y]);

beforeEach(() => {
  useProject.getState().loadSample();
  useEditor.setState({ snap: true, tool: 'select', draftPath: [], extendPathId: null });
});

describe('placeObject (PLAN-3 §2.3)', () => {
  it('adds one object as one undo step, snapped (domain/snap.ts), selected, with no category', () => {
    const n = fp().objects.length;
    const h = past();
    const want = placement('gondola', { x: 11.04, y: 6.06 }, fp(), true);
    placeObject('gondola', { x: 11.04, y: 6.06 });
    expect(past()).toBe(h + 1);
    const o = fp().objects.at(-1)!;
    expect(fp().objects.length).toBe(n + 1);
    expect(o).toMatchObject({ kind: 'gondola', provenance: 'user' });
    expect(o.x).toBeCloseTo(want.x);
    expect(o.y).toBeCloseTo(want.y);
    expect(Math.abs(o.x - 11.04)).toBeLessThan(0.16);
    expect('categoryId' in o).toBe(false);
    expect(useEditor.getState().selection).toEqual({ kind: 'object', ids: [o.id] });
  });

  it('places table and counter kinds', () => {
    placeObject('table', { x: 11, y: 6 });
    placeObject('counter', { x: 11, y: 7 });
    expect(fp().objects.slice(-2).map((o) => o.kind)).toEqual(['table', 'counter']);
  });

  it('undo removes it, redo puts it back at the same place', () => {
    const n = fp().objects.length;
    placeObject('shelf', { x: 12, y: 7 });
    const o = fp().objects.at(-1)!;
    useProject.getState().undo();
    expect(fp().objects.length).toBe(n);
    useProject.getState().redo();
    expect(fp().objects.find((x) => x.id === o.id)).toMatchObject({ x: o.x, y: o.y });
  });

  it('an opening snaps into the nearest wall', () => {
    const wall = fp().objects.find((o) => o.kind === 'wall' && o.width > 10)!;
    placeObject('door', { x: wall.x + 0.3, y: wall.y + 0.4 });
    const d = fp().objects.at(-1)!;
    expect(d.kind).toBe('door');
    expect(Math.abs(d.rotation - wall.rotation) % 180).toBeCloseTo(0);
  });
});

describe('user-placed architecture', () => {
  it('an entrance / exit you place is unlocked, so Delete removes it', () => {
    const n = fp().objects.length;
    placeObject('entrance', { x: 6, y: 0.1 });
    const o = fp().objects.at(-1)!;
    expect(o).toMatchObject({ kind: 'entrance', locked: false });
    deleteSelection(); // placeObject selected it
    expect(fp().objects.length).toBe(n);
  });
});

describe('moveObjects (PLAN-3 §2.3)', () => {
  const merch = () => fp().objects.filter((o) => o.kind === 'gondola' && !o.locked).slice(0, 2).map((o) => o.id);
  const locked = () => fp().objects.find((o) => o.locked)!.id;

  it('moves several objects as ONE undo step; undo/redo restore positions', () => {
    const ids = merch();
    const before = pos(ids);
    const h = past();
    moveObjects(ids, 1.5, -0.5);
    expect(past()).toBe(h + 1);
    const after = pos(ids);
    after.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(before[i][0] + 1.5);
      expect(y).toBeCloseTo(before[i][1] - 0.5);
    });
    useProject.getState().undo();
    expect(pos(ids)).toEqual(before);
    useProject.getState().redo();
    expect(pos(ids)).toEqual(after);
  });

  it('skips locked objects', () => {
    const ids = [...merch(), locked()];
    const before = pos(ids);
    moveObjects(ids, 2, 2);
    const after = pos(ids);
    expect(after[2]).toEqual(before[2]);
    expect(after[0][0]).toBeCloseTo(before[0][0] + 2);
  });

  it('a move after a place undoes in order (one shared history)', () => {
    placeObject('gondola', { x: 11, y: 6 });
    const id = fp().objects.at(-1)!.id;
    moveObjects([id], 1, 0);
    expect(pos([id])[0][0]).toBeCloseTo(12);
    useProject.getState().undo();
    expect(pos([id])[0][0]).toBeCloseTo(11);
    useProject.getState().undo();
    expect(fp().objects.some((o) => o.id === id)).toBe(false);
  });
});

describe('2D and 3D share the actions', () => {
  const files = import.meta.glob<string>('../editor/{Canvas2D,Scene3D,Drag3D,Draw3D}.tsx', { query: '?raw', import: 'default', eager: true });
  const src = (f: string) => files[f] ?? '';
  const scene3d = () => src('../editor/Scene3D.tsx') + src('../editor/Drag3D.tsx') + src('../editor/Draw3D.tsx'); // R8 T6: 3D placement moved to Draw3D

  it('Canvas2D places and moves through placeObject / moveObjects', () => {
    expect(src('../editor/Canvas2D.tsx')).toMatch(/placeObject\(/);
    expect(src('../editor/Canvas2D.tsx')).toMatch(/moveObjects\(/);
  });

  it('3D places and moves through placeObject / moveObjects', () => {
    expect(scene3d()).toMatch(/placeObject\(/);
    expect(scene3d()).toMatch(/moveObjects\(/);
  });
});
