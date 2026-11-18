import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
const mem = vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  return m;
});
import { addPath, extendPath, insertPathNode, removePathNode } from '../editor/actions';
import type { Walkpath } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const paths = () => useProject.getState().project.floorPlan.walkpaths;
const path = (id: string) => paths().find((w) => w.id === id);
const P = (id = 'path-t', nodes = [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 6 }]): Walkpath => ({ id, name: 'Test path', mode: 'preferred', nodes, width: 1.6 });
const KEY = 'retail-twin-project-v1';

beforeEach(() => {
  useProject.getState().loadSample();
  useEditor.setState({ tool: 'select', view: '2d', draftPath: [], extendPathId: null, pathMode: 'preferred' });
});

describe('a walkpath persists (PLAN-3 §8)', () => {
  it('after a tool change', () => {
    addPath(P());
    useEditor.getState().setTool('zone');
    useEditor.getState().setTool('select');
    expect(path('path-t')).toEqual(P());
  });

  it('after undo / redo', () => {
    const n = paths().length;
    addPath(P());
    useProject.getState().undo();
    expect(paths().length).toBe(n);
    useProject.getState().redo();
    expect(path('path-t')).toEqual(P());
  });

  it('through the persist round trip (save, reload)', async () => {
    addPath(P());
    const saved = mem.get(KEY)!;
    expect(JSON.parse(saved).state.project.floorPlan.walkpaths).toContainEqual(P());
    useProject.getState().loadSample(); // wipes it (and overwrites storage)
    expect(path('path-t')).toBeUndefined();
    mem.set(KEY, saved);
    await useProject.persist.rehydrate();
    expect(path('path-t')).toEqual(P());
  });
});

describe('walkpath node edits', () => {
  beforeEach(() => addPath(P()));

  it('insertPathNode puts a node at the index, as one undo step', () => {
    const h = useProject.getState().past.length;
    insertPathNode('path-t', 1, { x: 5, y: 2 });
    expect(path('path-t')!.nodes).toEqual([{ x: 2, y: 2 }, { x: 5, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 6 }]);
    expect(useProject.getState().past.length).toBe(h + 1);
    useProject.getState().undo();
    expect(path('path-t')!.nodes).toEqual(P().nodes);
  });

  it('removePathNode removes, but keeps at least 2 nodes', () => {
    removePathNode('path-t', 1);
    expect(path('path-t')!.nodes).toEqual([{ x: 2, y: 2 }, { x: 8, y: 6 }]);
    removePathNode('path-t', 0);
    expect(path('path-t')!.nodes).toHaveLength(2);
  });

  it('extendPath appends to the end', () => {
    extendPath('path-t', [{ x: 12, y: 6 }, { x: 12, y: 10 }]);
    expect(path('path-t')!.nodes.slice(-3)).toEqual([{ x: 8, y: 6 }, { x: 12, y: 6 }, { x: 12, y: 10 }]);
    const before = useProject.getState().past.length;
    extendPath('path-t', []);
    expect(useProject.getState().past.length).toBe(before); // nothing to add, no undo step
  });
});

describe('a draft is committed, not lost (R1)', () => {
  const draw = (nodes: { x: number; y: number }[]) => {
    useEditor.getState().setTool('walkpath');
    useEditor.getState().setDraftPath(nodes);
  };
  const two = [{ x: 1, y: 1 }, { x: 4, y: 1 }];

  it('switching tool commits a draft of 2+ nodes and selects it', () => {
    const n = paths().length;
    draw(two);
    useEditor.getState().setTool('select');
    expect(paths().length).toBe(n + 1);
    const p = paths().at(-1)!;
    expect(p).toMatchObject({ nodes: two, mode: 'preferred', width: 1.6 });
    expect(useEditor.getState().selection).toEqual({ kind: 'path', ids: [p.id] });
    expect(useEditor.getState().draftPath).toEqual([]);
  });

  it('switching view commits it too', () => {
    const n = paths().length;
    draw(two);
    useEditor.getState().setView('3d');
    expect(paths().length).toBe(n + 1);
  });

  it('a one-node draft is dropped; a cleared draft (Esc) is cancelled', () => {
    const n = paths().length;
    draw([{ x: 1, y: 1 }]);
    useEditor.getState().setTool('select');
    draw(two);
    useEditor.getState().setDraftPath([]); // Esc
    useEditor.getState().setTool('select');
    expect(paths().length).toBe(n);
  });

  it('the committed path survives undo/redo of later edits and a reload', async () => {
    draw(two);
    useEditor.getState().setTool('select');
    const id = paths().at(-1)!.id;
    insertPathNode(id, 1, { x: 2, y: 1 });
    useProject.getState().undo();
    expect(path(id)!.nodes).toEqual(two);
    const saved = mem.get(KEY)!;
    useProject.getState().loadSample();
    mem.set(KEY, saved);
    await useProject.persist.rehydrate();
    expect(path(id)!.nodes).toEqual(two);
  });

  it('extending: the drafted nodes append to the existing path on tool switch', () => {
    addPath(P());
    useEditor.getState().startExtend('path-t');
    expect(useEditor.getState()).toMatchObject({ tool: 'walkpath', extendPathId: 'path-t' });
    useEditor.getState().setDraftPath([{ x: 10, y: 6 }]);
    useEditor.getState().setTool('select');
    expect(path('path-t')!.nodes.at(-1)).toEqual({ x: 10, y: 6 });
    expect(path('path-t')!.nodes).toHaveLength(4);
  });
});
