import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { endWallChain, useWallChain } from '../editor/actions';
import { wallDown, wallPreview, wallUp } from '../editor/Draw3D';
import { makeObject } from '../domain/sample';
import { handleEditorKey } from '../pages/EditorPage';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const walls = () => useProject.getState().project.floorPlan.objects.filter((o) => o.kind === 'wall');
const esc = () => handleEditorKey({ key: 'Escape', target: null, preventDefault() {} } as never);
const O = { radiusM: 0.2 };
/** A 3D click: press and release at the same floor point. */
const click = (x: number, y: number) => {
  wallDown({ x, y }, O);
  return wallUp({ x, y }, O);
};

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'wall', snap: true });
  endWallChain();
});

describe('T5 walls in 3D: same gestures and rules as 2D (D1)', () => {
  it('click (0,0), (4,0), (4,3), Esc: 2 walls, 2 undo steps, Wall tool kept', () => {
    click(0, 0);
    click(4, 0);
    click(4, 3);
    esc();
    expect(walls()).toHaveLength(2);
    expect(useProject.getState().past.length).toBe(2);
    expect(useEditor.getState().tool).toBe('wall');
    expect(useWallChain.getState().last).toBeNull();
  });

  it('clicking the first point closes the room', () => {
    [[0, 0], [4, 0], [4, 3], [0, 3]].forEach(([x, y]) => click(x, y));
    expect(click(0.05, 0.05)).toBe('closed');
    expect(walls()).toHaveLength(4);
  });

  it('a press-drag makes one wall and opens no chain', () => {
    wallDown({ x: 1, y: 1 }, O);
    expect(wallUp({ x: 6, y: 1.1 }, O)).toBe('wall'); // straight-line assist: horizontal
    expect(walls()).toHaveLength(1);
    expect(walls()[0].width).toBeCloseTo(5);
    expect(walls()[0].y).toBeCloseTo(1);
    expect(useWallChain.getState().last).toBeNull();
  });

  it('under 0.3 m makes no wall', () => {
    click(0, 0);
    click(0.2, 0);
    expect(walls()).toHaveLength(0);
    endWallChain();
    wallDown({ x: 5, y: 5 }, O);
    wallUp({ x: 5.2, y: 5 }, O);
    expect(walls()).toHaveLength(0);
  });

  it('the preview follows the chain, snaps like 2D and reports the snap kind for the marker (D2)', () => {
    useProject.getState().editLayout((l) => ({ ...l, objects: [makeObject('wall', 3, 0, { id: 'w', width: 6, depth: 0.2, rotation: 0 })] }));
    expect(wallPreview({ x: 6.05, y: 0.04 }, O).snap).toMatchObject({ kind: 'end', pt: { x: 6, y: 0 } }); // a wall end
    expect(wallPreview({ x: 2.53, y: 0.12 }, O).snap).toMatchObject({ kind: 'line', pt: { x: 2.53, y: 0 } }); // centreline
    expect(wallPreview({ x: 2.53, y: 2.12 }, O).seg).toBeNull(); // no chain: marker only
    click(6, 0); // starts on the wall end
    const pv = wallPreview({ x: 6.02, y: 3.04 }, O);
    expect(pv.seg).toEqual({ a: { x: 6, y: 0 }, b: { x: 6, y: 3 } }); // assist makes it vertical, grid snaps it
    useEditor.setState({ snap: false });
    expect(wallPreview({ x: 6.05, y: 0.04 }, O).snap).toEqual({ kind: 'none', pt: { x: 6.05, y: 0.04 } });
  });
});
