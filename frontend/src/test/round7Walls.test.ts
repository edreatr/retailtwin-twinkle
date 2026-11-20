import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { endWallChain, wallClick } from '../editor/actions';
import { handleEditorKey } from '../pages/EditorPage';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const walls = () => useProject.getState().project.floorPlan.objects.filter((o) => o.kind === 'wall');
const esc = () => handleEditorKey({ key: 'Escape', target: null, preventDefault() {} } as never);

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'wall' });
  endWallChain();
});

describe('C3 chained walls', () => {
  it('(0,0),(4,0),(4,3), Esc: two walls sharing an end, 2 undo steps, tool kept; second Esc selects', () => {
    [[0, 0], [4, 0], [4, 3]].forEach(([x, y]) => wallClick({ x, y }));
    esc();
    expect(walls().map((w) => +w.width.toFixed(2))).toEqual([4, 3.1]); // PLAN-8 G8: the second wall grows 0.1 m back into the shared corner (no notch)
    expect([walls()[0].x, walls()[0].y, walls()[1].x, walls()[1].y]).toEqual([2, 0, 4, 1.45]); // G8
    expect(useProject.getState().past.length).toBe(2);
    expect(useEditor.getState().tool).toBe('wall');
    esc();
    expect(useEditor.getState().tool).toBe('select');
  });

  it('rectangle: 4 clicks then a click on the start closes it and ends the chain', () => {
    [[0, 0], [4, 0], [4, 3], [0, 3]].forEach(([x, y]) => wallClick({ x, y }));
    expect(wallClick({ x: 0.1, y: 0.1 })).toBe('closed');
    expect(walls()).toHaveLength(4);
    expect(wallClick({ x: 8, y: 8 })).toBe('started'); // chain ended: a new one starts
  });

  it('under 0.3 m makes no wall; switching tool ends the chain', () => {
    wallClick({ x: 0, y: 0 });
    wallClick({ x: 0.2, y: 0 });
    expect(walls()).toHaveLength(0);
    useEditor.getState().setTool('select');
    expect(wallClick({ x: 2, y: 2 })).toBe('started');
    useEditor.setState({ tool: 'wall' });
  });
});
