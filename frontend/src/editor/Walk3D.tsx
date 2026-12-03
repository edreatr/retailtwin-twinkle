import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Vector3 } from 'three';
import { pointInBox, type Pt } from '../domain/geometry';
import type { FloorPlanObject, ObjectKind } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

/** WASD by physical key (KeyboardEvent.code), so the walk keys sit in the same place on any layout. [strafe, forward] */
const WALK: Record<string, [number, number]> = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
/** Walking pace (m/s); Shift is a brisk walk. */
export const WALK_SPEED = 1.4;
export const WALK_FAST = 3;
/** Body radius (m): how close the eye gets to a wall, pillar or fixture. */
export const BODY_R = 0.25;
const BLOCKERS: ObjectKind[] = ['wall', 'pillar', 'window', 'shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout'];
const OPENINGS: ObjectKind[] = ['door', 'entrance', 'exit'];

/** Walk mode: the 3D view at the Eye level preset. */
export const walkActive = () => {
  const s = useEditor.getState();
  return s.view === '3d' && s.cameraPreset.name === 'eye';
};

const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable]');

/** True when this key event is a walk key in walk mode — the editor shortcuts (W wall, S shelf, …) must then stand aside. */
export const isWalkKey = (e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'target'>) =>
  !!e.code && e.code in WALK && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target) && walkActive();

/** Is the plan point blocked? Walls stop you except through a door/entrance/exit gap; fixtures and pillars always do. */
export function blocked(p: Pt, objects: FloorPlanObject[]): boolean {
  const live = objects.filter((o) => o.visible !== false);
  const inGap = live.some((o) => OPENINGS.includes(o.kind) && pointInBox(p, { ...o, depth: o.depth + 2 * (BODY_R + 0.4), width: Math.max(0.1, o.width - 2 * BODY_R) }));
  return live.some((o) => BLOCKERS.includes(o.kind) && !(o.kind === 'wall' && inGap) && pointInBox(p, o, BODY_R));
}

/** One step on the floor plan: clamped to the plan, sliding along whatever blocks (x then y). Starting inside something never traps you. */
export function walkStep(from: Pt, d: Pt, objects: FloorPlanObject[], W: number, D: number): Pt {
  const clampX = (x: number) => Math.min(W - BODY_R, Math.max(BODY_R, x));
  const clampY = (y: number) => Math.min(D - BODY_R, Math.max(BODY_R, y));
  const stuck = blocked(from, objects);
  const ok = (p: Pt) => stuck || !blocked(p, objects);
  let p = from;
  const px = { x: clampX(p.x + d.x), y: p.y };
  if (ok(px)) p = px;
  const py = { x: p.x, y: clampY(p.y + d.y) };
  if (ok(py)) p = py;
  return p;
}

/** Moves the camera (and the orbit target with it) on WASD while the Eye level preset is on. Drag still looks around. */
export function Walker() {
  const held = useRef(new Set<string>());
  const fast = useRef(false);
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3 } | null;
  const fwd = useRef(new Vector3());

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      fast.current = e.shiftKey;
      if (!isWalkKey(e)) return;
      e.preventDefault();
      held.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => {
      fast.current = e.shiftKey;
      held.current.delete(e.code);
    };
    const clear = () => held.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
    };
  }, []);

  useFrame(({ camera }, dt) => {
    if (!held.current.size) return;
    if (!walkActive()) return void held.current.clear();
    let side = 0;
    let ahead = 0;
    for (const c of held.current) {
      side += WALK[c][0];
      ahead += WALK[c][1];
    }
    if (!side && !ahead) return;
    const f = camera.getWorldDirection(fwd.current).setY(0);
    if (f.lengthSq() < 1e-6) return;
    f.normalize();
    // right = forward × up = (-fz, 0, fx); plan (x, y) is world (x, z)
    const len = Math.hypot(side, ahead);
    const step = ((fast.current ? WALK_FAST : WALK_SPEED) * Math.min(dt, 0.1)) / len;
    const d = { x: (f.x * ahead - f.z * side) * step, y: (f.z * ahead + f.x * side) * step };
    const { floorPlan: fp } = useProject.getState().project;
    const from = { x: camera.position.x, y: camera.position.z };
    const to = walkStep(from, d, fp.objects, fp.widthM, fp.depthM);
    const dx = to.x - from.x;
    const dz = to.y - from.y;
    if (!dx && !dz) return;
    camera.position.x += dx;
    camera.position.z += dz;
    if (controls) {
      controls.target.x += dx;
      controls.target.z += dz;
    }
  });
  return null;
}
