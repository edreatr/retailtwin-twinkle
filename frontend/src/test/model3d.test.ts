import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { hull, minRect, modelToRaw } from '../domain/model3d';

const mat = new THREE.MeshBasicMaterial();
/** A box of size w × h × d (x, y up, z) standing on y = y0, centred at (x, z), turned `deg` about the up axis. */
const box = (name: string, x: number, z: number, w: number, h: number, d: number, y0 = 0, deg = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.name = name;
  m.position.set(x, y0 + h / 2, z);
  m.rotation.y = THREE.MathUtils.degToRad(deg);
  return m;
};

/** A 12 × 8 m store: floor, four 3 m walls, a door, a column, two shelves, a row of 3 instanced gondolas, ceiling lights. */
function store(names = true) {
  const g = new THREE.Group();
  const n = (s: string) => (names ? s : '');
  g.add(box(n('Floor'), 6, 4, 12, 0.02, 8));
  g.add(box(n('Wall_N'), 6, 0, 12, 3, 0.2), box(n('Wall_S'), 6, 8, 12, 3, 0.2), box(n('Wall_W'), 0, 4, 0.2, 3, 8), box(n('Wall_E'), 12, 4, 0.2, 3, 8));
  g.add(box(n('Door_1'), 6, 8, 1.8, 2.1, 0.25));
  g.add(box(n('Column'), 6, 4, 0.5, 3, 0.5));
  g.add(box(n('Shelf_A'), 2, 1, 3, 1.8, 0.5), box(n('Shelf_B'), 10, 1, 3, 1.8, 0.5, 0, 15));
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 1.5, 1.2), mat, 3);
  inst.name = n('Gondola');
  for (let i = 0; i < 3; i++) inst.setMatrixAt(i, new THREE.Matrix4().makeTranslation(3 + i * 3, 0.75, 6));
  g.add(inst);
  g.add(box(n('CeilingLight'), 4, 4, 1, 0.1, 1, 2.8), box(n('CeilingLight'), 8, 4, 1, 0.1, 1, 2.8));
  return g;
}

const layers = (raw: ReturnType<typeof modelToRaw>['raw']) => raw.primitives.reduce<Record<string, number>>((a, p) => ({ ...a, [p.layer ?? '-']: (a[p.layer ?? '-'] ?? 0) + 1 }), {});

describe('3D model → plan primitives', () => {
  it('min-area rectangle of a turned box keeps its true size', () => {
    const a = THREE.MathUtils.degToRad(30);
    const pts = ([[-1.5, -0.25], [1.5, -0.25], [1.5, 0.25], [-1.5, 0.25]] as [number, number][]).map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as [number, number]);
    const r = minRect(hull(pts));
    expect(r.w).toBeCloseTo(3, 6);
    expect(r.d).toBeCloseTo(0.5, 6);
  });

  it('classifies named meshes and expands instances', () => {
    const { raw, stats } = modelToRaw(store(), 'store.glb', 'glb');
    expect(layers(raw)).toEqual({ WALL: 4, DOOR: 1, COLUMN: 1, SHELF: 2, GONDOLA: 3, BOUNDARY: 1 });
    expect(stats.ignored).toBe(2); // the lights
    expect(raw.units).toEqual({ name: 'm', metresPerUnit: 1 });
    expect(raw.bounds.maxX - raw.bounds.minX).toBeCloseTo(12.2, 3);
  });

  it('classifies unnamed meshes by shape and height', () => {
    const { raw } = modelToRaw(store(false), 'store.glb', 'glb');
    // Walls by being tall and thin; the column tall and small; furniture as MODEL for the mapper to type; lights ignored.
    // An unnamed door (2.1 m tall, 0.25 m deep) is tall and thin, so it reads as a wall: doors need a name.
    expect(layers(raw)).toEqual({ WALL: 5, COLUMN: 1, MODEL: 5, BOUNDARY: 1 });
  });

  it('rescales a model drawn in centimetres', () => {
    const g = store();
    g.scale.setScalar(100);
    const { raw, stats } = modelToRaw(g, 'cm.glb', 'glb');
    expect(stats.unitScale).toBe(0.01);
    expect(raw.bounds.maxX - raw.bounds.minX).toBeCloseTo(12.2, 3);
    expect(raw.warnings.join(' ')).toMatch(/centimetres/);
  });

  it('cuts a merged room mesh at 1 m into a wall ring with a hole', () => {
    const walls = store().children.filter((c) => c.name.startsWith('Wall')) as THREE.Mesh[];
    const geoms = walls.map((m) => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
    const merged = new THREE.Mesh(mergeGeometries(geoms), mat);
    const { raw, stats } = modelToRaw(merged, 'scan.usdz', 'usdz');
    expect(stats.sectionCut).toBe(true);
    const wall = raw.primitives.filter((p) => p.layer === 'WALL');
    expect(wall.length).toBeGreaterThanOrEqual(1);
    const xs = wall.flatMap((p) => p.points!.map((q) => q[0]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(12.2, 2);
  });
});

/** Overlapping boxes merged into one non-indexed geometry (the cut does not need them welded). */
function mergeGeometries(gs: THREE.BufferGeometry[]) {
  const arrays = gs.map((g) => (g.index ? g.toNonIndexed() : g).attributes.position.array as Float32Array);
  const out = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) { out.set(a, o); o += a.length; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return g;
}

