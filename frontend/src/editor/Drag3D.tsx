import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Plane, Raycaster, Vector2, Vector3, type Group, type Ray } from 'three';
import { create } from 'zustand';
import { FIXTURE_KINDS } from '../domain/catalogue';
import { findInvalidObjectIds, round, snapPt, type Pt } from '../domain/geometry';
import { boxOf, defaultCtx, snapBox, snapPoint, zoneBox, type Box, type SnapCtx } from '../domain/snap';
import type { FloorPlan, FloorPlanObject, ObjectKind, Zone } from '../domain/types';
import { OFF_WALL_KINDS, clampPoint, footprint, insideShift, unionBox, wallClearShift } from '../domain/bounds';
import { useEditor, type Selection, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { closesOutline } from '../domain/zoneShape';
import { addZoneCorner, addZoneShape, finishZoneShape, copyMoved, moveObjects, moveZones, patchZone } from './actions';

/* ------------------------------------------------------------------ */
/* Pure helpers (unit-testable)                                        */
/* ------------------------------------------------------------------ */
/** Merch that can be dragged in 3D; architecture stays put. */
export const DRAG_KINDS: readonly ObjectKind[] = [...FIXTURE_KINDS, 'checkout'];
/** Tools that place by a floor click in 3D: merch, and since PLAN-8 decision 5 pillars and openings (Draw3D listens). */
export const PLACE_TOOLS_3D = ['shelf', 'gondola', 'table', 'checkout', 'pillar', 'window', 'door', 'entrance'] as const;
/** Pointer travel (px) above which R3F no longer counts a click (ThreeEvent.delta); the drag starts past it too. */
export const CLICK_PX = 2;

export const isPlaceTool3D = (t: Tool): t is (typeof PLACE_TOOLS_3D)[number] => (PLACE_TOOLS_3D as readonly Tool[]).includes(t);

export const canDrag3D = (o: Pick<FloorPlanObject, 'kind' | 'locked'>, tool: Tool) =>
  (tool === 'select' || tool === 'move') && DRAG_KINDS.includes(o.kind) && !o.locked;

/** Objects a drag that starts on `o` moves: the selected draggable merch if `o` is selected, else `o` alone (as in 2D). */
export function dragIds(o: FloorPlanObject, sel: Selection, objects: FloorPlanObject[]): string[] {
  if (sel.kind !== 'object' || !sel.ids.includes(o.id)) return [o.id];
  const ids = new Set(sel.ids);
  return objects.filter((x) => ids.has(x.id) && DRAG_KINDS.includes(x.kind) && !x.locked).map((x) => x.id);
}

/** Plan delta of the grabbed object: floor point + grab offset, snapped so its centre lands on the grid (as 2D). */
export function dragDelta(anchor: Pt, offset: Pt, floor: Pt, snap: boolean, boxSnap?: { box: Box; ctx: SnapCtx }): Pt {
  if (snap && boxSnap) {
    // As in 2D: the item's edges and centre snap to the grid or line up with other items (domain/snap.ts).
    const dx = floor.x + offset.x - anchor.x, dy = floor.y + offset.y - anchor.y;
    const b = boxSnap.box;
    const r = snapBox({ minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy }, boxSnap.ctx);
    return { x: round(dx + r.dx, 0.001), y: round(dy + r.dy, 0.001) };
  }
  const p = snapPt({ x: floor.x + offset.x, y: floor.y + offset.y }, snap);
  return { x: p.x - anchor.x, y: p.y - anchor.y };
}

/**
 * A drag delta adjusted like 2D: one freestanding item dropped onto a wall rests flush against its nearer face (with
 * snapping on), and the whole moved group stays on the plan's grid.
 */
export function keepDeltaOnPlan(d: Pt, boxes: Box[], fp: FloorPlan, snap: boolean, wall?: { box: Box; exclude: Set<string> }): Pt {
  let { x, y } = d;
  if (snap && wall) {
    const w = wallClearShift({ minX: wall.box.minX + x, maxX: wall.box.maxX + x, minY: wall.box.minY + y, maxY: wall.box.maxY + y }, fp, wall.exclude);
    x += w.dx;
    y += w.dy;
  }
  const u = unionBox(boxes.map((b) => ({ minX: b.minX + x, maxX: b.maxX + x, minY: b.minY + y, maxY: b.maxY + y })));
  if (u) {
    const k = insideShift(u, fp);
    x += k.dx;
    y += k.dy;
  }
  return { x: round(x, 0.001), y: round(y, 0.001) };
}

/** The objects with the drag preview applied (input for findInvalidObjectIds). */
export function movedObjects(objects: FloorPlanObject[], ids: Set<string>, dx: number, dy: number): FloorPlanObject[] {
  return objects.map((o) => (ids.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o));
}

export const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/* Zones (PLAN-4 decision 1) */
/** Smallest zone side a resize can leave (as the 2D Transformer). */
export const MIN_ZONE = 0.3;
export type ZoneRect = Pick<Zone, 'x' | 'y' | 'width' | 'depth'>;
/** A resize handle: which edge moves on each axis (-1 min edge, 1 max edge, 0 none). */
export interface ZoneHandle { hx: -1 | 0 | 1; hy: -1 | 0 | 1 }
/** Four corners and four edge midpoints. */
export const ZONE_HANDLES: ZoneHandle[] = ([-1, 0, 1] as const).flatMap((hx) => ([-1, 0, 1] as const).filter((hy) => hx || hy).map((hy) => ({ hx, hy })));

/**
 * Zones a press can drag: with Move any zone; with Select only an already selected zone, so a press on an
 * unselected zone (zones often cover the whole floor) still orbits the camera and a click selects it.
 */
export const canDragZone3D = (z: Zone, sel: Selection, tool: Tool) => tool === 'move' || (tool === 'select' && sel.kind === 'zone' && sel.ids.includes(z.id));

/** Zones a drag that starts on `z` moves: all selected zones if `z` is selected, else `z` alone. */
export const zoneDragIds = (z: Zone, sel: Selection): string[] => (sel.kind === 'zone' && sel.ids.includes(z.id) ? sel.ids : [z.id]);

/** Resize handles are shown for exactly one selected rectangle zone (polygon zones move only, as in 2D). */
export const resizableZone = (zones: Zone[], sel: Selection, tool: Tool): Zone | null => {
  if (tool !== 'select' || sel.kind !== 'zone' || sel.ids.length !== 1) return null;
  const z = zones.find((q) => q.id === sel.ids[0]);
  return z && !z.polygon ? z : null;
};

/** Plan position of a handle on a rectangle. */
export const handlePt = (r: ZoneRect, h: ZoneHandle): Pt => ({ x: r.x + (h.hx * r.width) / 2, y: r.y + (h.hy * r.depth) / 2 });

/** Rectangle after dragging handle `h` to plan point `p`: the moved edges snap to the grid, the opposite edges stay, sides ≥ min. */
export function resizeRect(r: ZoneRect, h: ZoneHandle, p: Pt, snap: boolean, min = MIN_ZONE, ctx?: SnapCtx): ZoneRect {
  const q = snap && ctx ? snapPoint(p, ctx).pt : snapPt(p, snap);
  let x0 = r.x - r.width / 2;
  let x1 = r.x + r.width / 2;
  let y0 = r.y - r.depth / 2;
  let y1 = r.y + r.depth / 2;
  if (h.hx < 0) x0 = Math.min(q.x, x1 - min);
  if (h.hx > 0) x1 = Math.max(q.x, x0 + min);
  if (h.hy < 0) y0 = Math.min(q.y, y1 - min);
  if (h.hy > 0) y1 = Math.max(q.y, y0 + min);
  const m = (v: number) => round(v, 0.001);
  return { x: m((x0 + x1) / 2), y: m((y0 + y1) / 2), width: m(x1 - x0), depth: m(y1 - y0) };
}

/** Local 3D zone preview (no project-store writes, no history): the dragged zones' offset, a resized rect, or a Zone-tool draft. */
export interface ZonePreview {
  ids: Set<string> | null;
  d: Pt;
  rect: (ZoneRect & { id: string }) | null;
  draft: { a: Pt; b: Pt } | null;
  /** Free-shape zone: where the next corner would go (follows the pointer on the floor). */
  cursor: Pt | null;
  /** The same point before snapping (closing the shape is judged on it). */
  cursorRaw: Pt | null;
}
export const useZonePreview = create<ZonePreview>(() => ({ ids: null, d: { x: 0, y: 0 }, rect: null, draft: null, cursor: null, cursorRaw: null }));

const FLOOR = new Plane(new Vector3(0, 1, 0), 0);
const hit = new Vector3();
/** Where a ray meets the floor plane y=0, as a plan point (plan y = world z). */
export function floorPt(ray: Ray): Pt | null {
  return ray.intersectPlane(FLOOR, hit) ? { x: hit.x, y: hit.z } : null;
}

/* ------------------------------------------------------------------ */
/* Drag hook                                                           */
/* ------------------------------------------------------------------ */
/**
 * Drag merch on the floor plane. The preview moves the registered groups' transforms directly (no store writes per
 * frame); only a change in the invalid set re-renders. One `moveObjects` on pointer up = one undo step shared with 2D.
 */
export function useDrag3D(groups: Map<string, Group>) {
  const get = useThree((s) => s.get);
  const [previewInvalid, setPreviewInvalid] = useState<Set<string> | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const onPointerDown = useCallback(
    (o: FloorPlanObject, e: ThreeEvent<PointerEvent>) => {
      if (e.button !== 0 || !canDrag3D(o, useEditor.getState().tool)) return;
      const grab = floorPt(e.ray);
      if (!grab) return;
      e.stopPropagation();
      cleanup.current?.();
      const fp = useProject.getState().project.floorPlan;
      const ids = dragIds(o, useEditor.getState().selection, fp.objects);
      const idSet = new Set(ids);
      const snapCtx3 = defaultCtx(fp, idSet); // built once per drag
      const start = fp.objects.filter((x) => idSet.has(x.id));
      const offset = { x: o.x - grab.x, y: o.y - grab.y };
      const { camera, gl, controls } = get();
      const orbit = controls as unknown as { enabled: boolean } | null;
      if (orbit) orbit.enabled = false;

      const sx = e.nativeEvent.clientX;
      const sy = e.nativeEvent.clientY;
      const caster = new Raycaster();
      const ndc = new Vector2();
      let active = false;
      let d = { x: 0, y: 0 };
      let shown = findInvalidObjectIds(fp.objects, fp.widthM, fp.depthM);
      const preview = (dx: number, dy: number) => {
        for (const s of start) groups.get(s.id)?.position.set(s.x + dx, 0, s.y + dy);
      };

      const move = (ev: PointerEvent) => {
        if (!active && Math.hypot(ev.clientX - sx, ev.clientY - sy) <= CLICK_PX) return;
        active = true;
        const r = gl.domElement.getBoundingClientRect();
        ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
        caster.setFromCamera(ndc, camera);
        const p = floorPt(caster.ray);
        if (!p) return;
        const snapOn = useEditor.getState().snap;
        const nd = keepDeltaOnPlan(dragDelta(o, offset, p, snapOn, { box: boxOf(o), ctx: snapCtx3 }), fp.objects.filter((q) => idSet.has(q.id)).map(footprint), fp, snapOn,
          idSet.size === 1 && OFF_WALL_KINDS.includes(o.kind) ? { box: boxOf(o), exclude: idSet } : undefined);
        if (nd.x === d.x && nd.y === d.y) return;
        d = nd;
        preview(d.x, d.y);
        const bad = findInvalidObjectIds(movedObjects(fp.objects, idSet, d.x, d.y), fp.widthM, fp.depthM);
        if (!sameSet(bad, shown)) {
          shown = bad;
          setPreviewInvalid(bad);
        }
      };
      const end = (commit: boolean, alt = false) => {
        cleanup.current?.();
        if (commit && active && (d.x || d.y) && alt) {
          // Alt / Option-drag: the originals stay, copies land at the drop point (one undo step).
          preview(0, 0);
          copyMoved('object', ids, d.x, d.y);
        } else if (commit && active && (d.x || d.y)) {
          moveObjects(ids, d.x, d.y);
          const { selection, select } = useEditor.getState();
          if (!(selection.kind === 'object' && selection.ids.includes(o.id))) select({ kind: 'object', ids: [o.id] });
        } else preview(0, 0);
        setPreviewInvalid(null);
      };
      const up = (ev: PointerEvent) => end(true, ev.altKey);
      const cancel = () => end(false);
      const key = (ev: KeyboardEvent) => ev.key === 'Escape' && cancel();
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', key);
      cleanup.current = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', key);
        if (orbit) orbit.enabled = true;
        cleanup.current = null;
      };
    },
    [get, groups],
  );

  return { onPointerDown, previewInvalid };
}

