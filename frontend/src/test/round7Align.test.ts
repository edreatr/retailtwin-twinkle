import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { alignPair, setFinish, setGondolaSize } from '../editor/actions';
import { makeObject } from '../domain/sample';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const g = (id: string, x: number, y: number, rotation: number, over = {}) => makeObject('gondola', x, y, { id, rotation, width: 2.4, depth: 0.9, locked: false, ...over });
const get = (id: string) => useProject.getState().project.floorPlan.objects.find((o) => o.id === id)!;
const setup = (rot: number, over = {}) => {
  useProject.getState().newBlank();
  useProject.getState().editLayout((l) => ({ ...l, objects: [g('a', 5, 5, rot), g('b', 9, 9, rot, over)] }));
  useEditor.setState({ selection: { kind: 'object', ids: ['a', 'b'] } });
};

describe('D1 alignPair', () => {
  for (const rot of [0, 30]) {
    const c = Math.cos((rot * Math.PI) / 180);
    const s = Math.sin((rot * Math.PI) / 180);
    it('side by side at ' + rot, () => {
      setup(rot);
      const past = useProject.getState().past.length;
      expect(alignPair('side')).toBe(true);
      expect(useProject.getState().past.length).toBe(past + 1);
      expect(get('a').x).toBe(5);
      expect(get('b').x).toBeCloseTo(5 + 2.4 * c, 6);
      expect(get('b').y).toBeCloseTo(5 + 2.4 * s, 6);
      expect(get('b').rotation).toBe(rot);
    });
    it('back to back at ' + rot, () => {
      setup(rot);
      expect(alignPair('back')).toBe(true);
      expect(get('b').x).toBeCloseTo(5 - 0.9 * s, 6);
      expect(get('b').y).toBeCloseTo(5 + 0.9 * c, 6);
      expect(get('b').rotation).toBe(rot + 180);
    });
  }
  it('wall shelves back to back go spine to spine (behind the anchor), even when the second starts in front', () => {
    useProject.getState().newBlank();
    const sh = (id: string, y: number) => makeObject('shelf', 5, y, { id, rotation: 0, width: 1.2, depth: 0.45, locked: false });
    useProject.getState().editLayout((l) => ({ ...l, objects: [sh('a', 5), sh('b', 8)] })); // b is in front (+y) of a
    useEditor.setState({ selection: { kind: 'object', ids: ['a', 'b'] } });
    expect(alignPair('back')).toBe(true);
    expect(get('b').y).toBeCloseTo(5 - 0.45, 6); // behind a: a's back is local -y
    expect(get('b').rotation).toBe(180);
  });
  it('rotation stays within 0-360', () => {
    setup(270);
    alignPair('back');
    expect(get('b').rotation).toBe(90);
  });
  it('first selected is the anchor', () => {
    setup(0);
    useEditor.setState({ selection: { kind: 'object', ids: ['b', 'a'] } });
    alignPair('side');
    expect(get('b').x).toBe(9);
    expect(Math.abs(get('a').x - 9)).toBeCloseTo(2.4, 6);
  });
  it('refuses a locked second, a mixed pair or a wrong count', () => {
    setup(0, { locked: true });
    expect(alignPair('side')).toBe(false);
    expect(get('b').x).toBe(9);
    setup(0);
    useEditor.setState({ selection: { kind: 'object', ids: ['a'] } });
    expect(alignPair('side')).toBe(false);
  });
});

describe('setGondolaSize / setFinish', () => {
  it('one undo step each, locked items skipped', () => {
    setup(0);
    useProject.getState().editLayout((l) => ({ ...l, objects: l.objects.map((o) => (o.id === 'b' ? { ...o, locked: true } : o)) }));
    const past = useProject.getState().past.length;
    setGondolaSize(['a', 'b'], 'S');
    expect([get('a').width, get('a').depth, get('a').height]).toEqual([1.2, 0.6, 1.2]);
    expect(get('b').width).toBe(2.4);
    setFinish(['a', 'b'], 'graphite');
    expect(get('a').finish).toBe('graphite');
    expect(get('b').finish).toBeUndefined();
    expect(useProject.getState().past.length).toBe(past + 2);
  });
});
