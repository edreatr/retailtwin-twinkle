import { useLayoutEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { CanvasTexture } from 'three';
import type { FloorPlanObject } from '../domain/types';
import { Body } from './Scene3D';
import { gondolaParts } from './GondolaModel';

export type PreviewItem = Pick<FloorPlanObject, 'kind' | 'width' | 'depth' | 'height' | 'rotation' | 'finish'>;

const FOV = 30;
const AZ = (35 * Math.PI) / 180; // fixed 3/4 view: front-right
const EL = (24 * Math.PI) / 180; // and a little above
const NEUTRAL_PRODUCT = '#c4c9d1'; // Scene3D's C.neutralProduct: fixtures keep their own default colour

export const PREVIEW_H = 160; // section height (G1)
const FIT_W = 0.55; // the item spans at most 55% of the section width (C2: 40–60%)
const FIT_H = 0.94; // and at most 94% of its height, so tall items still fit
const AIM = 0.44; // aim a little below the middle: the 3/4 view shows the top surface, so the item reads taller above its centre

/** Points that bound the item's visible shape, in its local frame (y from 0 to h): the gondola's own parts (pill slabs as pills), else the box. */
export function previewOutline(kind: string, w: number, d: number, h: number): [number, number, number][] {
  const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) =>
    [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [-1, 1].map((k) => [cx + (i * sx) / 2, cy + (j * sy) / 2, cz + (k * sz) / 2] as [number, number, number])));
  if (kind !== 'gondola') return box(0, h / 2, 0, w, h, d);
  return gondolaParts(w, d, h).flatMap((p) => {
    if (p.kind !== 'base' && p.kind !== 'cap' && p.kind !== 'shelf' && p.kind !== 'rail') return box(...p.pos, ...p.size);
    const r = Math.min(p.size[0], p.size[2]) / 2;
    const ax = p.size[0] / 2 - r;
    return [-1, 1].flatMap((s) => Array.from({ length: 9 }, (_, i) => (-Math.PI / 2 + (Math.PI * i) / 8)).flatMap((t) =>
      [-1, 1].map((j) => [p.pos[0] + s * (ax + r * Math.cos(t)), p.pos[1] + (j * p.size[1]) / 2, p.pos[2] + r * Math.sin(t)] as [number, number, number])));
  });
}

/**
 * Camera for the preview from a fixed 3/4 angle, aimed at the item's middle. The distance is the smallest that keeps every
 * outline point inside FIT_W × FIT_H of the view (exact perspective: depth = dist − the point's offset toward the camera).
 */
export function previewFraming(w: number, d: number, h: number, { aspect = 288 / PREVIEW_H, kind = 'box', rotation = 0 }: { aspect?: number; kind?: string; rotation?: number } = {}) {
  const back = [Math.cos(EL) * Math.sin(AZ), Math.sin(EL), Math.cos(EL) * Math.cos(AZ)];
  const right = [Math.cos(AZ), 0, -Math.sin(AZ)];
  const up = [-Math.sin(EL) * Math.sin(AZ), Math.cos(EL), -Math.sin(EL) * Math.cos(AZ)];
  const t = Math.tan((FOV / 2) * (Math.PI / 180));
  const th = (-rotation * Math.PI) / 180; // the preview group's y rotation
  let dist = 0;
  for (const [px, py, pz] of previewOutline(kind, w, d, h)) {
    const p = [px * Math.cos(th) + pz * Math.sin(th), py - AIM * h, -px * Math.sin(th) + pz * Math.cos(th)];
    const dot = (a: number[]) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
    dist = Math.max(dist, dot(back) + Math.abs(dot(right)) / (FIT_W * t * aspect), dot(back) + Math.abs(dot(up)) / (FIT_H * t));
  }
  const target: [number, number, number] = [0, AIM * h, 0];
  const position: [number, number, number] = [dist * back[0], AIM * h + dist * back[1], dist * back[2]];
  return { position, target, fov: FOV };
}

let blob: CanvasTexture | null = null;
/** Soft contact shadow: one shared radial-gradient texture, no shadow maps. */
function shadowTexture() {
  if (!blob) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(30,35,45,0.45)');
    grad.addColorStop(1, 'rgba(30,35,45,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    blob = new CanvasTexture(c);
  }
  return blob;
}

function Rig({ o: { kind, width: w, depth: d, height: h, rotation } }: { o: PreviewItem }) {
  const { camera, invalidate, size } = useThree();
  const aspect = size.width / size.height || 1;
  useLayoutEffect(() => {
    const f = previewFraming(w, d, h, { aspect, kind, rotation });
    camera.position.set(...f.position);
    camera.lookAt(...f.target);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, invalidate, w, d, h, aspect, kind, rotation]);
  return null;
}

function PreviewCanvas({ o, tint }: { o: PreviewItem | null; tint?: string }) {
  return (
    <div hidden={!o} className="w-full" style={{ height: PREVIEW_H }}>
      <Canvas frameloop="demand" dpr={[1, 2]} camera={{ fov: FOV, near: 0.05, far: 100 }} gl={{ antialias: true }}>
        <hemisphereLight args={['#ffffff', '#c9ccd3', 0.9]} />
        <directionalLight position={[3, 5, 4]} intensity={1.3} />
        {o && <Item o={o} tint={tint} />}
      </Canvas>
    </div>
  );
}

function Item({ o, tint }: { o: PreviewItem; tint?: string }) {
  return (
    <>
        <Rig o={o} />
        <group rotation={[0, (-o.rotation * Math.PI) / 180, 0]}>
          <Body o={o as FloorPlanObject} productColor={tint ?? NEUTRAL_PRODUCT} />
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
            <planeGeometry args={[o.width * 1.3, o.depth * 1.3 + 0.15]} />
            <meshBasicMaterial map={shadowTexture()} transparent depthWrite={false} />
          </mesh>
        </group>
    </>
  );
}

/**
 * Full-width top section of the right panel (R2): a still 3/4 view of one fixture through the scene's own `Body`, on the
 * panel's own surface. `tint` is the zone colour of a selected item (G2); null hides the section but keeps its one canvas.
 */
export function PreviewSection({ o, tint }: { o: PreviewItem | null; tint?: string }) {
  return <PreviewCanvas o={o} tint={tint} />;
}
