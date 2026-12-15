import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { handleEditorKey } from '../pages/EditorPage';
import { blocked, BODY_R, EYE_H, eyePose, isWalkKey, walkStep } from '../editor/Walk3D';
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
  it('a view with its own camera choice (Simulation) says itself whether the keys walk', () => {
    useEditor.setState({ view: '2d' });
    expect(isWalkKey(ev('w', 'KeyW'))).toBe(false);
    expect(isWalkKey(ev('w', 'KeyW'), true)).toBe(true);
    useEditor.setState({ view: '3d' });
    expect(isWalkKey(ev('w', 'KeyW'), false)).toBe(false);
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

describe('Eye level starts at the entrance', () => {
  const fp = (objects: ReturnType<typeof makeObject>[]) => ({ widthM: 20, depthM: 16, objects });
  const at = (p: number[]) => ({ x: p[0], y: p[2] });

  it('stands just inside the entrance on the top wall, looking into the store', () => {
    const { position, target } = eyePose(fp([makeObject('entrance', 10, 0, { width: 2, depth: 0.2 })]));
    expect(position[1]).toBeCloseTo(EYE_H);
    expect(at(position).x).toBeCloseTo(10);
    expect(at(position).y).toBeGreaterThan(0.2);
    expect(at(position).y).toBeLessThan(1.5);
    expect(target[2]).toBeGreaterThan(position[2]); // looking down the plan, into the store
  });

  it('works for a rotated entrance on a side wall', () => {
    const { position, target } = eyePose(fp([makeObject('entrance', 20, 8, { width: 2, depth: 0.2, rotation: 90 })]));
    expect(at(position).x).toBeLessThan(20);
    expect(at(position).x).toBeGreaterThan(18.5);
    expect(at(position).y).toBeCloseTo(8);
    expect(target[0]).toBeLessThan(position[0]);
  });

  it('picks the widest entrance and steps past a fixture right behind it', () => {
    const objs = [
      makeObject('entrance', 4, 16, { width: 1.2, depth: 0.2 }),
      makeObject('entrance', 12, 16, { width: 3, depth: 0.2 }),
      makeObject('gondola', 12, 15.2, { width: 2, depth: 0.6 }),
    ];
    const { position } = eyePose(fp(objs));
    expect(at(position).x).toBeCloseTo(12);
    expect(at(position).y).toBeLessThan(14.9 - BODY_R + 1e-9);
    expect(blocked(at(position), objs)).toBe(false);
  });

  it('falls back to a door, and with no opening to the front edge', () => {
    expect(at(eyePose(fp([makeObject('door', 0, 5, { width: 1, depth: 0.2, rotation: 90 })])).position).x).toBeGreaterThan(0.2);
    const none = eyePose(fp([]));
    expect(at(none.position)).toEqual({ x: 10, y: 15.4 });
  });
});
