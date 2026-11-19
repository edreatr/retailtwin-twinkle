import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { catalogueGroups } from '../domain/catalogue';
import { planFromImport } from '../domain/importers';
import { placeObject, selectKind } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import A102 from './fixtures/A102.import.json';

const fp = () => useProject.getState().project.floorPlan;
const count = (kind: string) => catalogueGroups(fp().objects).flatMap((g) => g.kinds).find((k) => k.kind === kind)?.items.length ?? 0;

beforeEach(() => {
  useProject.getState().replaceFloorPlan(planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!);
  useEditor.setState({ tool: 'select', selection: { kind: 'object', ids: [] }, hoverIds: [] });
});

describe('catalogue (T5)', () => {
  it('groups Architecture then Fixtures', () => {
    expect(catalogueGroups(fp().objects).map((g) => g.group)).toEqual(['Architecture', 'Fixtures']);
  });
  it('clicking a kind selects all of it and leaves the tool alone', () => {
    selectKind('gondola');
    expect(useEditor.getState().selection.ids.sort()).toEqual(fp().objects.filter((o) => o.kind === 'gondola').map((o) => o.id).sort());
    expect(useEditor.getState().tool).toBe('select');
  });
  it('hover ids are set and cleared through the store', () => {
    useEditor.getState().setHoverIds(['a', 'b']);
    expect(useEditor.getState().hoverIds).toEqual(['a', 'b']);
    useEditor.getState().setHoverIds([]);
    expect(useEditor.getState().hoverIds).toEqual([]);
  });
  it('adding a gondola updates the count', () => {
    const n = count('gondola');
    placeObject('gondola', { x: 14, y: 3 });
    expect(count('gondola')).toBe(n + 1);
  });
});
