import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { moveObjects } from '../editor/actions';
import { canDrag3D, dragDelta, dragIds, isPlaceTool3D, movedObjects } from '../editor/Drag3D';
import { findInvalidObjectIds } from '../domain/geometry';
import { makeObject } from '../domain/sample';
import type { FloorPlanObject } from '../domain/types';
import { useProject } from '../store/projectStore';

const obj = (id: string, kind: FloorPlanObject['kind'], x: number, y: number, locked = false) => makeObject(kind, x, y, { id, locked });
const g1 = obj('g1', 'gondola', 3, 3);
const g2 = obj('g2', 'gondola', 6, 3);
const t1 = obj('t1', 'table', 9, 3);
const p1 = obj('p1', 'pillar', 12, 3, true);
const lockedShelf = obj('s1', 'shelf', 3, 8, true);
const all = [g1, g2, t1, p1, lockedShelf];

describe('canDrag3D / isPlaceTool3D (PLAN-3 decision 5)', () => {
  it('drags unlocked merch with Select or Move only', () => {
    for (const k of ['shelf', 'gondola', 'fixture', 'table', 'counter'] as const) expect(canDrag3D({ kind: k, locked: false }, 'select')).toBe(true);
    expect(canDrag3D({ kind: 'gondola', locked: false }, 'move')).toBe(true);
    expect(canDrag3D({ kind: 'gondola', locked: false }, 'wall')).toBe(false);
    expect(canDrag3D({ kind: 'gondola', locked: true }, 'select')).toBe(false);
  });

  it('never drags architecture', () => {
    for (const k of ['wall', 'pillar', 'door', 'entrance', 'exit', 'window'] as const) expect(canDrag3D({ kind: k, locked: false }, 'select')).toBe(false);
  });

  it('places merch and, since PLAN-8 decision 5 / G9, pillars and openings too; never the other tools', () => {
    expect(['shelf', 'gondola', 'fixture', 'pillar', 'window', 'door', 'entrance', 'exit'].every((t) => isPlaceTool3D(t as never))).toBe(true);
    for (const t of ['select', 'move', 'pan', 'measure', 'wall', 'zone', 'walkpath'] as const) expect(isPlaceTool3D(t)).toBe(false);
  });
});

describe('dragIds', () => {
  it('an unselected object drags alone', () => {
    expect(dragIds(g1, { kind: 'object', ids: ['g2', 't1'] }, all)).toEqual(['g1']);
    expect(dragIds(g1, { kind: 'zone', ids: ['g1'] }, all)).toEqual(['g1']);
  });

  it('a selected object drags the selected unlocked merch', () => {
    expect(dragIds(g1, { kind: 'object', ids: ['g1', 'g2', 't1', 'p1', 's1'] }, all)).toEqual(['g1', 'g2', 't1']);
  });
});

describe('dragDelta', () => {
  const anchor = { x: 3, y: 3 };
  const offset = { x: 0.25, y: -0.4 }; // grabbed 0.25 m left of / 0.4 m below the centre

  it('snap on: the centre lands on the 0.1 m grid, keeping the grab offset', () => {
    const d = dragDelta(anchor, offset, { x: 4.03, y: 5.47 }, true);
    expect(anchor.x + d.x).toBeCloseTo(4.3); // 4.03 + 0.25 = 4.28
    expect(anchor.y + d.y).toBeCloseTo(5.1); // 5.47 - 0.4 = 5.07
  });

  it('snap off: follows the floor point exactly', () => {
    const d = dragDelta(anchor, offset, { x: 4.03, y: 5.47 }, false);
    expect(d.x).toBeCloseTo(1.28);
    expect(d.y).toBeCloseTo(2.07);
  });

  it('no movement at the grab point', () => {
    const d = dragDelta(anchor, offset, { x: anchor.x - offset.x, y: anchor.y - offset.y }, true);
    expect(d.x).toBeCloseTo(0);
    expect(d.y).toBeCloseTo(0);
  });
});

describe('movedObjects + findInvalidObjectIds (the red preview outline)', () => {
  it('flags the overlap in the preview without touching the inputs', () => {
    const before = JSON.stringify(all);
    expect(findInvalidObjectIds(all, 20, 15).size).toBe(0);
    const preview = movedObjects(all, new Set(['g1']), 3, 0); // g1 onto g2
    expect(JSON.stringify(all)).toBe(before);
    expect(preview.find((o) => o.id === 'g1')!.x).toBe(6);
    expect(preview.find((o) => o.id === 'g2')).toBe(g2); // untouched objects keep their identity
    expect([...findInvalidObjectIds(preview, 20, 15)].sort()).toEqual(['g1', 'g2']);
    expect(findInvalidObjectIds(all, 20, 15).size).toBe(0);
  });

  it('flags a drag outside the plan', () => {
    expect([...findInvalidObjectIds(movedObjects(all, new Set(['t1']), 30, 0), 20, 15)]).toEqual(['t1']);
  });
});

describe('a multi-selection drop is ONE undo step', () => {
  beforeEach(() => useProject.getState().loadSample());

  it('dragIds → moveObjects moves them all; one undo puts them all back', () => {
    const fp = () => useProject.getState().project.floorPlan;
    const merch = fp().objects.filter((o) => canDrag3D(o, 'select')).slice(0, 3);
    const locked = fp().objects.find((o) => o.locked)!;
    const ids = dragIds(merch[0], { kind: 'object', ids: [...merch.map((o) => o.id), locked.id] }, fp().objects);
    expect(ids).toEqual(merch.map((o) => o.id));
    const h = useProject.getState().past.length;
    moveObjects(ids, 0.5, 0.5);
    expect(useProject.getState().past.length).toBe(h + 1);
    for (const o of merch) expect(fp().objects.find((x) => x.id === o.id)!.x).toBeCloseTo(o.x + 0.5);
    useProject.getState().undo();
    for (const o of merch) expect(fp().objects.find((x) => x.id === o.id)).toMatchObject({ x: o.x, y: o.y });
  });
});
