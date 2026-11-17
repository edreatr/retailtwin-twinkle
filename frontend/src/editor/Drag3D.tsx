import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Plane, Raycaster, Vector2, Vector3, type Group, type Ray } from 'three';
import { findInvalidObjectIds, snapPt, type Pt } from '../domain/geometry';
import type { FloorPlanObject, ObjectKind } from '../domain/types';
import { useEditor, type Selection, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { moveObjects, placeObject } from './actions';

/* ------------------------------------------------------------------ */
/* Pure helpers (unit-testable)                                        */
/* ------------------------------------------------------------------ */
/** Merch that can be dragged in 3D; architecture stays put. */
export const DRAG_KINDS: ObjectKind[] = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
/** Tools that place by a floor click in 3D (PLAN-3 decision 5: merch only). */
export const PLACE_TOOLS_3D = ['shelf', 'gondola', 'fixture'] as const;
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
export function dragDelta(anchor: Pt, offset: Pt, floor: Pt, snap: boolean): Pt {
  const p = snapPt({ x: floor.x + offset.x, y: floor.y + offset.y }, snap);
  return { x: p.x - anchor.x, y: p.y - anchor.y };
}

/** The objects with the drag preview applied (input for findInvalidObjectIds). */
export function movedObjects(objects: FloorPlanObject[], ids: Set<string>, dx: number, dy: number): FloorPlanObject[] {
  return objects.map((o) => (ids.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o));
}

export const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

const FLOOR = new Plane(new Vector3(0, 1, 0), 0);
const hit = new Vector3();
/** Where a ray meets the floor plane y=0, as a plan point (plan y = world z). */
export function floorPt(ray: Ray): Pt | null {
  return ray.intersectPlane(FLOOR, hit) ? { x: hit.x, y: hit.z } : null;
}

/** Floor/zone click: with a 3D place tool active, place there. Returns false when no place tool is active. */
export function placeAt3D(e: ThreeEvent<MouseEvent>): boolean {
  const tool = useEditor.getState().tool;
  if (!isPlaceTool3D(tool)) return false;
  placeObject(tool, { x: e.point.x, y: e.point.z });
  return true;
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
        const nd = dragDelta(o, offset, p, useEditor.getState().snap);
        if (nd.x === d.x && nd.y === d.y) return;
        d = nd;
        preview(d.x, d.y);
        const bad = findInvalidObjectIds(movedObjects(fp.objects, idSet, d.x, d.y), fp.widthM, fp.depthM);
        if (!sameSet(bad, shown)) {
          shown = bad;
          setPreviewInvalid(bad);
        }
      };
      const end = (commit: boolean) => {
        cleanup.current?.();
        if (commit && active && (d.x || d.y)) {
          moveObjects(ids, d.x, d.y);
          const { selection, select } = useEditor.getState();
          if (!(selection.kind === 'object' && selection.ids.includes(o.id))) select({ kind: 'object', ids: [o.id] });
        } else preview(0, 0);
        setPreviewInvalid(null);
      };
      const up = () => end(true);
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
