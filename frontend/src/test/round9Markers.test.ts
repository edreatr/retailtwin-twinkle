import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ThreeEvent } from '@react-three/fiber';
import { BoxGeometry, CircleGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Raycaster, Vector3, type Intersection, type Object3D } from 'three';
import { pointerPlan } from '../editor/Draw3D';
import { blockedPress, fadedInFront } from '../editor/occlusion';
import { FADE_MATS, setWallFade, WALL_MAT } from '../editor/Scene3D';
import { hoverCentre } from '../editor/Walkpath3D';
import { floorPt } from '../editor/Drag3D';
import { tileCentre, tileOf } from '../domain/tiles';
import { makeObject } from '../domain/sample';
import { useProject } from '../store/projectStore';

const fsMod = 'node:fs';
const read = async (f: string): Promise<string> => (await import(/* @vite-ignore */ fsMod)).readFileSync(new URL(`../editor/${f}`, import.meta.url), 'utf8');
const SRC = { scene: await read('Scene3D.tsx'), walk: await read('Walkpath3D.tsx'), draw: await read('Draw3D.tsx') };

const box = (mat: MeshBasicMaterial | MeshStandardMaterial) => new Mesh(new BoxGeometry(1, 1, 1), mat);
const handle = () => new Mesh(new CircleGeometry(0.1), new MeshBasicMaterial({ color: '#4f617f', transparent: true }));
// the press on a handle 10 m away, with `front` hit 5 m away (R3F's e.intersections, nearest first)
const press = (front: Object3D | null) => {
  const h = handle();
  const hits = [...(front ? [{ object: front, distance: 5 }] : []), { object: h, distance: 10 }] as Intersection[];
  return { distance: 10, object: h, intersections: hits } as unknown as ThreeEvent<PointerEvent>;
};

beforeEach(() => setWallFade(1));

describe('T4 markers are depth-tested (C1, C4)', () => {
  it('no marker material turns depth testing off', () => {
    for (const s of Object.values(SRC)) expect(s).not.toMatch(/depthTest=\{false\}/);
  });
  it('both discs of each coplanar pair skip depth writes and keep renderOrder 10/11', () => {
    const zone = SRC.scene.slice(SRC.scene.indexOf('function ZoneHandles'), SRC.scene.indexOf('function ZoneDraft'));
    const nodes = SRC.walk.slice(SRC.walk.indexOf('selected &&\n        nodes.map'));
    for (const s of [zone, nodes]) {
      expect(s.match(/<meshBasicMaterial[^>]*depthWrite=\{false\}/g)).toHaveLength(2);
      expect(s).toMatch(/renderOrder=\{10\}[\s\S]*renderOrder=\{11\}/);
    }
  });
  it('every marker is tagged for the fade (hover tile, node discs, zone handles, snap marker)', () => {
    expect(SRC.walk.match(/userData=\{\{ marker: true \}\}/g)).toHaveLength(2);
    expect(SRC.scene.match(/userData=\{\{ marker: true \}\}/g)).toHaveLength(1);
    expect(SRC.draw.match(/userData=\{\{ marker: true \}\}/g)).toHaveLength(1);
  });
});

describe('T4 a hidden handle can\'t be grabbed (C2, P8)', () => {
  it('a solid wall, pillar or fixture nearer blocks the press', () => {
    expect(blockedPress(press(box(WALL_MAT)))).toBe(true);
    expect(blockedPress(press(box(new MeshStandardMaterial({ color: '#d3d6db' }))))).toBe(true);
  });
  it('a faded wall, window glass, an invisible hit box or filler, or nothing nearer does not', () => {
    setWallFade(0.25);
    expect(blockedPress(press(box(WALL_MAT)))).toBe(false);
    setWallFade(1);
    expect(blockedPress(press(box(FADE_MATS[1] as MeshStandardMaterial)))).toBe(false); // window glass
    expect(blockedPress(press(box(new MeshBasicMaterial({ transparent: true, opacity: 0 }))))).toBe(false);
    const filler = box(WALL_MAT);
    filler.visible = false;
    expect(blockedPress(press(filler))).toBe(false);
    expect(blockedPress(press(null))).toBe(false);
  });
  it('the node and zone handles check it before starting a drag', () => {
    expect(SRC.walk).toMatch(/if \(e\.button !== 0 \|\| blockedPress\(e\)\) return;/);
    expect(SRC.scene).toMatch(/onPointerDown=\{\(e\) => !blockedPress\(e\) && onDown\(z, h, e\)\}/);
  });
});

describe('T4 glass never hides a marker (decision 9, QA fix)', () => {
  it('window and door glass never write depth; wall, door frame and leaf write it only unfaded', () => {
    const [wall, winGlass, frame, leaf, doorGlass] = FADE_MATS;
    expect(wall).toBe(WALL_MAT);
    for (const f of [1, 0.25, 1]) {
      setWallFade(f);
      expect([winGlass.depthWrite, doorGlass.depthWrite]).toEqual([false, false]);
      expect([wall.depthWrite, frame.depthWrite, leaf.depthWrite]).toEqual([f === 1, f === 1, f === 1]);
    }
  });
});

describe('T4 25% behind faded walls (C3, P4)', () => {
  it('one ray from the camera to the marker: a faded wall between counts, one beside does not', () => {
    const cam = new OrthographicCamera(-10, 10, 10, -10, -300, 600);
    cam.position.set(5, 20, 5.001);
    cam.lookAt(5, 0, 5);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const wall = box(WALL_MAT);
    wall.position.set(5, 1, 5);
    wall.updateMatrixWorld();
    expect(fadedInFront(cam, new Vector3(5, 0.03, 5), [wall])).toBe(true);
    expect(fadedInFront(cam, new Vector3(8, 0.03, 5), [wall])).toBe(false);
    expect(fadedInFront(cam, new Vector3(5, 3, 5), [wall])).toBe(false); // the marker above the wall
  });
});

describe('T4 the Walkpath tool aims at the wall foot (P7)', () => {
  it('pointing at a wall face picks the tile at its foot, not the floor tile behind it', () => {
    useProject.getState().newBlank();
    useProject.getState().editLayout((l) => ({ ...l, objects: [makeObject('wall', 5, 4, { id: 'w', width: 6, depth: 0.2, height: 3.2, rotation: 0 })] }));
    const m = new Mesh(new BoxGeometry(6, 3.2, 0.2), new MeshBasicMaterial());
    m.position.set(5, 1.6, 4);
    m.userData.wall = true;
    m.updateMatrixWorld();
    const c = new Raycaster();
    c.ray.origin.set(5.3, 10, 20);
    c.ray.direction.copy(new Vector3(5.3, 1.5, 4.1).sub(c.ray.origin).normalize());
    const plan = useProject.getState().project.floorPlan;
    const got = hoverCentre(pointerPlan(c, [m]), plan);
    expect(got).toEqual(tileCentre(tileOf({ x: 5.3, y: 4.1 })));
    expect(got).not.toEqual(hoverCentre(floorPt(c.ray), plan)); // the old floor-only aim landed behind the wall
    expect(SRC.walk).toMatch(/pointerPlan\(caster, walls\)/);
  });
});
