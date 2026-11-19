import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { planFromImport } from '../domain/importers';
import { tileMapFor } from '../domain/tiles';
import { addDraftPoint, finishWalkpath, movePathNode } from '../editor/actions';
import { tileLineRange, tilesVisible, tintPixels } from '../editor/tileOverlay';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import A102 from './fixtures/A102.import.json';

const fp = () => useProject.getState().project.floorPlan;

beforeEach(() => {
  useProject.getState().replaceFloorPlan(planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!);
  useEditor.setState({ tool: 'walkpath', view: '2d', snap: true, draftPath: [], extendPathId: null, pathMode: 'preferred' });
});

describe('2D tile overlay helpers', () => {
  it('tint paints only occupied tiles, red and translucent', () => {
    const m = tileMapFor(fp());
    const px = tintPixels(m);
    expect(px.length).toBe(m.cols * m.rows * 4);
    let occ = 0;
    for (let k = 0; k < m.state.length; k++) {
      if (m.state[k] === 1) {
        occ++;
        expect([px[k * 4], px[k * 4 + 3]]).toEqual([192, Math.round(0.28 * 255)]);
      } else expect(px[k * 4 + 3]).toBe(0);
    }
    expect(occ).toBeGreaterThan(0);
  });

  it('lines hide when a tile is under 4 px on screen', () => {
    expect(tilesVisible(1)).toBe(true); // 25 px
    expect(tilesVisible(0.2)).toBe(true); // 5 px
    expect(tilesVisible(0.15)).toBe(false); // 3.75 px
  });

  it('line range covers only the visible part of the plan', () => {
    const r = tileLineRange({ x: -80, y: -80, scale: 1 }, { w: 400, h: 400 }, 40, 30); // viewport starts 1.6 m in
    expect(r).toEqual({ i0: 3, i1: 20, j0: 3, j1: 20 });
    const all = tileLineRange({ x: 0, y: 0, scale: 0.15 }, { w: 4000, h: 4000 }, 40, 30);
    expect(all).toEqual({ i0: 0, i1: 40, j0: 0, j1: 30 });
  });
});

describe('2D walkpath flow through the shared actions', () => {
  it('an L-shaped path lands on tile centres and finishes', () => {
    addDraftPoint({ x: 1.1, y: 12.4 });
    addDraftPoint({ x: 4.4, y: 12.1 });
    addDraftPoint({ x: 4.3, y: 11.2 });
    expect(addDraftPoint({ x: 4.3, y: 11.3 })).toBe('repeat');
    finishWalkpath();
    const w = fp().walkpaths[fp().walkpaths.length - 1];
    for (const n of w.nodes) expect([(n.x / 0.5) % 1, (n.y / 0.5) % 1]).toEqual([0.5, 0.5]);
    expect(useEditor.getState().tool).toBe('select');
  });

  it('a refused drag reports false so the circle can reset', () => {
    addDraftPoint({ x: 1.1, y: 12.4 });
    addDraftPoint({ x: 4.4, y: 12.1 });
    finishWalkpath();
    const id = fp().walkpaths[fp().walkpaths.length - 1].id;
    expect(movePathNode(id, 0, { x: 10.1, y: 5.4 })).toBe(false); // gondola, Preferred
  });
});
