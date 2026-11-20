import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { endWallChain, wallClick } from '../editor/actions';
import { pointInBox } from '../domain/geometry';
import { makeObject } from '../domain/sample';
import { snapWallPoint } from '../editor/wallDraw';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const fpWith = (...objs: ReturnType<typeof makeObject>[]) => ({ ...useProject.getState().project.floorPlan, objects: objs });
const wall = (id: string, x: number, y: number, width: number, rotation = 0, over = {}) => makeObject('wall', x, y, { id, width, depth: 0.2, rotation, ...over });
const on = { snap: true, radiusM: 0.3 };

beforeEach(() => {
  useProject.getState().newBlank();
  useEditor.setState({ tool: 'wall' });
  endWallChain();
});

describe('T4 snapWallPoint', () => {
  const w = wall('w', 5, 5, 4); // ends (3,5) (7,5)
  it('end beats line', () => {
    const r = snapWallPoint({ x: 7.1, y: 5.05 }, fpWith(w), on);
    expect(r).toMatchObject({ pt: { x: 7, y: 5 }, kind: 'end', refId: 'w' });
  });
  it('line when away from the ends, nearest point on the centreline', () => {
    const r = snapWallPoint({ x: 5.13, y: 5.2 }, fpWith(w), on);
    expect(r.kind).toBe('line');
    expect(r.pt.x).toBeCloseTo(5.13);
    expect(r.pt.y).toBeCloseTo(5);
  });
  it('rotated wall ends', () => {
    const r = snapWallPoint({ x: 5.05, y: 7.1 }, fpWith(wall('v', 5, 5, 4, 90)), on);
    expect(r.kind).toBe('end');
    expect(r.pt.x).toBeCloseTo(5);
    expect(r.pt.y).toBeCloseTo(7);
  });
  it('nearest end wins', () => {
    const r = snapWallPoint({ x: 7.05, y: 5 }, fpWith(w, wall('x', 8, 5, 2)), on); // ends of x: (7,5) (9,5), both candidates equal point; w first
    expect(r.kind).toBe('end');
    const r2 = snapWallPoint({ x: 3.2, y: 5 }, fpWith(wall('p', 3.3, 5, 0.01), wall('q', 3.12, 5, 0.01)), { snap: true, radiusM: 0.5 });
    expect(r2.refId).toBe('q');
  });
  it('pillar outline when no wall is near', () => {
    const p = makeObject('pillar', 10, 10, { id: 'p', width: 0.6, depth: 0.6, rotation: 0 });
    const r = snapWallPoint({ x: 10.4, y: 10.1 }, fpWith(p), on);
    expect(r).toMatchObject({ kind: 'pillar', refId: 'p' });
    expect(r.pt.x).toBeCloseTo(10.3);
    expect(r.pt.y).toBeCloseTo(10.1);
  });
  it('line beats pillar', () => {
    const p = makeObject('pillar', 5, 5.2, { id: 'p', width: 0.4, depth: 0.4, rotation: 0 });
    expect(snapWallPoint({ x: 5, y: 5.1 }, fpWith(w, p), on).kind).toBe('line');
  });
  it('outside radius is grid; snap off is raw; hidden ignored', () => {
    expect(snapWallPoint({ x: 7.6, y: 5.04 }, fpWith(w), on).kind).toBe('grid');
    expect(snapWallPoint({ x: 7.04, y: 5.04 }, fpWith(w), { snap: false, radiusM: 0.3 })).toEqual({ pt: { x: 7.04, y: 5.04 }, kind: 'none' });
    expect(snapWallPoint({ x: 7.04, y: 5.04 }, fpWith(wall('h', 5, 5, 4, 0, { visible: false })), on).kind).toBe('grid');
  });
  it('2D: 5 screen px from a wall end snaps exactly to it (radiusM as wallOpts computes it)', () => {
    const scale = 1.5;
    const PPM = 40;
    const radiusM = 10 / (scale * PPM);
    const r = snapWallPoint({ x: 7 + 5 / (scale * PPM), y: 5 }, fpWith(w), { snap: true, radiusM });
    expect(r).toMatchObject({ pt: { x: 7, y: 5 }, kind: 'end' });
  });
});

describe('G8 clean corners', () => {
  it('a 4 x 3 room drawn with 4 clicks covers all four outer corners, inner room stays clear', () => {
    [[0, 0], [4, 0], [4, 3], [0, 3], [0, 0]].forEach(([x, y]) => wallClick({ x, y }));
    const ws = useProject.getState().project.floorPlan.objects.filter((o) => o.kind === 'wall');
    expect(ws).toHaveLength(4);
    const covered = (x: number, y: number) => ws.some((o) => pointInBox({ x, y }, o));
    for (const [x, y] of [[-0.05, -0.05], [4.05, -0.05], [4.05, 3.05], [-0.05, 3.05]]) expect(covered(x, y)).toBe(true);
    expect(covered(4.15, -0.05)).toBe(false);
    expect(covered(2, 1.5)).toBe(false);
  });
  it('a lone first wall is not extended', () => {
    wallClick({ x: 0, y: 0 });
    wallClick({ x: 4, y: 0 });
    expect(useProject.getState().project.floorPlan.objects.find((o) => o.kind === 'wall')!.width).toBe(4);
  });
});
