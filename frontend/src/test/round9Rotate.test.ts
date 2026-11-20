import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { handleEditorKey } from '../pages/EditorPage';
import { Inspector } from '../editor/Inspector';
import { addObject, canRotate, placeObject, rotateGroup, rotateSelected, rotateSelection } from '../editor/actions';
import { makeObject } from '../domain/sample';
import type { FloorPlanObject } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const key = (k: string, o: object = {}) => handleEditorKey({ key: k, target: null, preventDefault() {}, ...o } as never);
const objs = () => useProject.getState().project.floorPlan.objects;
const sel = (ids: string[]) => useEditor.setState({ selection: { kind: 'object', ids } });
const g = (id: string, x: number, y: number, extra: Partial<FloorPlanObject> = {}) => ({ ...makeObject('gondola', x, y, { rotation: 0, ...extra }), id });
const seed = (...o: FloorPlanObject[]) => { o.forEach(addObject); };

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'select', selection: { kind: 'object', ids: [] } });
});

describe('rotate direction and range', () => {
  it('R turns anticlockwise (0 -> 315), Shift+R clockwise (0 -> 45)', () => {
    seed(g('a', 5, 5));
    sel(['a']);
    key('r');
    expect(objs()[0].rotation).toBe(315);
    key('r', { shiftKey: true });
    expect(objs()[0].rotation).toBe(0);
    key('R', { shiftKey: true });
    expect(objs()[0].rotation).toBe(45);
  });
  it('stays in [0,360) and 8 presses return rotation and position (single and group)', () => {
    seed(g('a', 5, 5, { width: 2, depth: 0.6 }), g('b', 8, 6, { rotation: 30 }), g('c', 6, 9));
    for (const ids of [['a'], ['a', 'b', 'c']]) {
      const before = objs().map((o) => ({ x: o.x, y: o.y, r: o.rotation }));
      sel(ids);
      for (let i = 0; i < 8; i++) {
        rotateSelection(-45);
        for (const o of objs()) { expect(o.rotation).toBeGreaterThanOrEqual(0); expect(o.rotation).toBeLessThan(360); }
      }
      const tol = 0.001;
      objs().forEach((o, i) => {
        expect(Math.abs(o.x - before[i].x)).toBeLessThanOrEqual(tol);
        expect(Math.abs(o.y - before[i].y)).toBeLessThanOrEqual(tol);
        expect(o.rotation).toBeCloseTo(before[i].r, 3);
      });
    }
  });
});

describe('rotateGroup', () => {
  it('swings 3 gondolas about the footprint-box centre', () => {
    const o = [g('a', 4, 5, { width: 2, depth: 1 }), g('b', 8, 5, { width: 2, depth: 1 }), g('c', 6, 8, { width: 2, depth: 1 })];
    // footprint box x 3..9, y 4.5..8.5 -> centre (6, 6.5)
    const r = rotateGroup(o, ['a', 'b', 'c'], 45);
    const s = Math.SQRT1_2;
    // a: d = (-2, -1.5): x' = 6 + (-2)s - (-1.5)s, y' = 6.5 + (-2)s + (-1.5)s
    expect(r[0].x).toBeCloseTo(6 - 0.5 * s, 3);
    expect(r[0].y).toBeCloseTo(6.5 - 3.5 * s, 3);
    expect(r[0].rotation).toBe(45);
    // c: d = (0, 1.5): x' = 6 - 1.5 s, y' = 6.5 + 1.5 s
    expect(r[2].x).toBeCloseTo(6 - 1.5 * s, 3);
    expect(r[2].y).toBeCloseTo(6.5 + 1.5 * s, 3);
  });
  it('locked and non-rotatable items stay put and do not count in the centre', () => {
    const wall = { ...makeObject('wall', 0, 0, { width: 40, depth: 0.2 }), id: 'w' };
    const pillar = { ...makeObject('pillar', 30, 30), id: 'p' };
    const win = { ...makeObject('window', 1, 0), id: 'x' };
    const lock = g('l', 50, 50, { locked: true });
    const a = g('a', 4, 5, { width: 2, depth: 1 });
    const b = g('b', 8, 5, { width: 2, depth: 1 });
    const all = [wall, pillar, win, lock, a, b];
    const r = rotateGroup(all, all.map((o) => o.id), 45);
    for (const id of ['w', 'p', 'x', 'l']) expect(r.find((o) => o.id === id)).toBe(all.find((o) => o.id === id));
    const pair = rotateGroup([a, b], ['a', 'b'], 45);
    expect(r.find((o) => o.id === 'a')).toEqual(pair[0]);
    expect(r.find((o) => o.id === 'b')).toEqual(pair[1]);
  });
});

describe('undo and no-ops', () => {
  it('one press = one undo step; nothing to turn leaves history alone', () => {
    seed(g('a', 5, 5), g('b', 8, 5));
    sel(['a', 'b']);
    const n = useProject.getState().past.length;
    key('r');
    expect(useProject.getState().past.length).toBe(n + 1);
    useProject.getState().undo();
    expect(objs().map((o) => o.rotation)).toEqual([0, 0]);
    expect(objs()[0].x).toBe(5);
    useEditor.setState({ selection: { kind: 'object', ids: [] } });
    const m = useProject.getState().past.length;
    rotateSelection(45);
    expect(useProject.getState().past.length).toBe(m);
  });
});

