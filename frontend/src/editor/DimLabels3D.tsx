import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import { useEffect, useRef, useState } from 'react';
import { Raycaster, Vector2, Vector3, type Camera, type EventDispatcher, type Object3D } from 'three';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

/** 3D plan dimension labels: plain bold dark grey text (D3). */
export const DIM_LABEL_CLASS = 'pointer-events-none whitespace-nowrap text-[11px] font-bold text-ink-2';
/** Dimension line distance outside the plan, and the label's further offset beyond its line (PLAN-8 decision 1). */
export const LINE_OFF = 1;
export const LABEL_OFF = 0.6;
const Y = 0.02;
/** Half the label text box in px (11 px bold "24.0 m"), plus a little room. */
const LABEL_HALF_PX = [24, 10];

type V3 = [number, number, number];
export interface Edges { x: 'left' | 'right'; z: 'front' | 'back' }

/** The two plan edges nearer the camera: left/right (x = 0 or W) and back/front (z = 0 or D). */
export const facingEdges = (cam: { x: number; z: number }, W: number, D: number): Edges => ({ x: cam.x < W / 2 ? 'left' : 'right', z: cam.z < D / 2 ? 'back' : 'front' });

/** The width line (on the z edge) and the depth line (on the x edge), each with its label at the midpoint, LABEL_OFF further out. */
export function dimLines(W: number, D: number, e: Edges) {
  const zs = e.z === 'back' ? -1 : 1;
  const xs = e.x === 'left' ? -1 : 1;
  const z = e.z === 'back' ? -LINE_OFF : D + LINE_OFF;
  const x = e.x === 'left' ? -LINE_OFF : W + LINE_OFF;
  return [
    { a: [0, Y, z] as V3, b: [W, Y, z] as V3, label: [W / 2, Y, z + zs * LABEL_OFF] as V3, text: `${W.toFixed(1)} m` },
    { a: [x, Y, 0] as V3, b: [x, Y, D] as V3, label: [x + xs * LABEL_OFF, Y, D / 2] as V3, text: `${D.toFixed(1)} m` },
  ];
}

const caster = new Raycaster();
const ndc = new Vector2();
const p = new Vector3();
/** On screen and not covered by an occluder; with `half` (NDC), nothing covers any corner of a screen box that deep either. */
function seen(camera: Camera, q: Vector3, occluders: Object3D[], half: [number, number] = [0, 0]): boolean {
  const s = q.clone().project(camera);
  if (Math.abs(s.x) > 1 || Math.abs(s.y) > 1 || Math.abs(s.z) > 1) return false;
  const offs = half[0] || half[1] ? [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] : [[0, 0]];
  return offs.every(([i, j]) => {
    caster.setFromCamera(ndc.set(s.x + i * half[0], s.y + j * half[1]), camera);
    const hit = caster.intersectObjects(occluders, false)[0];
    return !hit || hit.distance >= caster.ray.origin.distanceTo(q) - 0.05;
  });
}

/**
 * A line is shown while any of its 5 samples is seen (G11). With `label` (anchor + text box half size in NDC), the label's
 * own box must be clear too, so it never draws over a wall when only the line's end peeks out (decision 1, B4).
 */
export function lineShown(camera: Camera, a: Vector3, b: Vector3, occluders: Object3D[], label?: { at: Vector3; half: [number, number] }): boolean {
  if (label && !seen(camera, label.at, occluders, label.half)) return false;
  for (let i = 0; i <= 4; i++) if (seen(camera, p.lerpVectors(a, b, i / 4), occluders)) return true;
  return false;
}

/** Plan dimensions on the camera-facing edges; each label fades out (150 ms, G5) when its whole line is covered or off-screen. */
export function DimLabels3D({ W, D }: { W: number; D: number }) {
  return useEditor((s) => s.layers.dimensions) ? <Dims W={W} D={D} /> : null;
}

function Dims({ W, D }: { W: number; D: number }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls);
  const objects = useProject((s) => s.project.floorPlan.objects);
  const [st, setSt] = useState({ e: facingEdges(camera.position, W, D), shown: [true, true] });
  const dirty = useRef(true);
  // Re-check only on a camera, size or plan change, at most once per frame; no raycasts while idle.
  useEffect(() => void (dirty.current = true), [objects, W, D, camera, size]);
  useEffect(() => {
    const c = controls as unknown as EventDispatcher<{ change: object }> | null;
    const f = () => void (dirty.current = true);
    c?.addEventListener('change', f);
    return () => c?.removeEventListener('change', f);
  }, [controls]);
  useFrame(() => {
    if (!dirty.current) return;
    dirty.current = false;
    const occ: Object3D[] = [];
    scene.traverse((o) => o.userData.occ && occ.push(o));
    occ.forEach((o) => o.updateWorldMatrix(true, false)); // a just-committed move may not be rendered yet
    const e = facingEdges(camera.position, W, D);
    const shown = dimLines(W, D, e).map((l) => lineShown(camera, new Vector3(...l.a), new Vector3(...l.b), occ, { at: new Vector3(...l.label), half: [LABEL_HALF_PX[0] / (size.width / 2), LABEL_HALF_PX[1] / (size.height / 2)] }));
    setSt((s) => (s.e.x === e.x && s.e.z === e.z && s.shown[0] === shown[0] && s.shown[1] === shown[1] ? s : { e, shown }));
  });

  return (
    <>
      {dimLines(W, D, st.e).map((l, i) => (
        <group key={i}>
          <Line points={[l.a, l.b]} color="#6b7381" lineWidth={1.5} raycast={() => null} />
          <Html position={l.label} center zIndexRange={[10, 0]}>
            <div className={DIM_LABEL_CLASS} style={{ opacity: st.shown[i] ? 1 : 0, transition: 'opacity 150ms' }}>
              {l.text}
            </div>
          </Html>
        </group>
      ))}
    </>
  );
}
