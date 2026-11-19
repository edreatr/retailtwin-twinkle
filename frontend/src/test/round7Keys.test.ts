import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { handleEditorKey } from '../pages/EditorPage';
import { addObject } from '../editor/actions';
import { makeObject } from '../domain/sample';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const key = (k: string, o: object = {}) => handleEditorKey({ key: k, target: null, preventDefault() {}, ...o } as never);
const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i + 0.25, y: 0.25 }));

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'walkpath', draftPath: [], extendPathId: null, selection: { kind: 'object', ids: [] } });
});

describe('C1 draft keys', () => {
  it('Ctrl+Z / Backspace pop draft points, history untouched, then undo is normal', () => {
    addObject(makeObject('pillar', 3, 3));
    const past = useProject.getState().past.length;
    useEditor.setState({ draftPath: pts(3) });
    key('z', { ctrlKey: true });
    expect(useEditor.getState().draftPath).toHaveLength(2);
    expect(useProject.getState().past.length).toBe(past);
    key('Backspace');
    expect(useEditor.getState().draftPath).toHaveLength(1);
    key('z', { metaKey: true });
    expect(useEditor.getState().draftPath).toHaveLength(0);
    expect(useProject.getState().past.length).toBe(past);
    key('z', { ctrlKey: true });
    expect(useProject.getState().past.length).toBe(past - 1);
    expect(useProject.getState().project.floorPlan.objects).toHaveLength(0);
  });

  it('Backspace while extending a path does not delete it; with no draft it deletes the selection', () => {
    useProject.getState().editLayout((l) => ({ ...l, walkpaths: [{ id: 'p', name: 'P', mode: 'preferred', nodes: pts(2), width: 1.6 }] }));
    useEditor.setState({ selection: { kind: 'path', ids: ['p'] }, extendPathId: 'p' });
    key('Backspace');
    expect(useProject.getState().project.floorPlan.walkpaths).toHaveLength(1);
    expect(useEditor.getState().extendPathId).toBeNull();
    key('Backspace');
    expect(useProject.getState().project.floorPlan.walkpaths).toHaveLength(0);
  });
});