describe('key rule', () => {
  it('with a rotatable selected R rotates and the tool stays', () => {
    seed(g('a', 5, 5));
    sel(['a']);
    key('r');
    expect(useEditor.getState().tool).toBe('select');
    expect(objs()[0].rotation).toBe(315);
  });
  it('with nothing to rotate R and Shift+R select Measure', () => {
    key('r');
    expect(useEditor.getState().tool).toBe('measure');
    useEditor.setState({ tool: 'select' });
    key('r', { shiftKey: true });
    expect(useEditor.getState().tool).toBe('measure');
  });
  it('a non-rotatable selection also falls through to Measure', () => {
    seed({ ...makeObject('pillar', 3, 3), id: 'p' });
    sel(['p']);
    key('r');
    expect(useEditor.getState().tool).toBe('measure');
  });
  it('with a Shelf place tool R changes placeRotation, not the tool', () => {
    useEditor.getState().setTool('shelf');
    key('r');
    expect(useEditor.getState().tool).toBe('shelf');
    expect(useEditor.getState().placeRotation).toBe(315);
    key('r', { shiftKey: true });
    key('r', { shiftKey: true });
    expect(useEditor.getState().placeRotation).toBe(45);
  });
  it('a key from an <input> does nothing', () => {
    seed(g('a', 5, 5));
    sel(['a']);
    key('r', { target: { closest: () => ({}) } });
    expect(objs()[0].rotation).toBe(0);
    expect(useEditor.getState().tool).toBe('select');
  });
});

describe('Inspector button action with a place tool active', () => {
  it('rotateSelected turns the selected shelf and leaves placeRotation alone', () => {
    useEditor.getState().setTool('shelf');
    placeObject('shelf', { x: 5, y: 5 }); // selects the new shelf, tool stays Shelf
    rotateSelected(-45);
    expect(objs()[0].rotation).toBe(315);
    expect(useEditor.getState().placeRotation).toBe(0);
  });
});

describe('place angle', () => {
  it('shelf placed after R gets 315; pillar ignores; setTool resets', () => {
    useEditor.getState().setTool('shelf');
    key('r');
    placeObject('shelf', { x: 5, y: 5 });
    expect(objs().find((o) => o.kind === 'shelf')!.rotation).toBe(315);
    placeObject('pillar', { x: 9, y: 9 });
    expect(objs().find((o) => o.kind === 'pillar')!.rotation).toBe(0);
    useEditor.getState().setTool('select');
    expect(useEditor.getState().placeRotation).toBe(0);
  });
});

describe('canRotate and Inspector buttons', () => {
  it('canRotate follows the selection and place tools', () => {
    seed(g('a', 5, 5), { ...makeObject('wall', 0, 0), id: 'w' }, g('l', 9, 9, { locked: true }));
    const sl = (ids: string[]) => ({ kind: 'object' as const, ids });
    expect(canRotate(sl(['a']), objs(), 'select')).toBe(true);
    expect(canRotate(sl(['w']), objs(), 'select')).toBe(false);
    expect(canRotate(sl(['l']), objs(), 'select')).toBe(false);
    expect(canRotate(sl([]), objs(), 'select')).toBe(false);
    expect(canRotate(sl([]), objs(), 'gondola')).toBe(true);
    expect(canRotate(sl([]), objs(), 'pillar')).toBe(false);
  });
  it('the buttons render for 1 and 3 gondolas, not for a wall', () => {
    seed(g('a', 5, 5), g('b', 8, 5), g('c', 6, 9), { ...makeObject('wall', 0, 0), id: 'w' });
    // zustand's server snapshot is the initial state, so sync it with the live one before each render
    const html = () => {
      Object.assign(useEditor.getInitialState(), useEditor.getState());
      Object.assign(useProject.getInitialState(), useProject.getState());
      return renderToStaticMarkup(createElement(Inspector));
    };
    sel(['a']);
    expect(html()).toContain('Rotate 45° anticlockwise (R)');
    expect(html()).toContain('Rotate 45° clockwise (Shift+R)');
    sel(['a', 'b', 'c']);
    expect(html()).toContain('Rotate 45° anticlockwise (R)');
    sel(['w']);
    expect(html()).not.toContain('Rotate 45°');
  });
});

// Lead review: the Inspector buttons must turn the selection, never the hidden place angle.
describe('Inspector rotate buttons are wired to rotateSelected', () => {
  it('both buttons call rotateSelected and never rotateSelection', async () => {
    const fsMod = 'node:fs';
    const src: string = (await import(/* @vite-ignore */ fsMod)).readFileSync(new URL('../editor/Inspector.tsx', import.meta.url), 'utf8');
    expect(src.match(/onClick=\{\(\) => rotateSelected\((-45|45)\)\}/g)).toHaveLength(2);
    expect(src).not.toMatch(/rotateSelection\(/);
  });
});
