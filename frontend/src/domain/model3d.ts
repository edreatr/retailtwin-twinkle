/** 3D model import (GLB / glTF / USDZ): the model is read in the browser and turned into the same 2D primitives the
 *  backend's mapper reads for DXF/SVG, so walls, openings and fixtures go through one pipeline (backend/app/mapping).
 *
 *  How a model becomes a plan:
 *  1. Every mesh (and every instance of an instanced mesh) is one *part*: its footprint seen from above (the smallest
 *     rotated rectangle around its vertices) plus its bottom and top height.
 *  2. A part is classified by its name first (WALL, DOOR, WINDOW, COLUMN, SHELF, TABLE, COUNTER, FLOOR…), else by
 *     shape: tall and thin = wall, tall and small = column, standing on the floor and furniture-sized = fixture,
 *     flat on the floor = floor, high up = ceiling/lights (ignored).
 *  3. A part that is the whole room in one mesh (common for scans and merged exports) is cut horizontally at 1 m and
 *     the cut outline becomes wall bands, the way a floor plan is drawn.
 *  4. The largest floor becomes the tenancy outline (plan size).
 *  glTF is metres and Y-up by spec; the USD loader applies the file's metersPerUnit and upAxis. A model whose size only
 *  makes sense in centimetres or millimetres is rescaled, with a note. */
import * as THREE from 'three';
import type { Primitive, RawPrimitives } from '../api/importApi';

export type ModelExt = 'glb' | 'gltf' | 'usdz';

type XY = [number, number];

export interface ModelStats {
  parts: number;
  walls: number;
  columns: number;
  openings: number;
  fixtures: number;
  ignored: number;
  sectionCut: boolean;
  heightM: number;
  unitScale: number;
}

/** Cut height for merged room meshes: above skirting and counters' bases, below most windows' sills. */
export const SECTION_HEIGHT = 1.0;
const SAMPLE_VERTICES = 6000; // per part, for the footprint hull

const NAME_RULES: [RegExp, string][] = [
  [/WALL[-_ ]?SHEL/i, 'SHELF'],
  [/FLOOR|GROUND|CARPET|\bRUG\b|SLAB/i, 'FLOOR'],
  [/CEIL|ROOF|LIGHT|LAMP|SIGN(AGE)?\b/i, 'IGNORE'],
  [/DOOR|ENTRANCE|OPENING/i, 'DOOR'],
  [/WINDOW|GLASS|GLAZ/i, 'WINDOW'],
  [/COLUMN|PILLAR/i, 'COLUMN'],
  [/WALL/i, 'WALL'],
  [/GONDOLA/i, 'GONDOLA'],
  [/SHEL|RACK/i, 'SHELF'],
  [/TABLE/i, 'TABLE'],
  [/COUNTER|CHECKOUT|CASH|\bPOS\b|\bTILL\b/i, 'COUNTER'],
  [/FIXTURE|DISPLAY|CABINET|STAND|PLINTH|PODIUM|MANNEQUIN/i, 'FIXTURE'],
];

/** Loads the file into a three.js scene (Y-up, metres where the format says so). */
export async function loadModel(file: File, ext: ModelExt): Promise<THREE.Object3D> {
  const buffer = await file.arrayBuffer();
  if (ext === 'usdz') {
    const { USDLoader } = await import('three/examples/jsm/loaders/USDLoader.js');
    try {
      return new USDLoader().parse(buffer);
    } catch (e) {
      throw new Error(`This USDZ could not be read (${(e as Error).message || 'unknown error'}). Re-export it from the source app and try again.`);
    }
  }
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const data = ext === 'gltf' ? new TextDecoder().decode(buffer) : buffer;
  return new Promise((resolve, reject) => loader.parse(data, '', (gltf) => resolve(gltf.scene), (e) => {
    const msg = (e as unknown as Error)?.message ?? String(e);
    reject(new Error(/draco/i.test(msg) ? 'This model uses Draco compression, which is not supported. Export it again without Draco compression.'
      : /external|uri|fetch|load/i.test(msg) && ext === 'gltf' ? 'This .gltf refers to separate files. Export a single .glb (binary glTF) instead.'
      : `This model could not be read (${msg}).`));
  }));
}

