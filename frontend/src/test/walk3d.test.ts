import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { handleEditorKey } from '../pages/EditorPage';
import { BODY_R, isWalkKey, walkStep } from '../editor/Walk3D';
import { TOOL_KEYS } from '../editor/ToolPanel';
import { makeObject } from '../domain/sample';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const ev = (key: string, code: string, o: object = {}) => ({ key, code, target: null, preventDefault() {}, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o }) as never;

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'select', view: '3d', selection: { kind: 'object', ids: [] } });
  useEditor.getState().applyCameraPreset('eye');
});

describe('WASD walk keys', () => {
  it('at eye level W/A/S/D walk and do not switch tools', () => {
    for (const [k, c] of [['w', 'KeyW'], ['a', 'KeyA'], ['s', 'KeyS'], ['d', 'KeyD']]) {
      expect(isWalkKey(ev(k, c))).toBe(true);
      handleEditorKey(ev(k, c));
      expect(useEditor.getState().tool).toBe('select');
    }
  });
  it('outside eye level (iso, or the 2D plan) W and S are still the Wall and Shelf tools', () => {
    useEditor.getState().applyCameraPreset('iso');
    handleEditorKey(ev('w', 'KeyW'));
    expect(useEditor.getState().tool).toBe('wall');
    useEditor.setState({ view: '2d', tool: 'select' });
    useEditor.getState().applyCameraPreset('eye');
    handleEditorKey(ev('s', 'KeyS'));
    expect(useEditor.getState().tool).toBe('shelf');
  });
  it('Ctrl/Cmd+S and Ctrl/Cmd+D are untouched by walking', () => {
    expect(isWalkKey(ev('s', 'KeyS', { metaKey: true }))).toBe(false);
    expect(isWalkKey(ev('d', 'KeyD', { ctrlKey: true }))).toBe(false);
  });
  it('A and D have no tool shortcut; W and S do (the clash walking resolves)', () => {
    expect(TOOL_KEYS.a).toBeUndefined();
    expect(TOOL_KEYS.d).toBeUndefined();
    expect(TOOL_KEYS.w).toBe('wall');
    expect(TOOL_KEYS.s).toBe('shelf');
  });
});

describe('walkStep', () => {
  it('stays on the plan', () => {
    const p = walkStep({ x: 1, y: 1 }, { x: -5, y: -5 }, [], 10, 10);
    expect(p).toEqual({ x: BODY_R, y: BODY_R });
  });
  it('a gondola blocks; sliding along it still works', () => {
    const g = makeObject('gondola', 5, 5, { width: 2, depth: 1, rotation: 0 });
    const p = walkStep({ x: 5, y: 3 }, { x: 0.3, y: 1.5 }, [g], 10, 10);
    expect(p.x).toBeCloseTo(5.3);
    expect(p.y).toBe(3);
  });
  it('a wall blocks, except through a door in it (frame-sized steps)', () => {
    const walk = (objs: Parameters<typeof walkStep>[2]) => {
      let p = { x: 2, y: 4 };
      for (let i = 0; i < 20; i++) p = walkStep(p, { x: 0, y: 0.1 }, objs, 10, 10);
      return p.y;
    };
    const wall = makeObject('wall', 5, 5, { width: 10, depth: 0.2, rotation: 0 });
    expect(walk([wall])).toBeLessThan(5 - 0.1);
    const door = makeObject('door', 2, 5, { width: 1.2, depth: 0.2, rotation: 0 });
    expect(walk([wall, door])).toBeCloseTo(6);
  });
});
