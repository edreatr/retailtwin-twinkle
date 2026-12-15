import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Vector3 } from 'three';
import { pointInBox, type Pt } from '../domain/geometry';
import type { FloorPlan, FloorPlanObject, ObjectKind } from '../domain/types';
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
export const isWalkKey = (e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'target'>, active: boolean = walkActive()) =>
  !!e.code && e.code in WALK && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target) && active;

/** Is the plan point blocked? Walls stop you except through a door/entrance/exit gap; fixtures and pillars always do. */
export function blocked(p: Pt, objects: FloorPlanObject[]): boolean {
  const live = objects.filter((o) => o.visible !== false);
  const inGap = live.some((o) => OPENINGS.includes(o.kind) && pointInBox(p, { ...o, depth: o.depth + 2 * (BODY_R + 0.4), width: Math.max(0.1, o.width - 2 * BODY_R) }));
  return live.some((o) => BLOCKERS.includes(o.kind) && !(o.kind === 'wall' && inGap) && pointInBox(p, o, BODY_R));
}

/** Eye height (m) and how far ahead the look target sits: close, so a drag turns the head instead of orbiting the room. */
export const EYE_H = 1.6;
const LOOK_AHEAD = 0.2;

/**
 * Where Eye level starts: standing just inside the main entrance, looking into the store. The main entrance is the
 * widest visible entrance (then door, then exit). Inside is whichever side of the opening is free to stand on, nearer
 * the middle of the plan when both are. With no opening at all, the middle of the front edge, looking in.
 */
export function eyePose(fp: Pick<FloorPlan, 'widthM' | 'depthM' | 'objects'>): { position: [number, number, number]; target: [number, number, number] } {
  const W = fp.widthM;
  const D = fp.depthM;
  const pose = (p: Pt, dir: Pt) => ({
    position: [p.x, EYE_H, p.y] as [number, number, number],
    target: [p.x + dir.x * LOOK_AHEAD, EYE_H - 0.05, p.y + dir.y * LOOK_AHEAD] as [number, number, number],
  });
  const live = fp.objects.filter((o) => o.visible !== false);
  const pick = (['entrance', 'door', 'exit'] as const)
    .map((k) => live.filter((o) => o.kind === k).sort((a, b) => b.width - a.width || (a.id < b.id ? -1 : 1))[0])
    .find(Boolean);
  if (!pick) return pose({ x: W / 2, y: D - 0.6 }, { x: 0, y: -1 });
  const t = (pick.rotation * Math.PI) / 180;
  const normal = { x: -Math.sin(t), y: Math.cos(t) }; // the opening's local +y in plan coordinates
  const inside = (p: Pt) => p.x > BODY_R && p.x < W - BODY_R && p.y > BODY_R && p.y < D - BODY_R;
  const toMiddle = (s: number) => (W / 2 - pick.x) * normal.x * s + (D / 2 - pick.y) * normal.y * s;
  const sides = [1, -1].sort((a, b) => toMiddle(b) - toMiddle(a));
  // Step in from the opening's face until there is room to stand (a fixture may sit right behind the door).
  for (const s of sides) {
    for (let k = 0; k <= 12; k++) {
      const d = pick.depth / 2 + BODY_R + 0.35 + k * 0.25;
      const p = { x: pick.x + normal.x * s * d, y: pick.y + normal.y * s * d };
      if (inside(p) && !blocked(p, fp.objects)) return pose(p, { x: normal.x * s, y: normal.y * s });
    }
  }
  const s = sides[0];
  const d = pick.depth / 2 + BODY_R + 0.35;
  const p = { x: Math.min(W - BODY_R, Math.max(BODY_R, pick.x + normal.x * s * d)), y: Math.min(D - BODY_R, Math.max(BODY_R, pick.y + normal.y * s * d)) };
  return pose(p, { x: normal.x * s, y: normal.y * s });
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

/**
 * Moves the camera (and the orbit target with it) on WASD while the Eye level preset is on. Drag still looks around.
 * `active` says when eye level is on for a view with its own camera choice (Simulation); left out, the editor's preset decides.
 */
export function Walker({ active }: { active?: boolean } = {}) {
  const on = useRef(active);
  on.current = active;
  const held = useRef(new Set<string>());
  const fast = useRef(false);
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3 } | null;
  const fwd = useRef(new Vector3());

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      fast.current = e.shiftKey;
      if (!isWalkKey(e, on.current ?? walkActive())) return;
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
    if (!(on.current ?? walkActive())) return void held.current.clear();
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
