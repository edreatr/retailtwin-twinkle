import { Edges } from '@react-three/drei';
import { BoxGeometry, BufferGeometry, CatmullRomCurve3, CylinderGeometry, ExtrudeGeometry, MeshStandardMaterial, Shape, TubeGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GONDOLA_FINISH, GONDOLA_RAIL, GONDOLA_TINT, gondolaVariant, tintToward, type GondolaFinish } from '../domain/gondola';
import type { FloorPlanObject } from '../domain/types';

type V3 = [number, number, number];
export type GondolaPart = { kind: 'base' | 'cap' | 'flute' | 'door' | 'panel' | 'shelf' | 'rail' | 'post' | 'product'; pos: V3; size: V3 };

const SHELF_T = 0.025;
const PANEL_T = 0.03;
const RAIL_H = 0.04;
const FLUTE_R = 0.01;

/**
 * The oval gondola (reference: gondola-oval-reference.jpg) as a pure part list in the local frame
 * (centred, y up, width along x, depth along z). pos is each part's centre, size its bounding box.
 * Everything is placed in ± pairs about z = 0, so the gondola is double-sided and symmetric about its spine.
 */
export function gondolaParts(w: number, d: number, h: number): GondolaPart[] {
  const parts: GondolaPart[] = [];
  const hb = 0.4 * h; // base cabinet height
  const bw = w - 0.02; // base sits 1 cm inside the footprint so the doors can stand proud of it
  const bd = d - 0.02;
  parts.push({ kind: 'base', pos: [0, hb / 2, 0], size: [bw, hb, bd] });
  parts.push({ kind: 'cap', pos: [0, hb + 0.01, 0], size: [w, 0.02, d] });

  // vertical fluting around both rounded ends
  const r = Math.min(bw, bd) / 2;
  const cx = bw / 2 - r;
  const R = r - FLUTE_R * 0.3;
  const n = 17;
  for (const sx of [-1, 1])
    for (let i = 0; i < n; i++) {
      const t = -Math.PI / 2 + ((i + 0.5) * Math.PI) / n;
      parts.push({ kind: 'flute', pos: [sx * (cx + R * Math.cos(t)), hb / 2, R * Math.sin(t)], size: [2 * FLUTE_R, hb - 0.06, 2 * FLUTE_R] });
    }

  // two flat doors on each face, across the straight run
  const straight = Math.max(w - d, 0);
  if (straight > 0.1)
    for (const sz of [-1, 1])
      for (const sx of [-1, 1]) parts.push({ kind: 'door', pos: [(sx * straight) / 4, hb / 2, sz * (d / 2 - 0.01)], size: [straight / 2 - 0.015, hb - 0.08, 0.02] });

  // centre back panel (rounded top) from the base to full height
  parts.push({ kind: 'panel', pos: [0, (hb + h) / 2, 0], size: [0.6 * w, h - hb, PANEL_T] });

  // three oval shelves, a little larger each level up, railed, with product blocks on both faces
  const span = h - hb;
  const gap = 0.25 * span;
  const ph = 0.3 * gap; // low product blocks keep the back panel the dominant feature
  [0.9, 0.93, 0.96].forEach((f, i) => {
    const y = hb + span * (0.3 + 0.25 * i); // top shelf at 0.88 h, so the panel's rounded top rises ~0.12 h above it
    const sw = w * f;
    const sd = d * f;
    parts.push({ kind: 'shelf', pos: [0, y, 0], size: [sw, SHELF_T, sd] });
    const top = y + SHELF_T / 2;
    parts.push({ kind: 'rail', pos: [0, top + RAIL_H, 0], size: [sw - 0.02, 0.008, sd - 0.02] });
    const pa = sw / 2 - sd / 2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ kind: 'post', pos: [sx * pa, top + RAIL_H / 2, sz * (sd / 2 - 0.014)], size: [0.008, RAIL_H, 0.008] });
    const len = 0.7 * Math.max(sw - sd, sw * 0.4);
    const blocks = Math.max(2, Math.round(len / 0.25));
    const bwid = len / blocks;
    const z0 = PANEL_T / 2 + 0.03;
    const zl = 0.4 * (sd / 2 - 0.03 - z0); // shallow blocks near the panel, most of the shelf left free
    for (const sz of [-1, 1])
      for (let b = 0; b < blocks; b++) parts.push({ kind: 'product', pos: [-len / 2 + bwid * (b + 0.5), top + ph / 2, sz * (z0 + zl / 2)], size: [bwid - 0.05, ph, zl] });
  });
  return parts;
}

