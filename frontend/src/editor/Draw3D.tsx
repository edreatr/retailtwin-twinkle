import { useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useEffect } from 'react';
import { Raycaster, Vector2, type Camera, type Material, type Mesh, type Object3D } from 'three';
import { create } from 'zustand';
import { CATALOGUE } from '../domain/catalogue';
import { GONDOLA_SIZES } from '../domain/gondola';
import { dist, rad, type Pt } from '../domain/geometry';
import { makeObject } from '../domain/sample';
import type { FloorPlan, FloorPlanObject, ObjectKind } from '../domain/types';
import { useEditor, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { addWall, placeObject, placement, useWallChain, wallClick } from './actions';
import { floorPt, isPlaceTool3D } from './Drag3D';
import { snapWallPoint, wallClickPoint, wallEnd, type WallSnap } from './wallDraw';

/* ------------------------------------------------------------------ */
/* Pure helpers (unit-testable)                                        */
/* ------------------------------------------------------------------ */
/** Pointer travel (client px) at or below which a press is a click (as Walkpath3D). */
export const DRAW_CLICK_PX = 4;
/** G4: the snap radius is 10 screen px at the cursor, never more than 0.5 m. */
const SNAP_PX = 10;
const SNAP_MAX_M = 0.5;
const GREEN = '#547a65';

/** Tools that take floor clicks through the canvas listener: the Wall tool and the 8 place tools (G9). */
export const isDrawTool3D = (t: Tool) => t === 'wall' || isPlaceTool3D(t);

/** Plan point under the pointer: a hit on a wall face drops straight down to the floor (`onWall`); otherwise the floor plane y = 0 (G9). */
export function pointerPlan(caster: Raycaster, walls: Object3D[]): (Pt & { onWall?: boolean }) | null {
  const hit = caster.intersectObjects(walls, false)[0];
  return hit ? { x: hit.point.x, y: hit.point.z, onWall: true } : floorPt(caster.ray);
}

const rc = new Raycaster();
/** 10 screen px at the cursor (NDC `ndc`, canvas `widthPx` wide) in floor metres, capped at 0.5 m (G4). */
export function snapRadiusM(camera: Camera, ndc: Vector2, widthPx: number): number {
  rc.setFromCamera(ndc, camera);
  const a = floorPt(rc.ray);
  rc.setFromCamera(new Vector2(ndc.x + (2 * SNAP_PX) / widthPx, ndc.y), camera);
  const b = floorPt(rc.ray);
  return a && b ? Math.min(SNAP_MAX_M, dist(a, b)) : SNAP_MAX_M;
}

/** Inside the plan, or on a wall face (a perimeter wall's outer face lies just outside the plan). */
export const onPlan = (p: Pt & { onWall?: boolean }, fp: Pick<FloorPlan, 'widthM' | 'depthM'>) => !!p.onWall || (p.x >= 0 && p.y >= 0 && p.x <= fp.widthM && p.y <= fp.depthM);

/** What placeObject would add at `raw` (same `placement`, size and gondola pick), for the see-through ghost. */
export function ghostObject(kind: ObjectKind, raw: Pt, fp: FloorPlan, snap: boolean, pick: ReturnType<typeof useEditor.getState>['gondolaPick']): FloorPlanObject {
  const { x, y, rotation, depth } = placement(kind, raw, fp, snap);
  const gondola = kind === 'gondola' ? { ...GONDOLA_SIZES[pick.size], finish: pick.finish } : {};
  return makeObject(kind, x, y, { id: 'ghost', rotation, depth, height: CATALOGUE[kind].height, ...gondola });
}

/** See-through ghost materials: each mesh gets a cached transparent clone; the shared module materials are never touched. */
const clones = new WeakMap<Material, Material>();
const isClone = new WeakSet<Material>();
const ghostMat = (m: Material) => {
  if (isClone.has(m)) return m;
  let c = clones.get(m);
  if (!c) {
    c = m.clone();
    c.transparent = true;
    c.depthWrite = false;
    clones.set(m, c);
    isClone.add(c);
  }
  c.opacity = 0.45 * m.opacity; // follows the live opacity (round-7 wall fade mutates the shared window/door materials)
  return c;
};
export function ghostify(root: Object3D) {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.material = Array.isArray(m.material) ? m.material.map(ghostMat) : ghostMat(m.material);
    m.castShadow = false;
    m.raycast = () => {};
  });
}

