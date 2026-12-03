import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MOUSE, OrthographicCamera, Raycaster, Vector2, Vector3 } from 'three';
import { placeObject } from '../editor/actions';
import { isPlaceTool3D, PLACE_TOOLS_3D } from '../editor/Drag3D';
import { ghostify, ghostObject, isDrawTool3D, onPlan, pointerPlan, snapRadiusM } from '../editor/Draw3D';
import { clickSelect, orbitButtons } from '../editor/Scene3D';
import { makeObject } from '../domain/sample';
import type { FloorPlanObject } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const fp = () => useProject.getState().project.floorPlan;
const pr = useProject.getState;
// a 6 m wall along x at plan y = 4, 0.2 m thick, 3.2 m high
const WALL = makeObject('wall', 5, 4, { id: 'w1', width: 6, depth: 0.2, height: 3.2, rotation: 0 });
const wallMesh = () => {
  const m = new Mesh(new BoxGeometry(6, 3.2, 0.2), new MeshBasicMaterial());
  m.position.set(5, 1.6, 4);
  m.userData.wall = true;
  m.updateMatrixWorld();
  return m;
};
const ray = (from: [number, number, number], to: [number, number, number]) => {
  const c = new Raycaster();
  c.ray.origin.set(...from);
  c.ray.direction.copy(new Vector3(...to).sub(new Vector3(...from)).normalize());
  return c;
};
const pick = (o: FloorPlanObject) => ({ kind: o.kind, x: o.x, y: o.y, rotation: o.rotation, width: o.width, depth: o.depth, height: o.height, finish: o.finish });

beforeEach(() => {
  pr().newBlank();
  pr().editLayout((l) => ({ ...l, objects: [WALL] }));
  useEditor.setState({ tool: 'select', snap: true, selection: { kind: 'object', ids: [] } });
});