interface Part {
  name: string;
  bottom: number;
  top: number;
  pts: XY[];
  mesh: THREE.Mesh;
  matrix: THREE.Matrix4;
}

const nameOf = (o: THREE.Object3D, root: THREE.Object3D) => {
  const names: string[] = [];
  for (let n: THREE.Object3D | null = o; n && n !== root.parent; n = n.parent) {
    if (n.name) names.push(n.name);
    const m = (n as THREE.Mesh).material;
    if (n === o && m && !Array.isArray(m) && m.name) names.push(m.name);
  }
  return names.join(' ');
};

function collectParts(root: THREE.Object3D): Part[] {
  root.updateWorldMatrix(true, true);
  const parts: Part[] = [];
  const v = new THREE.Vector3();
  const im = new THREE.Matrix4();
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
    const pos = mesh.geometry.attributes.position;
    const stride = Math.max(1, Math.floor(pos.count / SAMPLE_VERTICES));
    const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
    const name = nameOf(mesh, root);
    for (let k = 0; k < (inst ? inst.count : 1); k++) {
      const matrix = mesh.matrixWorld.clone();
      if (inst) matrix.multiply((inst.getMatrixAt(k, im), im));
      let bottom = Infinity, top = -Infinity;
      const pts: XY[] = [];
      for (let i = 0; i < pos.count; i += stride) {
        v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
        bottom = Math.min(bottom, v.y);
        top = Math.max(top, v.y);
        pts.push([v.x, v.z]);
      }
      if (pts.length >= 3 && Number.isFinite(bottom)) parts.push({ name, bottom, top, pts, mesh, matrix });
    }
  });
  return parts;
}

/** Monotone-chain convex hull. */
export function hull(points: XY[]): XY[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: XY[] = [], upper: XY[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-12) lower.pop();
    lower.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p[i]) <= 1e-12) upper.pop();
    upper.push(p[i]);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export interface Rect { corners: XY[]; w: number; d: number; area: number }

/** Smallest-area rectangle around a convex hull (one side lies on a hull edge). `w` is the long side. */
export function minRect(h: XY[]): Rect {
  let best: Rect | null = null;
  for (let i = 0; i < Math.max(1, h.length); i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = len ? (b[0] - a[0]) / len : 1, uy = len ? (b[1] - a[1]) / len : 0;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const [x, y] of h) {
      const s = x * ux + y * uy, t = -x * uy + y * ux;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const area = (s1 - s0) * (t1 - t0);
    if (!best || area < best.area - 1e-9) {
      const at = (s: number, t: number): XY => [s * ux - t * uy, s * uy + t * ux];
      best = { corners: [at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)], w: Math.max(s1 - s0, t1 - t0), d: Math.min(s1 - s0, t1 - t0), area };
    }
  }
  return best ?? { corners: [], w: 0, d: 0, area: 0 };
}

