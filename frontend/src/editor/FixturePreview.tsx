import { useLayoutEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { CanvasTexture } from 'three';
import type { FloorPlanObject } from '../domain/types';
import { Body } from './Scene3D';

export type PreviewItem = Pick<FloorPlanObject, 'kind' | 'width' | 'depth' | 'height' | 'rotation' | 'finish'>;

const FOV = 30;
const AZ = (35 * Math.PI) / 180; // fixed 3/4 view: front-right
const EL = (24 * Math.PI) / 180; // and a little above
const NEUTRAL_PRODUCT = '#c4c9d1'; // Scene3D's C.neutralProduct: fixtures keep their own default colour

/** Camera for the preview: the item's bounding sphere fits the vertical fov, from a fixed 3/4 angle. */
export function previewFraming(w: number, d: number, h: number) {
  const r = Math.hypot(w, d, h) / 2;
  const dist = (r / Math.sin((FOV / 2) * (Math.PI / 180))) * 1.04;
  const target: [number, number, number] = [0, h / 2, 0];
  const position: [number, number, number] = [dist * Math.cos(EL) * Math.sin(AZ), h / 2 + dist * Math.sin(EL), dist * Math.cos(EL) * Math.cos(AZ)];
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

function Rig({ w, d, h }: { w: number; d: number; h: number }) {
  const { camera, invalidate } = useThree();
  useLayoutEffect(() => {
    const f = previewFraming(w, d, h);
    camera.position.set(...f.position);
    camera.lookAt(...f.target);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, invalidate, w, d, h]);
  return null;
}

function PreviewCanvas({ o }: { o: PreviewItem | null }) {
  return (
    <div hidden={!o} className="mx-auto h-[90px] w-[120px] overflow-hidden rounded-[12px] border border-line bg-[#f6f5f3]">
      <Canvas frameloop="demand" dpr={[1, 2]} camera={{ fov: FOV, near: 0.05, far: 100 }} gl={{ antialias: true }}>
        <hemisphereLight args={['#ffffff', '#c9ccd3', 0.9]} />
        <directionalLight position={[3, 5, 4]} intensity={1.3} />
        {o && <Item o={o} />}
      </Canvas>
    </div>
  );
}

function Item({ o }: { o: PreviewItem }) {
  return (
    <>
        <Rig w={o.width} d={o.depth} h={o.height} />
        <group rotation={[0, (-o.rotation * Math.PI) / 180, 0]}>
          <Body o={o as FloorPlanObject} productColor={NEUTRAL_PRODUCT} />
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
            <planeGeometry args={[o.width * 1.5, o.depth * 1.5 + 0.3]} />
            <meshBasicMaterial map={shadowTexture()} transparent depthWrite={false} />
          </mesh>
        </group>
    </>
  );
}

/** Still 3/4 preview card (~120 × 90) of one fixture through the scene's own `Body`; null hides the card but keeps its one canvas. */
export function FixturePreview({ o }: { o: PreviewItem | null }) {
  return <PreviewCanvas o={o} />;
}