describe('T6 place tools in 3D (R5, D3)', () => {
  it('all 8 place tools place in 3D; the Wall tool draws; nothing else does', () => {
    expect([...PLACE_TOOLS_3D].sort()).toEqual(['checkout', 'door', 'entrance', 'gondola', 'pillar', 'shelf', 'table', 'window']); // the Door tool places both door types; Table replaced Fixture
    for (const t of PLACE_TOOLS_3D) expect(isPlaceTool3D(t)).toBe(true);
    expect(isDrawTool3D('wall')).toBe(true);
    for (const t of ['select', 'move', 'pan', 'measure', 'zone', 'walkpath'] as const) expect(isDrawTool3D(t)).toBe(false);
  });

  it('a click on a wall face resolves straight down to the floor at that point (G9); elsewhere the floor plane y = 0', () => {
    const c = ray([5, 10, 20], [5, 1.5, 4.1]); // hits the wall's front face (y = 4.1) at 1.5 m
    const p = pointerPlan(c, [wallMesh()])!;
    expect(p.x).toBeCloseTo(5);
    expect(p.y).toBeCloseTo(4.1);
    const f = pointerPlan(ray([2, 10, 12], [2, 0, 8]), [wallMesh()])!; // misses the wall
    expect(f.x).toBeCloseTo(2);
    expect(f.y).toBeCloseTo(8);
  });

  it('3D placement on a wall face equals 2D placeObject at the same point: openings sit in the wall with its rotation', () => {
    pr().editLayout((l) => ({ ...l, objects: [{ ...WALL, rotation: 90, x: 4, y: 5 }] }));
    const m = wallMesh();
    m.rotation.y = -Math.PI / 2;
    m.position.set(4, 1.6, 5);
    m.updateMatrixWorld();
    for (const kind of ['door', 'window', 'entrance', 'exit', 'pillar'] as const) {
      const p = pointerPlan(ray([12, 8, 5.3], [4.1, 1.2, 5.3]), [m])!;
      placeObject(kind, p);
      const a = fp().objects.at(-1)!;
      placeObject(kind, { x: 4.1, y: 5.3 }); // the 2D click at the same plan point
      const b = fp().objects.at(-1)!;
      expect(pick(a)).toEqual(pick(b));
      const want = kind === 'pillar' ? [4.1, 5.3, 0] : [4, 5.3, 90];
      [a.x, a.y, a.rotation].forEach((v, i) => expect(v).toBeCloseTo(want[i]));
    }
  });

  it('the ghost matches the placed object exactly (position, rotation, size) for all 8 tools', () => {
    for (const kind of PLACE_TOOLS_3D)
      for (const raw of [{ x: 5.23, y: 4.31 }, { x: 2.07, y: 7.66 }]) {
        const g = ghostObject(kind, raw, fp(), true, useEditor.getState().gondolaPick);
        placeObject(kind, raw);
        expect(pick(g)).toEqual(pick(fp().objects.at(-1)!));
      }
  });

  it('the ghost is see-through with its own material clones; the shared materials are never touched', () => {
    const shared = new MeshBasicMaterial({ color: '#e8e6e1' });
    const g = new Group();
    const a = new Mesh(new BoxGeometry(), shared);
    const b = new Mesh(new BoxGeometry(), shared);
    g.add(a, b);
    ghostify(g);
    ghostify(g); // re-running after a re-render keeps the same clone
    expect([shared.transparent, shared.opacity, shared.depthWrite]).toEqual([false, 1, true]);
    expect(a.material).not.toBe(shared);
    expect(a.material).toBe(b.material);
    expect((a.material as MeshBasicMaterial).opacity).toBeLessThan(1);
    expect((a.material as MeshBasicMaterial).transparent).toBe(true);
  });

  it('review: the ghost clone follows the shared material\'s live opacity (round-7 wall fade)', () => {
    const shared = new MeshBasicMaterial({ transparent: true, opacity: 0.25 });
    const m = new Mesh(new BoxGeometry(), shared);
    ghostify(m);
    const clone = m.material as MeshBasicMaterial;
    expect(clone.opacity).toBeCloseTo(0.1125);
    shared.opacity = 1;
    m.material = shared;
    ghostify(m);
    expect(m.material).toBe(clone);
    expect(clone.opacity).toBeCloseTo(0.45);
  });

  it('the ghost hides off the plan; a wall hit counts as on the plan', () => {
    const W = fp().widthM;
    expect(onPlan({ x: 1, y: 1 }, fp())).toBe(true);
    expect(onPlan({ x: -0.5, y: 1 }, fp())).toBe(false);
    expect(onPlan({ x: W + 0.5, y: 1 }, fp())).toBe(false);
    // the outer face of a perimeter wall lies just outside the plan, but a wall hit always counts (openings go into it)
    const c = ray([5, 10, -10], [5, 1.5, -0.1]);
    const m = wallMesh();
    m.position.z = 0;
    m.updateMatrixWorld();
    const p = pointerPlan(c, [m])!;
    expect(p.y).toBeCloseTo(-0.1);
    expect(onPlan(p, fp())).toBe(true);
  });

  it('with a place tool or the Wall tool on, a click on an object never selects it (G9)', () => {
    for (const tool of [...PLACE_TOOLS_3D, 'wall'] as const) {
      useEditor.setState({ tool });
      clickSelect('object', 'w1', { delta: 0, shiftKey: false });
      expect(useEditor.getState().selection.ids).toEqual([]);
    }
    useEditor.setState({ tool: 'select' });
    clickSelect('object', 'w1', { delta: 0, shiftKey: false });
    expect(useEditor.getState().selection.ids).toEqual(['w1']);
  });
});

describe('T5 Wall tool buttons and snap radius (G4)', () => {
  it('under the Wall tool the left button draws (no orbit); right still orbits, middle dollies', () => {
    const b = orbitButtons('wall');
    expect([MOUSE.ROTATE, MOUSE.PAN, MOUSE.DOLLY]).not.toContain(b.LEFT);
    expect(b.RIGHT).toBe(MOUSE.ROTATE);
    expect(b.MIDDLE).toBe(MOUSE.DOLLY);
  });

  it('10 screen px in metres at the cursor, capped at 0.5 m', () => {
    const cam = new OrthographicCamera(-400, 400, 300, -300, 0.1, 100);
    cam.position.set(5, 20, 5);
    cam.lookAt(5, 0, 5);
    cam.zoom = 50; // 50 px per metre
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    expect(snapRadiusM(cam, new Vector2(0, 0), 800)).toBeCloseTo(0.2);
    cam.zoom = 10; // 1 m per 10 px: capped
    cam.updateProjectionMatrix();
    expect(snapRadiusM(cam, new Vector2(0, 0), 800)).toBe(0.5);
  });
});
