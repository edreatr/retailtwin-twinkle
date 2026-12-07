import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { catalogueGroups, sameKind } from '../domain/catalogue';
import { planFromImport } from '../domain/importers';
import type { Walkpath } from '../domain/types';
import { addDraftPoint, addPath, finishWalkpath, insertPathNodeAt, movePathNode, resizeObjects, selectKind } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import A102 from './fixtures/A102.import.json';
import expected from '../../../fixtures/test_pack/A102_existing_fixtures.expected.json';
import store24 from '../../../fixtures/store_24x16/expected.json';

const fp = () => useProject.getState().project.floorPlan;
const path = (id: string) => fp().walkpaths.find((w) => w.id === id)!;
const ed = () => useEditor.getState();
const P = (nodes = [{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }], mode: Walkpath['mode'] = 'preferred'): Walkpath => ({ id: 'p', name: 'P', mode, nodes, width: 1.6 });

beforeEach(() => {
  useProject.getState().replaceFloorPlan(planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!);
  useEditor.setState({ tool: 'walkpath', view: '2d', snap: true, draftPath: [], extendPathId: null, pathMode: 'preferred', selection: { kind: 'object', ids: [] }, hoverIds: [] });
});

describe('drafting (PLAN-5 §2.2)', () => {
  it('a click adds the tile centre; an occupied tile is refused unless Blocked; a repeat on the last tile is reported', () => {
    expect(addDraftPoint({ x: 1.1, y: 12.4 })).toBe('added');
    expect(addDraftPoint({ x: 10.1, y: 5.4 })).toBe('refused'); // gondola
    expect(addDraftPoint({ x: 4.4, y: 12.1 })).toBe('added');
    expect(addDraftPoint({ x: 4.3, y: 12.4 })).toBe('repeat');
    expect(ed().draftPath).toEqual([{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }]);
    useEditor.setState({ pathMode: 'blocked' });
    expect(addDraftPoint({ x: 10.1, y: 5.4 })).toBe('added');
  });

  it('snap off: the exact point, still refusing occupied tiles', () => {
    useEditor.setState({ snap: false });
    expect(addDraftPoint({ x: 1.1, y: 12.4 })).toBe('added');
    expect(addDraftPoint({ x: 10.1, y: 5.4 })).toBe('refused');
    expect(ed().draftPath).toEqual([{ x: 1.1, y: 12.4 }]);
  });

  it('repeat when extending compares with the path end', () => {
    addPath(P());
    ed().startExtend('p');
    expect(addDraftPoint({ x: 4.4, y: 12.4 })).toBe('repeat');
  });

  it('finishWalkpath commits the draft and switches to Select (R2)', () => {
    addDraftPoint({ x: 1.1, y: 12.4 });
    addDraftPoint({ x: 4.4, y: 12.1 });
    finishWalkpath();
    expect(ed().tool).toBe('select');
    expect(ed().selection.kind).toBe('path');
    expect(path(ed().selection.ids[0]).nodes).toEqual([{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }]);
  });
});

describe('node edits', () => {
  beforeEach(() => addPath(P()));

  it('movePathNode lands on a tile centre as one undo step; refuses an occupied tile', () => {
    const n = useProject.getState().past.length;
    expect(movePathNode('p', 1, { x: 2.6, y: 9.9 })).toBe(true);
    expect(path('p').nodes[1]).toEqual({ x: 2.75, y: 9.75 });
    expect(useProject.getState().past.length).toBe(n + 1);
    expect(movePathNode('p', 1, { x: 10.1, y: 5.4 })).toBe(false);
    expect(path('p').nodes[1]).toEqual({ x: 2.75, y: 9.75 });
    useProject.getState().undo();
    expect(path('p').nodes[1]).toEqual({ x: 4.25, y: 12.25 });
  });

  it('a Blocked path node may go onto an occupied tile', () => {
    useProject.getState().editLayout((l) => ({ ...l, walkpaths: l.walkpaths.map((w) => ({ ...w, mode: 'blocked' as const })) }));
    expect(movePathNode('p', 1, { x: 10.1, y: 5.4 })).toBe(true);
  });

  it('insertPathNodeAt puts the nearest pickable tile centre on the nearest segment', () => {
    insertPathNodeAt('p', { x: 2.6, y: 12.3 });
    expect(path('p').nodes).toEqual([{ x: 1.25, y: 12.25 }, { x: 2.75, y: 12.25 }, { x: 4.25, y: 12.25 }]);
  });

  it('an off-tile imported point stays put until it is moved', () => {
    addPath({ ...P([{ x: 1.1, y: 1.1 }, { x: 3.33, y: 1.1 }]), id: 'q' });
    movePathNode('q', 1, { x: 3.6, y: 1.2 });
    expect(path('q').nodes).toEqual([{ x: 1.1, y: 1.1 }, { x: 3.75, y: 1.25 }]);
  });
});