/** Rounded rectangle in the xy plane; radius min(w,d)/2 gives a pill with semicircular ends. */
function pill(w: number, d: number) {
  const r = Math.min(w, d) / 2;
  const ax = w / 2 - r;
  const az = d / 2 - r;
  const s = new Shape();
  s.moveTo(-ax, -d / 2);
  s.lineTo(ax, -d / 2);
  s.absarc(ax, -az, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, az);
  s.absarc(ax, az, r, 0, Math.PI / 2, false);
  s.lineTo(-ax, d / 2);
  s.absarc(-ax, az, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, -az);
  s.absarc(-ax, -az, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Pill slab extruded upward, centred on p. */
function slab(p: GondolaPart) {
  const g = new ExtrudeGeometry(pill(p.size[0], p.size[2]), { depth: p.size[1], bevelEnabled: false, curveSegments: 10 });
  g.rotateX(-Math.PI / 2);
  return g.translate(p.pos[0], p.pos[1] - p.size[1] / 2, p.pos[2]);
}

function partGeometry(p: GondolaPart): BufferGeometry {
  const [x, y, z] = p.pos;
  const [sx, sy, sz] = p.size;
  switch (p.kind) {
    case 'base':
    case 'cap':
    case 'shelf':
      return slab(p);
    case 'flute':
    case 'post':
      return new CylinderGeometry(sx / 2, sx / 2, sy, 6).translate(x, y, z);
    case 'panel': {
      const rr = Math.min(0.12, sx / 4);
      const s = new Shape();
      s.moveTo(-sx / 2, 0);
      s.lineTo(sx / 2, 0);
      s.lineTo(sx / 2, sy - rr);
      s.absarc(sx / 2 - rr, sy - rr, rr, 0, Math.PI / 2, false);
      s.lineTo(-sx / 2 + rr, sy);
      s.absarc(-sx / 2 + rr, sy - rr, rr, Math.PI / 2, Math.PI, false);
      return new ExtrudeGeometry(s, { depth: sz, bevelEnabled: false, curveSegments: 8 }).translate(x, y - sy / 2, z - sz / 2);
    }
    case 'rail': {
      const pts = pill(sx, sz).getPoints(12).map((q) => new Vector3(q.x, 0, -q.y));
      return new TubeGeometry(new CatmullRomCurve3(pts, true), 96, sy / 2, 4, true).translate(x, y, z);
    }
    default:
      return new BoxGeometry(sx, sy, sz).translate(x, y, z);
  }
}

const GROUP: Record<GondolaPart['kind'], 'body' | 'shelf' | 'rail' | 'product'> = {
  base: 'body', flute: 'body', door: 'body', panel: 'body', cap: 'shelf', shelf: 'shelf', rail: 'rail', post: 'rail', product: 'product',
};

type Geoms = Record<'body' | 'shelf' | 'rail' | 'product', BufferGeometry>;
const geomCache = new Map<string, Geoms>();

/** One merged geometry per material: 4 draw calls per gondola. Memoised per W/D/H. */
export function gondolaGeometries(w: number, d: number, h: number): Geoms {
  const k = `${w.toFixed(3)}|${d.toFixed(3)}|${h.toFixed(3)}`;
  let g = geomCache.get(k);
  if (!g) {
    const lists: Record<keyof Geoms, BufferGeometry[]> = { body: [], shelf: [], rail: [], product: [] };
    for (const p of gondolaParts(w, d, h)) {
      const pg = partGeometry(p);
      lists[GROUP[p.kind]].push(pg.index ? pg.toNonIndexed() : pg);
    }
    g = Object.fromEntries(Object.entries(lists).map(([n, l]) => [n, mergeGeometries(l)])) as Geoms;
    // typed custom sizes and live resizing add entries; keep the cache bounded
    if (geomCache.size >= 64) {
      const [oldK, old] = geomCache.entries().next().value!;
      geomCache.delete(oldK);
      Object.values(old).forEach((x) => x.dispose());
    }
    geomCache.set(k, g);
  }
  return g;
}

// low metalness: the scene has no env map, so a metallic rail renders near-black
const RAIL_MAT = new MeshStandardMaterial({ color: GONDOLA_RAIL, roughness: 0.35, metalness: 0.2 });
const finishMats = new Map<string, { body: MeshStandardMaterial; shelf: MeshStandardMaterial; rail: MeshStandardMaterial }>();
/** Module-level materials shared by every gondola of a (finish, zone tint); no tint gives the round-7 greys (R8). */
export function gondolaMaterials(f: GondolaFinish, tint?: string) {
  const k = `${f}|${tint ?? ''}`;
  let m = finishMats.get(k);
  if (!m) {
    const t = tint && tintToward(tint, '#ffffff', GONDOLA_TINT[f]);
    m = { body: new MeshStandardMaterial({ color: t || GONDOLA_FINISH[f].body, roughness: 0.7 }), shelf: new MeshStandardMaterial({ color: t || GONDOLA_FINISH[f].shelf, roughness: 0.55 }), rail: RAIL_MAT };
    finishMats.set(k, m);
  }
  return m;
}
const productMats = new Map<string, MeshStandardMaterial>();
const productMat = (c: string) => productMats.get(c) ?? productMats.set(c, new MeshStandardMaterial({ color: c, roughness: 0.85 })).get(c)!;

/** Oval gondola 3D body in the local frame used by `Body` (centred, y up, fits W×D×H). `tint` is its zone's colour, if any. */
export function GondolaModel({ o, productColor, tint }: { o: Pick<FloorPlanObject, 'width' | 'depth' | 'height' | 'finish'>; productColor: string; tint?: string }) {
  const g = gondolaGeometries(o.width, o.depth, o.height);
  const m = gondolaMaterials(gondolaVariant(o).finish, tint);
  return (
    <group>
      <mesh geometry={g.body} material={m.body} castShadow receiveShadow>
        {/* graphite outline, as on every volume of the architectural model */}
        <Edges color="#2a2c30" lineWidth={1} threshold={20} transparent opacity={0.62} />
      </mesh>
      <mesh geometry={g.shelf} material={m.shelf} castShadow receiveShadow />
      <mesh geometry={g.rail} material={m.rail} />
      <mesh geometry={g.product} material={productMat(productColor)} castShadow />
    </group>
  );
}
