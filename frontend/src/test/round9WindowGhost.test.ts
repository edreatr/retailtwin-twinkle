import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { BoxGeometry, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { placeObject } from '../editor/actions';
import { followPlaceRotation, ghostObject, pointerPlan, useDraw3D } from '../editor/Draw3D';
import { ghostHole, ghostKey, wallParts } from '../editor/Scene3D';
import { makeObject } from '../domain/sample';
import type { FloorPlanObject } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const fsMod = 'node:fs';
const src: string = (await import(/* @vite-ignore */ fsMod)).readFileSync(new URL('../editor/Scene3D.tsx', import.meta.url), 'utf8');

const fp = () => useProject.getState().project.floorPlan;
// a 6 m wall along x at plan y = 4 (x 2..8), 0.2 m thick, 3.2 m high; a second wall along y at x = 1
const WALL = makeObject('wall', 5, 4, { id: 'w1', width: 6, depth: 0.2, height: 3.2, rotation: 0 });
const WALL2 = makeObject('wall', 1, 8, { id: 'w2', width: 4, depth: 0.2, height: 3.2, rotation: 90 });
const pick = (o: FloorPlanObject) => ({ kind: o.kind, x: o.x, y: o.y, rotation: o.rotation, width: o.width, depth: o.depth, height: o.height });
const ghost = (kind: 'window' | 'door', raw = { x: 5.3, y: 4.1 }) => ghostObject(kind, raw, fp(), true, useEditor.getState().gondolaPick);

beforeEach(() => {
  useProject.getState().newBlank();
  useProject.getState().editLayout((l) => ({ ...l, objects: [WALL, WALL2] }));
  useEditor.setState({ tool: 'window', snap: true, selection: { kind: 'object', ids: [] } });
  useDraw3D.setState({ ghost: null });
});

describe('T1 window ghost cuts a preview hole in the hovered wall (A1–A4)', () => {
  it('the ghost equals what the click adds (A2)', () => {
    const g = ghost('window');
    placeObject('window', { x: 5.3, y: 4.1 });
    expect(pick(g)).toEqual(pick(fp().objects.at(-1)!));
    expect([g.y, g.rotation]).toEqual([4, 0]); // snapped into the wall
  });

  it('only the wall the window ghost is on gets a key; doors and no ghost give none', () => {
    const g = ghost('window');
    useDraw3D.setState({ ghost: g });
    const k = ghostKey(WALL)(useDraw3D.getState());
    expect(k).toBe(`${g.x},${g.y},${g.rotation},${g.width},${g.height}`);
    expect(ghostKey(WALL2)(useDraw3D.getState())).toBeNull();
    useDraw3D.setState({ ghost: ghost('door') });
    expect(ghostKey(WALL)(useDraw3D.getState())).toBeNull();
    useDraw3D.setState({ ghost: null });
    expect(ghostKey(WALL)(useDraw3D.getState())).toBeNull();
  });

  it('the hovered wall\'s parts have the hole at the ghost; the hole is sill to head', () => {
    const g = ghost('window');
    const h = ghostHole(WALL, g)!;
    const along = g.x - WALL.x;
    expect(h.a).toBeCloseTo(along - g.width / 2);
    expect(h.b).toBeCloseTo(along + g.width / 2);
    expect([h.y0, h.y1]).toEqual([0.9, 0.9 + g.height]);
    const parts = wallParts(WALL, [g]);
    // nothing solid covers the hole's middle between sill and head
    const mid = { u: (h.a + h.b) / 2, y: (h.y0 + h.y1) / 2 };
    expect(parts.some((p) => p.a < mid.u && p.b > mid.u && p.y0 < mid.y && p.y1 > mid.y)).toBe(false);
    expect(parts.some((p) => p.a < mid.u && p.b > mid.u && p.y1 <= h.y0)).toBe(true); // the sill part
    expect(ghostHole(WALL2, g)).toBeNull();
    expect(ghostHole(WALL, ghost('door'))).toBeNull();
  });

  it('other walls are unaffected: their parts are exactly as without a ghost', () => {
    const g = ghost('window');
    expect(wallParts(WALL2, [g])).toEqual(wallParts(WALL2, []));
  });

  it('the hole has an invisible filler tagged wall (not occ), so pointerPlan still hits the wall through the hole', () => {
    expect(src).toMatch(/visible=\{false\}\s+userData=\{\{ wall: true \}\}/);
    const g = ghost('window');
    const h = ghostHole(WALL, g)!;
    const filler = new Mesh(new BoxGeometry(h.b - h.a, h.y1 - h.y0, WALL.depth), new MeshBasicMaterial());
    filler.position.set(WALL.x + (h.a + h.b) / 2, (h.y0 + h.y1) / 2, WALL.y);
    filler.visible = false;
    filler.userData = { wall: true };
    filler.updateMatrixWorld();
    const c = new Raycaster();
    c.ray.origin.set(g.x, 1.5, 20);
    c.ray.direction.copy(new Vector3(g.x, 1.5, 4).sub(c.ray.origin).normalize());
    const p = pointerPlan(c, [filler])!;
    expect(p.onWall).toBe(true);
    expect(p.y).toBeCloseTo(4.1);
  });

  it('StoreScene does not subscribe to the ghost (only WallMesh does)', () => {
    const scene = src.slice(src.indexOf('export const StoreScene'), src.indexOf('function PlaceGhost'));
    expect(scene).not.toMatch(/useDraw3D/);
    const wall = src.slice(src.indexOf('function WallMesh'), src.indexOf('export const StoreScene'));
    expect(wall).toMatch(/useDraw3D\(ghostKey\(o\)\)/);
  });
});

describe('T3 ghost part: the place angle turns the ghost with no mouse move (B6)', () => {
  it('after setPlaceRotation(45) the ghost rotation is 45, at the last pointer point, without a pointer event', () => {
    useEditor.getState().setTool('shelf');
    let last: { x: number; y: number } | null = { x: 3, y: 7 };
    const off = followPlaceRotation('shelf', () => last);
    useEditor.getState().setPlaceRotation(45);
    const g = useDraw3D.getState().ghost!;
    expect(g.rotation).toBe(45);
    expect(pick(g)).toEqual(pick(ghostObject('shelf', { x: 3, y: 7 }, fp(), true, useEditor.getState().gondolaPick)));
    last = null; // the pointer left the canvas: nothing to redraw
    useDraw3D.setState({ ghost: null });
    useEditor.getState().setPlaceRotation(90);
    expect(useDraw3D.getState().ghost).toBeNull();
    off();
    last = { x: 3, y: 7 };
    useEditor.getState().setPlaceRotation(135);
    expect(useDraw3D.getState().ghost).toBeNull(); // unsubscribed with the tool
  });

  it('the 3D ghost turns like the placed object: PlaceGhost uses -rad(rotation), as RenderObject', () => {
    const ghostSrc = src.slice(src.indexOf('function PlaceGhost'), src.indexOf('function CameraRig'));
    expect(ghostSrc).toMatch(/rotation=\{\[0, -rad\(o\.rotation\), 0\]\}/);
  });

  it('DrawTool3D wires it to the last raw point under the place tools', async () => {
    const draw: string = (await import(/* @vite-ignore */ fsMod)).readFileSync(new URL('../editor/Draw3D.tsx', import.meta.url), 'utf8');
    expect(draw).toMatch(/followPlaceRotation\(tool as ObjectKind, \(\) => last\)/);
  });
});
