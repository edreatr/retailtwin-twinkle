import { describe, expect, it } from 'vitest';

import { vi } from 'vitest';
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { alignDirection, alignRowColumn, alignTargets } from '../editor/actions';
import { makeObject } from '../domain/sample';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const g = (id: string, x: number, y: number, over = {}) => makeObject('gondola', x, y, { id, rotation: 0, width: 2.4, depth: 0.9, height: 1.5, locked: false, ...over });
const get = (id: string) => useProject.getState().project.floorPlan.objects.find((o) => o.id === id)!;
const setup = (objs: ReturnType<typeof g>[], ids = objs.map((o) => o.id)) => {
  useProject.getState().newBlank();
  useProject.getState().editLayout((l) => ({ ...l, objects: objs }));
  useEditor.setState({ selection: { kind: 'object', ids } });
};

describe('E1 alignRowColumn', () => {
  it('review: every other item locked: nothing moves and no empty undo step', () => {
    setup([g('a', 2, 5), g('b', 9, 5.8, { locked: true })]);
    const before = useProject.getState().past.length;
    expect(alignRowColumn()).toBe(false);
    expect([get('b').y, useProject.getState().past.length]).toEqual([5.8, before]);
  });
  it('direction: ties are a row', () => {
    expect(alignDirection({ x: 2, y: 5 }, { x: 9, y: 5.8 })).toBe('row');
    expect(alignDirection({ x: 2, y: 5 }, { x: 2.6, y: 11 })).toBe('column');
    expect(alignDirection({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe('row');
  });
  it('row: second y becomes the anchor y, x unchanged', () => {
    setup([g('a', 2, 5), g('b', 9, 5.8)]);
    expect(alignRowColumn()).toBe(true);
    expect([get('b').x, get('b').y, get('a').y]).toEqual([9, 5, 5]);
  });
  it('column: x becomes the anchor x', () => {
    setup([g('a', 2, 5), g('b', 2.6, 11)]);
    alignRowColumn();
    expect([get('b').x, get('b').y]).toEqual([2, 11]);
  });
  it('three items all follow the first; a locked one stays; one undo restores', () => {
    setup([g('a', 2, 5), g('b', 9, 5.8), g('c', 14, 7, { locked: true }), g('d', 6, 9)], ['a', 'b', 'c', 'd']);
    const past = useProject.getState().past.length;
    alignRowColumn();
    expect([get('b').y, get('c').y, get('d').y]).toEqual([5, 7, 5]);
    expect(useProject.getState().past.length).toBe(past + 1);
    useProject.getState().undo();
    expect([get('b').y, get('d').y]).toEqual([5.8, 9]);
  });
  it('anchor is the first selected, not plan order', () => {
    setup([g('a', 2, 5), g('b', 9, 5.8)], ['b', 'a']);
    alignRowColumn();
    expect([get('a').y, get('b').y]).toEqual([5.8, 5.8]);
  });
  it('alignTargets: needs 2+ fixtures (any mix of shelf/gondola/display/table/counter), never architecture', () => {
    setup([g('a', 2, 5), g('b', 9, 5), makeObject('pillar', 1, 1, { id: 'p' }), makeObject('fixture', 4, 4, { id: 'f' }), makeObject('counter', 6, 6, { id: 'c' })]);
    const o = useProject.getState().project.floorPlan.objects;
    expect(alignTargets({ kind: 'object', ids: ['a', 'b'] }, o)?.kind).toBe('gondola');
    expect(alignTargets({ kind: 'object', ids: ['f', 'c'] }, o)?.kind).toBe('fixture');
    expect(alignTargets({ kind: 'object', ids: ['a', 'f'] }, o)).not.toBeNull();
    expect(alignTargets({ kind: 'object', ids: ['a'] }, o)).toBeNull();
    expect(alignTargets({ kind: 'object', ids: ['a', 'p'] }, o)).toBeNull();
    useEditor.setState({ selection: { kind: 'object', ids: ['a', 'p'] } });
    expect(alignRowColumn()).toBe(false);
  });
});