/* ------------------------------------------------------------------ */
/* Wall gesture (T5): the 2D rules from wallDraw.ts and the shared chain */
/* ------------------------------------------------------------------ */
type WallOpts = { radiusM: number; shift?: boolean };
/** Live 3D draw state: cursor plan point, wall preview segment, snap marker, place ghost. */
export const useDraw3D = create<{ drag: Pt | null; seg: { a: Pt; b: Pt } | null; snap: WallSnap | null; ghost: FloorPlanObject | null }>(() => ({ drag: null, seg: null, snap: null, ghost: null }));

const plan = () => useProject.getState().project.floorPlan;
const opts = (o: WallOpts) => ({ snap: useEditor.getState().snap, ...o });

/** The place ghost at raw plan point `p`, or null off the plan. */
const ghostAt = (kind: ObjectKind, p: Pt & { onWall?: boolean }) => {
  const { snap, gondolaPick } = useEditor.getState();
  return onPlan(p, plan()) ? ghostObject(kind, p, plan(), snap, gondolaPick) : null;
};
/** B6: a place-angle change redraws the ghost at the last pointer point (`last()`), with no mouse move. Returns the unsubscribe. */
export const followPlaceRotation = (kind: ObjectKind, last: () => (Pt & { onWall?: boolean }) | null) =>
  useEditor.subscribe((s, prev) => {
    const p = last();
    if (p && s.placeRotation !== prev.placeRotation) useDraw3D.setState({ ghost: ghostAt(kind, p) });
  });

/** Left press under the Wall tool: with no open chain it may start a press-drag wall (as 2D). */
export function wallDown(raw: Pt, o: WallOpts) {
  useDraw3D.setState({ drag: useWallChain.getState().last ? null : snapWallPoint(raw, plan(), opts(o)).pt });
}

/** Release: a press-drag of 0.3 m or more makes one wall; anything else is a click on the chain. */
export function wallUp(raw: Pt, o: WallOpts): ReturnType<typeof wallClick> {
  const a = useDraw3D.getState().drag;
  useDraw3D.setState({ drag: null });
  if (a && addWall(a, wallEnd(a, raw, plan(), opts(o)).pt)) return 'wall';
  return wallClick(wallClickPoint(useWallChain.getState(), raw, plan(), opts(o)).pt);
}

/** The preview: the segment from the drag start or the chain's last point to the snapped cursor, and the snap for the marker. */
export function wallPreview(raw: Pt, o: WallOpts): { seg: { a: Pt; b: Pt } | null; snap: WallSnap } {
  const prev = useDraw3D.getState().drag ?? useWallChain.getState().last;
  const snap = prev ? wallEnd(prev, raw, plan(), opts(o)) : snapWallPoint(raw, plan(), opts(o));
  return { seg: prev ? { a: prev, b: snap.pt } : null, snap };
}

/* ------------------------------------------------------------------ */
/* Canvas listener + previews                                          */
/* ------------------------------------------------------------------ */
/**
 * Wall and place tools in 3D: one canvas-level listener (as Walkpath3D), so walls and fixtures never take the click.
 * Moves update only the small preview store; clicks go through the shared actions (one undo step each).
 */