describe('store', () => {
  it('startExtend keeps the current view (C5)', () => {
    addPath(P());
    useEditor.setState({ view: '3d', tool: 'select' });
    ed().startExtend('p');
    expect(ed()).toMatchObject({ view: '3d', tool: 'walkpath', extendPathId: 'p' });
  });

  it('hoverIds holds several ids; setHover keeps working for one', () => {
    ed().setHoverIds(['a', 'b', 'c']);
    expect(ed().hoverIds).toEqual(['a', 'b', 'c']);
    ed().setHover('x');
    expect(ed().hoverIds).toEqual(['x']);
    ed().setHover(null);
    expect(ed().hoverIds).toEqual([]);
  });
});

describe('catalogue data and type edits', () => {
  it('per-kind counts on A102 match expected.json; groups Architecture then Fixtures; zero kinds hidden', () => {
    const g = catalogueGroups(fp().objects);
    expect(g.map((x) => x.group)).toEqual(['Architecture', 'Fixtures']);
    const count = Object.fromEntries(g.flatMap((x) => x.kinds.map((k) => [k.kind, k.items.length])));
    // The drawing's exit opens as a second entrance & exit (the door types are entrance & exit and staff door).
    expect(count).toEqual({ wall: expected.walls, entrance: 2, window: expected.windows, pillar: expected.pillars, ...expected.fixtures });
    expect(count.door).toBeUndefined();
  });

  it('counts on the sample store match store_24x16 expected.json', () => {
    useProject.getState().loadSample();
    const items = catalogueGroups(fp().objects).flatMap((x) => x.kinds);
    const n = (k: string) => items.find((i) => i.kind === k)?.items.length ?? 0;
    expect(n('wall')).toBe(store24.walls);
    expect(n('pillar')).toBe(store24.pillars);
    expect(n('window')).toBe(store24.windows);
    expect(['shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout'].reduce((s, k) => s + n(k), 0)).toBe(store24.fixturesTotal); // the checkout is furniture too, not merchandise
  });

  it('selectKind selects every item of a kind; sameKind', () => {
    selectKind('gondola');
    expect(ed().selection).toEqual({ kind: 'object', ids: fp().objects.filter((o) => o.kind === 'gondola').map((o) => o.id) });
    const objs = fp().objects;
    expect(sameKind(objs.filter((o) => o.kind === 'pillar'))).toBe('pillar');
    expect(sameKind(objs.filter((o) => o.kind === 'pillar').slice(0, 1))).toBeNull();
    expect(sameKind(objs.slice(0, 5))).toBeNull();
  });

  it('resizeObjects: 6 gondolas, 1 locked: 5 change, 1 skipped, one undo restores all', () => {
    const g = fp().objects.filter((o) => o.kind === 'gondola');
    useProject.getState().editLayout((l) => ({ ...l, objects: l.objects.map((o) => (o.id === g[0].id ? { ...o, locked: true } : o)) }));
    const n = useProject.getState().past.length;
    expect(resizeObjects(g.map((o) => o.id), { height: 2.2 })).toEqual({ changed: 5, skipped: 1 });
    const after = fp().objects.filter((o) => o.kind === 'gondola');
    expect(after.filter((o) => o.height === 2.2)).toHaveLength(5);
    expect(after.find((o) => o.id === g[0].id)!.height).toBe(g[0].height);
    expect(useProject.getState().past.length).toBe(n + 1);
    useProject.getState().undo();
    expect(fp().objects.filter((o) => o.kind === 'gondola').map((o) => o.height)).toEqual(g.map((o) => o.height));
  });
});