/* ------------------------------------------------------------------ */
/* Zone edit hook: move, resize, draw                                  */
/* ------------------------------------------------------------------ */
/**
 * Zone move (Select/Move), rectangle resize (handles) and Zone-tool drawing on the floor. Each previews in
 * `useZonePreview` (only the affected zone meshes re-render) and commits once on release through the shared
 * actions (`moveZones`, `patchZone`, `addZoneRect`), so 2D and 3D share undo. Orbit is paused while dragging; Esc cancels.
 */
export function useZoneEdit3D() {
  const get = useThree((s) => s.get);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  /** Follow the pointer on the floor plane after it travels past CLICK_PX; `end(commit, active)` on release/cancel. */
  const track = useCallback(
    (e: ThreeEvent<PointerEvent>, onMove: (p: Pt) => void, end: (commit: boolean, active: boolean, alt: boolean) => void) => {
      e.stopPropagation();
      cleanup.current?.();
      const { camera, gl, controls } = get();
      const orbit = controls as unknown as { enabled: boolean } | null;
      if (orbit) orbit.enabled = false;
      const sx = e.nativeEvent.clientX;
      const sy = e.nativeEvent.clientY;
      const caster = new Raycaster();
      const ndc = new Vector2();
      let active = false;
      const move = (ev: PointerEvent) => {
        if (!active && Math.hypot(ev.clientX - sx, ev.clientY - sy) <= CLICK_PX) return;
        active = true;
        const r = gl.domElement.getBoundingClientRect();
        ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
        caster.setFromCamera(ndc, camera);
        const p = floorPt(caster.ray);
        if (p) onMove(p);
      };
      const finish = (commit: boolean, alt = false) => {
        cleanup.current?.();
        end(commit, active, alt);
      };
      const up = (ev: PointerEvent) => finish(true, ev.altKey);
      const cancel = () => finish(false);
      const key = (ev: KeyboardEvent) => ev.key === 'Escape' && cancel();
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', key);
      cleanup.current = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', key);
        if (orbit) orbit.enabled = true;
        cleanup.current = null;
      };
    },
    [get],
  );

  /** Zone tool: press-drag on the floor (or on a zone) draws a rectangle or an ellipse; with Free shape, a click adds a corner. */
  const onFloorDown = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      if (e.button !== 0 || useEditor.getState().tool !== 'zone') return;
      const g = floorPt(e.ray);
      if (!g) return;
      const a = snapPt(g, useEditor.getState().snap);
      if (useEditor.getState().zoneShape === 'polygon') {
        // A click (not a drag) adds the corner; a click within 0.3 m of the first corner closes the shape.
        track(e, () => {}, (commit, active) => {
          if (!commit || active) return;
          if (closesOutline(useEditor.getState().zoneDraft, g, 0.35)) finishZoneShape(); // judged on the pointer, not the snapped point
          else addZoneCorner(a, 0);
        });
        return;
      }
      let b = a;
      track(
        e,
        (p) => {
          b = snapPt(p, useEditor.getState().snap);
          useZonePreview.setState({ draft: { a, b } });
        },
        (commit, active) => {
          if (commit && active) addZoneShape(useEditor.getState().zoneShape === 'ellipse' ? 'ellipse' : 'rect', a, b);
          useZonePreview.setState({ draft: null });
        },
      );
    },
    [track],
  );

  const onZoneDown = useCallback(
    (z: Zone, e: ThreeEvent<PointerEvent>) => {
      const { tool, selection, snap } = useEditor.getState();
      if (tool === 'zone') return onFloorDown(e);
      if (e.button !== 0 || !canDragZone3D(z, selection, tool)) return;
      const grab = floorPt(e.ray);
      if (!grab) return;
      const ids = zoneDragIds(z, selection);
      const idSet = new Set(ids);
      const zoneCtx3 = defaultCtx(useProject.getState().project.floorPlan, idSet);
      const offset = { x: z.x - grab.x, y: z.y - grab.y };
      let d = { x: 0, y: 0 };
      track(
        e,
        (p) => {
          const plan = useProject.getState().project.floorPlan;
          const nd = keepDeltaOnPlan(dragDelta(z, offset, p, snap, { box: zoneBox(z), ctx: zoneCtx3 }), plan.zones.filter((q) => idSet.has(q.id)).map(zoneBox), plan, false);
          if (nd.x === d.x && nd.y === d.y) return;
          d = nd;
          useZonePreview.setState({ ids: idSet, d });
        },
        (commit, active, alt) => {
          if (commit && active && (d.x || d.y) && alt) copyMoved('zone', ids, d.x, d.y);
          else if (commit && active && (d.x || d.y)) {
            moveZones(ids, d.x, d.y);
            const sel = useEditor.getState().selection;
            if (!(sel.kind === 'zone' && sel.ids.includes(z.id))) useEditor.getState().select({ kind: 'zone', ids: [z.id] });
          }
          useZonePreview.setState({ ids: null, d: { x: 0, y: 0 } });
        },
      );
    },
    [track, onFloorDown],
  );

  const onHandleDown = useCallback(
    (z: Zone, h: ZoneHandle, e: ThreeEvent<PointerEvent>) => {
      if (e.button !== 0) return;
      const grab = floorPt(e.ray);
      if (!grab) return;
      const hp = handlePt(z, h);
      const offset = { x: hp.x - grab.x, y: hp.y - grab.y };
      let r: ZoneRect = z;
      const resizeCtx3 = defaultCtx(useProject.getState().project.floorPlan, new Set([z.id]));
      track(
        e,
        (p) => {
          const nr = resizeRect(z, h, clampPoint({ x: p.x + offset.x, y: p.y + offset.y }, useProject.getState().project.floorPlan), useEditor.getState().snap, MIN_ZONE, resizeCtx3);
          if (nr.x === r.x && nr.y === r.y && nr.width === r.width && nr.depth === r.depth) return;
          r = nr;
          useZonePreview.setState({ rect: { id: z.id, ...r } });
        },
        (commit, active) => {
          if (commit && active && r !== z) patchZone(z.id, { x: r.x, y: r.y, width: r.width, depth: r.depth });
          useZonePreview.setState({ rect: null });
        },
      );
    },
    [track],
  );

  return { onFloorDown, onZoneDown, onHandleDown, track };
}
