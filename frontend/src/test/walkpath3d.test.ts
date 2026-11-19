import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { planFromImport } from '../domain/importers';
import { tileMapFor } from '../domain/tiles';
import { addPath, movePathNode } from '../editor/actions';
import { draftPoints, isWalkClick, previewNode, segmentStrips, tintData, walkClick } from '../editor/Walkpath3D';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import A102 from './fixtures/A102.import.json';

const fp = () => useProject.getState().project.floorPlan;
const ed = () => useEditor.getState();
const path = (id: string) => fp().walkpaths.find((w) => w.id === id)!;

beforeEach(() => {
  useProject.getState().replaceFloorPlan(planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!);
  useEditor.setState({ tool: 'walkpath', view: '3d', snap: true, draftPath: [], extendPathId: null, pathMode: 'preferred', selection: { kind: 'object', ids: [] }, hoverIds: [] });
});

describe('click vs orbit (C2)', () => {
  it('4 px or less is a click, more is an orbit', () => {
    expect(isWalkClick(0, 0)).toBe(true);
    expect(isWalkClick(3, 0)).toBe(true);
    expect(isWalkClick(0, 4)).toBe(true);
    expect(isWalkClick(5, 0)).toBe(false);
    expect(isWalkClick(10, 0)).toBe(false);
  });
});

describe('walkClick (C1, C3, G2)', () => {
  it('adds tile centres; a second click on the last tile finishes and switches to Select', () => {
    expect(walkClick({ x: 1.1, y: 12.4 })).toBe('added');
    expect(walkClick({ x: 4.4, y: 12.1 })).toBe('added');
    expect(ed().draftPath).toEqual([{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }]);
    expect(walkClick({ x: 4.3, y: 12.4 })).toBe('repeat');
    expect(ed().tool).toBe('select');
    expect(ed().view).toBe('3d');
    expect(path(ed().selection.ids[0]).nodes).toEqual([{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }]);
  });

  it('a gondola tile is refused in Preferred and picked in Blocked', () => {
    expect(walkClick({ x: 10.1, y: 5.4 })).toBe('refused');
    useEditor.setState({ pathMode: 'blocked' });
    expect(walkClick({ x: 10.1, y: 5.4 })).toBe('added');
    expect(ed().draftPath).toEqual([{ x: 10.25, y: 5.25 }]);
  });

  it('extending continues from the path end in 3D', () => {
    addPath({ id: 'p', name: 'P', mode: 'preferred', nodes: [{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }], width: 1.6 });
    ed().startExtend('p');
    walkClick({ x: 4.4, y: 9.6 });
    expect(draftPoints(ed().draftPath, path('p'), { x: 6.25, y: 9.75 })).toEqual([{ x: 4.25, y: 12.25 }, { x: 4.25, y: 9.75 }, { x: 6.25, y: 9.75 }]);
    walkClick({ x: 4.4, y: 9.6 });
    expect(ed().tool).toBe('select');
    expect(path('p').nodes).toEqual([{ x: 1.25, y: 12.25 }, { x: 4.25, y: 12.25 }, { x: 4.25, y: 9.75 }]);
  });
});

describe('tint texture', () => {
  it('one RGBA texel per tile, red where occupied, rows flipped for the floor plane', () => {
    const m = tileMapFor(fp());
    const d = tintData(m);
    expect(d.length).toBe(m.cols * m.rows * 4);
    const occ = m.state.indexOf(1);
    const free = m.state.indexOf(0);
    const texel = (k: number) => {
      const i = k % m.cols;
      const j = Math.floor(k / m.cols);
      const o = ((m.rows - 1 - j) * m.cols + i) * 4;
      return [...d.slice(o, o + 4)];
    };
    expect(texel(occ)[3]).toBeGreaterThan(0);
    expect(texel(occ)[0]).toBeGreaterThan(150);
    expect(texel(free)[3]).toBe(0);
    expect(d.filter((_, k) => k % 4 === 3 && d[k] > 0).length).toBe(m.state.filter((s) => s === 1).length);
  });
});

describe('segment hit strips', () => {
  it('one strip per segment at its midpoint, along its direction', () => {
    const s = segmentStrips([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]);
    expect(s).toHaveLength(2);
    expect(s[0]).toEqual({ x: 2, y: 0, len: 4, angle: 0 });
    expect(s[1].x).toBe(4);
    expect(s[1].y).toBe(1.5);
    expect(s[1].len).toBe(3);
    expect(s[1].angle).toBeCloseTo(Math.PI / 2);
  });
});

describe('handle drag: preview then commit (C4, C6)', () => {
  beforeEach(() => addPath({ id: 'p', name: 'P', mode: 'preferred', nodes: [{ x: 1.1, y: 12.3 }, { x: 4.25, y: 12.25 }], width: 1.6 }));

  it('previews the tile centre; the drop is one undo step', () => {
    expect(previewNode('p', { x: 2.6, y: 9.9 })).toEqual({ p: { x: 2.75, y: 9.75 }, ok: true });
    const n = useProject.getState().past.length;
    expect(movePathNode('p', 1, { x: 2.6, y: 9.9 })).toBe(true);
    expect(useProject.getState().past.length).toBe(n + 1);
    expect(path('p').nodes).toEqual([{ x: 1.1, y: 12.3 }, { x: 2.75, y: 9.75 }]); // the off-tile point stays
    useProject.getState().undo();
    expect(path('p').nodes[1]).toEqual({ x: 4.25, y: 12.25 });
  });

  it('an occupied tile previews as refused and the drop changes nothing', () => {
    expect(previewNode('p', { x: 10.1, y: 5.4 }).ok).toBe(false);
    const n = useProject.getState().past.length;
    expect(movePathNode('p', 1, { x: 10.1, y: 5.4 })).toBe(false);
    expect(useProject.getState().past.length).toBe(n);
    expect(path('p').nodes[1]).toEqual({ x: 4.25, y: 12.25 });
  });
});