const polyArea = (p: XY[]) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
const inside = ([x, y]: XY, poly: XY[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

/** Horizontal cut of one mesh at world height `y`: closed outlines (as polygons with holes) and any open chains. */
export function sectionCut(mesh: THREE.Mesh, matrix: THREE.Matrix4, y: number, k: number): { polygons: { outer: XY[]; holes: XY[][] }[]; open: XY[][] } {
  const pos = mesh.geometry.attributes.position;
  const index = mesh.geometry.index;
  const n = index ? index.count : pos.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const segs: [XY, XY][] = [];
  const cross = (p: THREE.Vector3, q: THREE.Vector3): XY => { const t = (y - p.y) / (q.y - p.y); return [(p.x + t * (q.x - p.x)) * k, (p.z + t * (q.z - p.z)) * k]; };
  for (let i = 0; i + 2 < n; i += 3) {
    const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
    a.fromBufferAttribute(pos, ia).applyMatrix4(matrix);
    b.fromBufferAttribute(pos, ib).applyMatrix4(matrix);
    c.fromBufferAttribute(pos, ic).applyMatrix4(matrix);
    const tri = [a, b, c];
    const above = tri.map((p) => p.y > y);
    if (above.every(Boolean) || above.every((x) => !x)) continue;
    const hits: XY[] = [];
    for (let e = 0; e < 3; e++) {
      const p = tri[e], q = tri[(e + 1) % 3];
      if (above[e] !== above[(e + 1) % 3]) hits.push(cross(p, q));
    }
    if (hits.length === 2) segs.push([hits[0], hits[1]]);
  }
  // Chain segments by shared end points (1 mm).
  const key = ([x, y]: XY) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const at = new Map<string, number[]>();
  segs.forEach(([p, q], i) => { for (const e of [p, q]) at.set(key(e), [...(at.get(key(e)) ?? []), i]); });
  const used = new Set<number>();
  const loops: XY[][] = [], open: XY[][] = [];
  for (let s = 0; s < segs.length; s++) {
    if (used.has(s)) continue;
    used.add(s);
    const chain: XY[] = [segs[s][0], segs[s][1]];
    let closed = false;
    for (;;) {
      const end = chain[chain.length - 1];
      const next = (at.get(key(end)) ?? []).find((i) => !used.has(i));
      if (next === undefined) break;
      used.add(next);
      const [p, q] = segs[next];
      const far = key(p) === key(end) ? q : p;
      if (key(far) === key(chain[0])) { closed = true; break; }
      chain.push(far);
    }
    if (closed && chain.length >= 3 && polyArea(chain) > 1e-4) loops.push(chain);
    else if (chain.length >= 2) open.push(chain);
  }
  // Nesting: an outline inside an odd number of others is a hole of its smallest container.
  loops.sort((p, q) => polyArea(q) - polyArea(p));
  // Wholly inside, not just one corner: separate solids that overlap (unwelded merged meshes) stay outlines of their own.
  const within = (l: XY[], o: XY[]) => l.every((q) => inside(q, o));
  const depth = loops.map((l, i) => loops.slice(0, i).filter((o) => within(l, o)).length);
  const polygons: { outer: XY[]; holes: XY[][] }[] = [];
  const owner = new Map<number, number>();
  loops.forEach((l, i) => {
    if (depth[i] % 2 === 0) { owner.set(i, polygons.length); polygons.push({ outer: l, holes: [] }); return; }
    for (let j = i - 1; j >= 0; j--) if (depth[j] === depth[i] - 1 && within(l, loops[j])) { polygons[owner.get(j)!]?.holes.push(l); break; }
  });
  return { polygons, open };
}

/** Units: glTF is metres. A model that is only a plausible store size in cm or mm is rescaled. */
function unitScale(extent: number): number {
  if (extent > 500) for (const k of [0.01, 0.001]) if (extent * k >= 2 && extent * k <= 500) return k;
  return 1;
}

const r = (n: number) => Math.round(n * 1e4) / 1e4;
const ring = (p: XY[]) => p.map(([x, y]) => [r(x), r(y)] as XY);

/** Turns a loaded model into parser output (metres, y down = +z), ready for POST /import/map. */
export function modelToRaw(root: THREE.Object3D, fileName: string, type: 'glb' | 'usdz'): { raw: RawPrimitives; stats: ModelStats } {
  const parts = collectParts(root);
  if (!parts.length) throw new Error('No geometry was found in this model.');
  const all = parts.flatMap((p) => p.pts);
  const xs = all.map((p) => p[0]), zs = all.map((p) => p[1]);
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  const k = unitScale(extent);
  const floor = Math.min(...parts.map((p) => p.bottom)) * k;
  const footprint = minRect(hull(all.map(([x, z]) => [x * k, z * k] as XY))).area;
  const height = Math.max(...parts.map((p) => p.top)) * k - floor;

  const prims: Primitive[] = [];
  const stats: ModelStats = { parts: parts.length, walls: 0, columns: 0, openings: 0, fixtures: 0, ignored: 0, sectionCut: false, heightM: +height.toFixed(2), unitScale: k };
  const floors: { area: number; pts: XY[] }[] = [];
  const emit = (layer: string, pts: XY[], holes?: XY[][]) => prims.push({ id: `m${prims.length + 1}`, type: 'polygon', layer, points: ring(pts), ...(holes?.length && { holes: holes.map(ring) }), closed: true, fill: layer === 'MODEL' || layer === 'FIXTURE' ? '#9aa3b2' : '#333333' });

  for (const part of parts) {
    const pts = part.pts.map(([x, z]) => [x * k, z * k] as XY);
    const bottom = part.bottom * k - floor, top = part.top * k - floor, h = top - bottom;
    const hp = hull(pts);
    const box = minRect(hp);
    let layer = NAME_RULES.find(([rx]) => rx.test(part.name))?.[1] ?? null;
    if (!layer) {
      if (h < 0.08) layer = bottom < 0.2 && box.area >= 4 ? 'FLOOR' : 'IGNORE';
      else if (bottom > 2.0) layer = 'IGNORE'; // ceiling, lights, hanging signs
      else if (top >= 1.9 && box.area > 0.4 * footprint) layer = 'SHELL'; // the room in one mesh
      else if (top >= 1.9 && box.d <= 0.5 && box.w >= 0.8) layer = 'WALL';
      else if (top >= 1.9 && box.w <= 1.0 && box.d > 0 && box.w / box.d <= 1.3) layer = 'COLUMN';
      else if (bottom <= 0.6 && h >= 0.25 && box.area >= 0.1 && box.area <= 40) layer = 'MODEL'; // the mapper guesses the fixture type
      else layer = 'IGNORE';
    } else if (layer === 'WALL' && box.area > 0.4 * footprint) layer = 'SHELL';
    switch (layer) {
      case 'FLOOR': floors.push({ area: polyArea(hp), pts: hp }); break;
      case 'IGNORE': stats.ignored++; break;
      case 'SHELL': {
        stats.sectionCut = true;
        const cut = sectionCut(part.mesh, part.matrix, (floor + SECTION_HEIGHT) / k, k);
        for (const p of cut.polygons) { emit('WALL', p.outer, p.holes); stats.walls++; }
        for (const c of cut.open) prims.push({ id: `m${prims.length + 1}`, type: 'polyline', layer: 'WALL', points: ring(c), stroke: '#333333' });
        break;
      }
      default:
        emit(layer, box.corners);
        if (layer === 'WALL') stats.walls++;
        else if (layer === 'COLUMN') stats.columns++;
        else if (layer === 'DOOR' || layer === 'WINDOW') stats.openings++;
        else stats.fixtures++;
    }
  }
  const biggest = floors.sort((a, b) => b.area - a.area)[0];
  if (biggest && biggest.area >= 4) emit('BOUNDARY', biggest.pts);

  const pts = prims.flatMap((p) => p.points ?? []);
  if (!pts.length) throw new Error('Nothing in this model looked like walls or fixtures.');
  const warnings = [
    `Read from a 3D model: ${stats.parts} part${stats.parts === 1 ? '' : 's'} → ${stats.walls} wall outline${stats.walls === 1 ? '' : 's'}, ${stats.columns} column${stats.columns === 1 ? '' : 's'}, ${stats.openings} door/window${stats.openings === 1 ? '' : 's'}, ${stats.fixtures} fixture${stats.fixtures === 1 ? '' : 's'}; ${stats.ignored} ignored (ceiling, lights, small decor).`,
    ...(k !== 1 ? [`The model looked like it was in ${k === 0.01 ? 'centimetres' : 'millimetres'} and was rescaled to metres.`] : []),
    ...(stats.sectionCut ? [`Part of the model is one merged mesh; its walls were read from a horizontal cut ${SECTION_HEIGHT} m above the floor. Check them.`] : []),
    ...(height > 12 ? [`The model is ${height.toFixed(1)} m tall; check that it is upright and holds one floor only.`] : []),
  ];
  return {
    raw: {
      source: { type, fileName },
      units: { name: 'm', metresPerUnit: 1 },
      bounds: { minX: Math.min(...pts.map((p) => p[0])), minY: Math.min(...pts.map((p) => p[1])), maxX: Math.max(...pts.map((p) => p[0])), maxY: Math.max(...pts.map((p) => p[1])) },
      primitives: prims,
      warnings,
    },
    stats,
  };
}
