import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { planFromImport } from '../domain/importers';
import type { Walkpath } from '../domain/types';
import { patchObjects, resizeObjects, selectKind } from '../editor/actions';
import { commonValue, pathWarns, typeRows } from '../editor/Inspector';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import A102 from './fixtures/A102.import.json';

const fp = () => useProject.getState().project.floorPlan;
const gondolas = () => fp().objects.filter((o) => o.kind === 'gondola');

beforeEach(() => {
  useProject.getState().replaceFloorPlan(planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!);
  useEditor.setState({ selection: { kind: 'object', ids: [] } });
});

describe('type panel (T6)', () => {
  it('commonValue is the shared value or null for Mixed', () => {
    const g = gondolas();
    expect(g.length).toBeGreaterThan(1);
    expect(commonValue(g, 'height')).toBe(g[0].height);
    expect(commonValue([g[0], { ...g[1], height: g[0].height + 1 }], 'height')).toBeNull();
  });
  it('rows carry zone, size and which rows are editable', () => {
    const g = gondolas();
    patchObjects([g[0].id], { locked: true });
    const rows = typeRows(gondolas(), fp().zones);
    expect(rows[0].editable).toBe(false);
    expect(rows[1].editable).toBe(true);
    expect(rows[1].size).toMatch(/^\d+\.\d × \d+\.\d × \d+\.\d$/);
    expect(typeof rows[1].zone).toBe('string');
  });
  it('shared height skips locked items and one undo restores', () => {
    const g = gondolas();
    const before = g.map((o) => o.height);
    patchObjects([g[0].id], { locked: true });
    selectKind('gondola');
    const ids = useEditor.getState().selection.ids;
    const r = resizeObjects(ids, { height: 1.2 });
    expect(r).toEqual({ changed: g.length - 1, skipped: 1 });
    expect(gondolas().filter((o) => o.height === 1.2)).toHaveLength(g.length - 1);
    useProject.getState().undo();
    expect(gondolas().map((o) => o.height)).toEqual(before);
  });
  it('inline X edit moves an unlocked item', () => {
    const o = gondolas()[0];
    patchObjects([o.id], { x: o.x + 1 });
    expect(gondolas()[0].x).toBe(o.x + 1);
  });
});

describe('path warning (D1)', () => {
  const W = (mode: Walkpath['mode']): Walkpath => ({ id: 'p', name: 'P', mode, nodes: [{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }], width: 1.6 });
  it('warns for preferred/restricted off doors, never blocked', () => {
    expect(pathWarns(W('preferred'), fp())).toBe(true);
    expect(pathWarns(W('restricted'), fp())).toBe(true);
    expect(pathWarns(W('blocked'), fp())).toBe(false);
  });
});