export function DrawTool3D({ tool }: { tool: Tool }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const el = get().gl.domElement;
    const caster = new Raycaster();
    const ndc = new Vector2();
    let down: { x: number; y: number } | null = null;
    const walls: Object3D[] = [];
    let last: (Pt & { onWall?: boolean }) | null = null; // the last raw plan point, for the place-angle refresh
    const at = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      const { camera, scene } = get();
      caster.setFromCamera(ndc, camera);
      walls.length = 0;
      scene.traverse((o) => o.userData.wall && walls.push(o));
      const p = pointerPlan(caster, walls);
      return p && { p, o: { radiusM: snapRadiusM(camera, ndc, r.width), shift: ev.shiftKey } };
    };
    const onMove = (ev: PointerEvent) => {
      const h = at(ev);
      if (tool === 'wall') return useDraw3D.setState(h ? wallPreview(h.p, h.o) : { seg: null, snap: null });
      last = h && h.p;
      useDraw3D.setState({ ghost: last && ghostAt(tool as ObjectKind, last) });
    };
    const onDown = (ev: PointerEvent) => {
      down = ev.button === 0 ? { x: ev.clientX, y: ev.clientY } : null;
      const h = down && tool === 'wall' && at(ev);
      if (h) wallDown(h.p, h.o);
    };
    const onUp = (ev: PointerEvent) => {
      const d = down;
      down = null;
      if (!d || ev.button !== 0) return;
      const h = at(ev);
      if (tool === 'wall') {
        if (h) wallUp(h.p, h.o);
        else useDraw3D.setState({ drag: null });
      } else if (h && onPlan(h.p, plan()) && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) <= DRAW_CLICK_PX) placeObject(tool as ObjectKind, h.p);
      onMove(ev);
    };
    const clear = () => {
      last = null;
      useDraw3D.setState({ seg: null, snap: null, ghost: null });
    };
    // Esc / Enter end the chain in EditorPage: drop the stale preview segment
    const unsub = useWallChain.subscribe((s) => !s.last && !useDraw3D.getState().drag && useDraw3D.setState({ seg: null }));
    const unsubAngle = tool === 'wall' ? () => {} : followPlaceRotation(tool as ObjectKind, () => last);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointerleave', clear);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', clear);
      unsub();
      unsubAngle();
      useDraw3D.setState({ drag: null, seg: null, snap: null, ghost: null });
    };
  }, [get, tool]);
  return tool === 'wall' ? <WallGhost /> : null;
}

const noRay = () => {};

/** The wall being drawn: full wall height at 40% opacity (G3), its live length by the cursor, and the snap marker. */
function WallGhost() {
  const seg = useDraw3D((s) => s.seg);
  const snap = useDraw3D((s) => s.snap);
  const H = useProject((s) => s.project.floorPlan.wallHeight);
  const len = seg ? dist(seg.a, seg.b) : 0;
  return (
    <>
      {seg && len > 0 && (
        <mesh position={[(seg.a.x + seg.b.x) / 2, H / 2, (seg.a.y + seg.b.y) / 2]} rotation={[0, -Math.atan2(seg.b.y - seg.a.y, seg.b.x - seg.a.x), 0]} raycast={noRay}>
          <boxGeometry args={[len, H, 0.2]} />
          <meshStandardMaterial color="#e8e6e1" transparent opacity={0.4} depthWrite={false} />
        </mesh>
      )}
      {seg && len > 0 && (
        <Html position={[seg.b.x, 0, seg.b.y]} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap pl-3 pt-3 text-[11px] font-semibold text-[#547a65]">{`${len.toFixed(2)} m`}</div>
        </Html>
      )}
      {snap && <SnapMarker s={snap} />}
    </>
  );
}

/** Ring = a wall end, tick across the wall = its centreline, square = a pillar face (decision 4). Grid and raw show none. */
function SnapMarker({ s }: { s: WallSnap }) {
  const wallRot = useProject((st) => (s.kind === 'line' ? st.project.floorPlan.objects.find((o) => o.id === s.refId)?.rotation ?? 0 : 0));
  if (s.kind !== 'end' && s.kind !== 'line' && s.kind !== 'pillar') return null;
  return (
    <group position={[s.pt.x, 0.03, s.pt.y]} rotation={[-Math.PI / 2, 0, s.kind === 'line' ? -rad(wallRot) : s.kind === 'pillar' ? Math.PI / 4 : 0]} userData={{ marker: true }}>
      <mesh renderOrder={20} raycast={noRay}>
        {s.kind === 'end' && <ringGeometry args={[0.13, 0.18, 32]} />}
        {s.kind === 'pillar' && <ringGeometry args={[0.13, 0.19, 4]} />}
        {s.kind === 'line' && <planeGeometry args={[0.05, 0.45]} />}
        <meshBasicMaterial color={GREEN} depthWrite={false} transparent />
      </mesh>
    </group>
  );
}
