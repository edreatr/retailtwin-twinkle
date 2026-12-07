import { isDoorKind, renamedDoor, type DoorKind } from '../domain/doorTypes';
import { extendAtJoints, isClosingClick, MIN_WALL_M } from './wallDraw';
import { GONDOLA_SIZES, type GondolaFinish, type GondolaSize } from '../domain/gondola';
import { create } from 'zustand';
import { CATALOGUE, FIXTURE_KINDS } from '../domain/catalogue';
import { CATEGORY_COLORS, uid } from '../domain/categories';
import { clamp, corners, dist, pointInBox, rad, round, snapPt, snapToWall, translateZone, type Pt } from '../domain/geometry';
import { nearestPickable, pickPoint, sameTile } from '../domain/tiles';
import { makeObject } from '../domain/sample';
import { closesOutline, ellipsePoints, polygonZoneGeometry } from '../domain/zoneShape';
import { boxOf, defaultCtx, snapBox, type SnapCtx, type SnapResult } from '../domain/snap';
import { OFF_WALL_KINDS, clampPoint, footprint, insideShift, wallClearShift } from '../domain/bounds';
import type { FloorPlan, FloorPlanObject, ObjectKind, Walkpath, Zone } from '../domain/types';
import { EDIT_KEYS, withEdits } from '../domain/clientForm';
import { setDraftCommit, useEditor, type Selection, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const edit = (fn: Parameters<ReturnType<typeof useProject.getState>['editLayout']>[0], history = true) =>
  useProject.getState().editLayout(fn, { history });

export function addObject(o: FloorPlanObject) {
  edit((l) => ({ ...l, objects: [...l.objects, o] }));
  useEditor.getState().select({ kind: 'object', ids: [o.id] });
}

/** Fields the simulation never reads: editing only these keeps results and scenarios up to date. */
const LABEL_KEYS = new Set(['name', 'description']);
const labelsOnly = (patch: object) => Object.keys(patch).length > 0 && Object.keys(patch).every((k) => LABEL_KEYS.has(k));

export function patchObjects(ids: string[], patch: Partial<FloorPlanObject>, history = true) {
  const set = new Set(ids);
  useProject.getState().editLayout((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) ? { ...o, ...patch } : o)) }), { history, labelsOnly: labelsOnly(patch) });
}

/** Change the type of the doors among `ids` (entrance & exit, exit only, inside door), as one undo step. Size and
 *  position stay; a default name follows the new type. Other objects in `ids` are left alone. */
export function setDoorType(ids: string[], kind: DoorKind) {
  const set = new Set(ids);
  edit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) && isDoorKind(o.kind) && o.kind !== kind ? { ...o, kind, name: renamedDoor(o.name, kind) } : o)) }));
}

/** Per-object patches (e.g. after a drag/transform of several nodes). */
export function patchObjectsEach(patches: Record<string, Partial<FloorPlanObject>>) {
  edit((l) => ({ ...l, objects: l.objects.map((o) => (patches[o.id] ? { ...o, ...patches[o.id] } : o)) }));
}

/** Where placeObject would put a `kind` at `raw` (pure; the 3D ghost uses it). Openings snap into the nearest wall. */
export function placement(kind: ObjectKind, raw: Pt, fp: FloorPlan, snap: boolean, ctx?: SnapCtx): { x: number; y: number; rotation: number; depth: number; snap?: SnapResult } {
  let rotation = ['shelf', 'gondola', 'fixture', 'table', 'checkout'].includes(kind) ? useEditor.getState().placeRotation : 0; // PLAN-9 decision 7
  let depth = CATALOGUE[kind].depth;
  // Freestanding items: their edges snap to the grid or line up with neighbours (domain/snap.ts); openings go into walls below.
  let pos = snapPt(raw, snap);
  let snapped: SnapResult | undefined;
  const size = kind === 'gondola' ? GONDOLA_SIZES[useEditor.getState().gondolaPick.size] : CATALOGUE[kind];
  if (snap) {
    snapped = snapBox(boxOf({ x: raw.x, y: raw.y, width: size.width, depth: size.depth, rotation }), ctx ?? defaultCtx(fp));
    pos = { x: round(raw.x + snapped.dx, 0.001), y: round(raw.y + snapped.dy, 0.001) };
    // Dropped on a wall: sit flush against its nearer face instead of inside it.
    if (OFF_WALL_KINDS.includes(kind)) {
      const w = wallClearShift(boxOf({ ...pos, width: size.width, depth: size.depth, rotation }), fp);
      if (w.dx || w.dy) {
        pos = { x: round(pos.x + w.dx, 0.001), y: round(pos.y + w.dy, 0.001) };
        snapped = { ...snapped, dx: snapped.dx + w.dx, dy: snapped.dy + w.dy, guides: [...snapped.guides.filter((g) => !w.guides.some((h) => h.axis === g.axis)), ...w.guides], corners: [], centre: undefined };
      }
    }
  }
  // Never off the plan: the whole footprint stays on the grid (openings by their centre line, in the wall).
  const fpBox = footprint({ kind, ...pos, width: size.width, depth: size.depth, rotation });
  const ins = insideShift(fpBox, fp);
  if (ins.dx || ins.dy) pos = { x: round(pos.x + ins.dx, 0.001), y: round(pos.y + ins.dy, 0.001) };
  if (['entrance', 'exit', 'door', 'window'].includes(kind)) {
    const hit = snapToWall(raw, fp.objects.filter((o) => o.kind === 'wall'));
    if (hit) {
      pos = { x: round(hit.x, 0.05), y: round(hit.y, 0.05) };
      rotation = hit.rotation;
      // keep openings flush with the wall they sit in
      const wall = fp.objects.find((o) => o.kind === 'wall' && pointInBox(hit, o, 0.05));
      if (wall && kind !== 'window') depth = Math.max(depth, wall.depth);
      snapped = undefined;
    }
  }
  return { ...pos, rotation, depth, ...(snapped && { snap: snapped }) };
}

export const OPENING_KINDS: ObjectKind[] = ['entrance', 'exit', 'door', 'window'];

/** Where an opening (window, door, entrance) dragged to `p` sits: on the nearest wall's centre line, turned to match
 *  it, when a wall is within 0.8 m (the same rule as placing one); null when no wall is close. */
export function openingOnWall(o: Pick<FloorPlanObject, 'kind' | 'id'>, p: Pt, fp: FloorPlan): { x: number; y: number; rotation: number } | null {
  if (!OPENING_KINDS.includes(o.kind)) return null;
  const hit = snapToWall(p, fp.objects.filter((w) => w.kind === 'wall' && w.visible !== false && w.id !== o.id));
  return hit ? { x: round(hit.x, 0.05), y: round(hit.y, 0.05), rotation: hit.rotation } : null;
}

/** Place a new object at a plan point (2D click or 3D floor click). */
export function placeObject(kind: ObjectKind, raw: Pt, ctx?: SnapCtx) {
  const fp = useProject.getState().project.floorPlan;
  const base = CATALOGUE[kind];
  const { rotation, depth, snap: _s, ...pos } = placement(kind, raw, fp, useEditor.getState().snap, ctx);
  const n = fp.objects.filter((o) => o.kind === kind).length + 1;
  const pick = useEditor.getState().gondolaPick;
  const gondola = kind === 'gondola' ? { ...GONDOLA_SIZES[pick.size], finish: pick.finish } : {}; // PLAN-7 G4
  addObject(makeObject(kind, pos.x, pos.y, { name: `${base.label} ${n}`, rotation, depth, height: kind === 'wall' ? fp.wallHeight : base.height, provenance: 'user', locked: false, ...gondola })); // only imported or sample architecture starts locked
}

/** Move objects by (dx, dy) metres as one undo step; locked objects stay put. Shared by 2D and 3D drags. */
export function moveObjects(ids: string[], dx: number, dy: number) {
  const set = new Set(ids);
  edit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) && !o.locked ? { ...o, x: round(o.x + dx, 0.001), y: round(o.y + dy, 0.001) } : o)) }));
}

const rotatable = (o: FloorPlanObject) => !o.locked && FIXTURE_KINDS.includes(o.kind);

/** Pure: rotate the unlocked fixtures among `ids` by stepDeg about the centre of the box around their rotated footprints (plan is y-down). */
export function rotateGroup(objects: FloorPlanObject[], ids: string[], stepDeg: number): FloorPlanObject[] {
  const set = new Set(ids);
  const turn = objects.filter((o) => set.has(o.id) && rotatable(o));
  if (!turn.length) return objects;
  const pts = turn.flatMap((o) => corners(o));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const c = Math.cos(rad(stepDeg));
  const s = Math.sin(rad(stepDeg));
  return objects.map((o) => {
    if (!turn.includes(o)) return o;
    const dx = o.x - cx;
    const dy = o.y - cy;
    return { ...o, x: round(cx + dx * c - dy * s, 1e-6), y: round(cy + dx * s + dy * c, 1e-6), rotation: (((o.rotation + stepDeg) % 360) + 360) % 360 };
  });
}

const PLACE_TOOLS: Tool[] = ['shelf', 'gondola', 'table'];

/** True when the selection has an unlocked rotatable item, or a place tool that takes an angle is active. */
export function canRotate(selection: Selection, objects: FloorPlanObject[], tool: Tool): boolean {
  if (PLACE_TOOLS.includes(tool)) return true;
  return selection.kind === 'object' && objects.some((o) => selection.ids.includes(o.id) && rotatable(o));
}

/** R / Shift+R and the Inspector buttons: the place angle with a place tool, else the selection as one undo step. */
export function rotateSelection(stepDeg: 45 | -45) {
  const ed = useEditor.getState();
  if (PLACE_TOOLS.includes(ed.tool)) return ed.setPlaceRotation(ed.placeRotation + stepDeg);
  rotateSelected(stepDeg);
}

/** Turn the selection as one undo step whatever the tool (the Inspector buttons); no edit when nothing would turn. */
export function rotateSelected(stepDeg: 45 | -45) {
  const { selection } = useEditor.getState();
  if (!canRotate(selection, useProject.getState().project.floorPlan.objects, 'select')) return;
  edit((l) => ({ ...l, objects: rotateGroup(l.objects, selection.ids, stepDeg) }));
}

/** A zone's name, description and brands are labels only: the simulation reads a zone's shape, category and whether it
 *  is staff only, never its name. Editing a pre-filled value makes it the user's own ("Your numbers"). */
export function patchZone(id: string, patch: Partial<Zone>) {
  const keys = Object.keys(patch);
  const labels = keys.length > 0 && keys.every((k) => LABEL_KEYS.has(k) || k === 'brands' || k === 'from');
  useProject.getState().editLayout((l) => ({ ...l, zones: l.zones.map((z) => (z.id === id ? withEdits(z, { ...z, ...patch }, EDIT_KEYS.zone) : z)) }), { labelsOnly: labels });
}

export function patchPath(id: string, patch: Partial<Walkpath>) {
  edit((l) => ({ ...l, walkpaths: l.walkpaths.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));
}

export function insertPathNode(id: string, index: number, pt: Pt) {
  edit((l) => ({ ...l, walkpaths: l.walkpaths.map((w) => (w.id === id ? { ...w, nodes: [...w.nodes.slice(0, index), pt, ...w.nodes.slice(index)] } : w)) }));
}

/** Remove a node; a path keeps at least 2 nodes. */
export function removePathNode(id: string, index: number) {
  edit((l) => ({ ...l, walkpaths: l.walkpaths.map((w) => (w.id === id && w.nodes.length > 2 ? { ...w, nodes: w.nodes.filter((_, j) => j !== index) } : w)) }));
}

/** Append nodes to the end of a path. */
export function extendPath(id: string, nodes: Pt[]) {
  if (nodes.length) edit((l) => ({ ...l, walkpaths: l.walkpaths.map((w) => (w.id === id ? { ...w, nodes: [...w.nodes, ...nodes] } : w)) }));
}

/* Walkpaths on tiles (PLAN-5 §2.2): one implementation for 2D and 3D. */

/** Walkpath click at a plan point. 'repeat' = it lands on the last point's tile (R4: 2D lets a double-click finish, 3D finishes). */
export function addDraftPoint(raw: Pt): 'added' | 'repeat' | 'refused' {
  const { draftPath, extendPathId, pathMode, snap, setDraftPath } = useEditor.getState();
  const fp = useProject.getState().project.floorPlan;
  const ext = extendPathId ? fp.walkpaths.find((w) => w.id === extendPathId) : undefined;
  const last = draftPath[draftPath.length - 1] ?? ext?.nodes[ext.nodes.length - 1];
  if (last && sameTile(last, raw)) return 'repeat';
  const p = pickPoint(raw, fp, pathMode, snap);
  if (!p) return 'refused';
  // Paths may branch: a click on another walkpath joins it exactly, at the nearest point of its centre line.
  const j = junctionAt(raw, fp.walkpaths.filter((w) => w.id !== extendPathId));
  setDraftPath([...draftPath, j ?? p]);
  return 'added';
}

/** The nearest point on a walkpath's centre line, if `raw` lies inside that path's corridor (a branch or join point). */
export function junctionAt(raw: Pt, paths: Walkpath[]): Pt | null {
  let best: Pt | null = null;
  let bestD = Infinity;
  for (const w of paths) {
    for (let i = 1; i < w.nodes.length; i++) {
      const a = w.nodes[i - 1], b = w.nodes[i];
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = l2 ? clamp(((raw.x - a.x) * (b.x - a.x) + (raw.y - a.y) * (b.y - a.y)) / l2, 0, 1) : 0;
      const q = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      const d = dist(raw, q);
      if (d <= w.width / 2 && d < bestD) [best, bestD] = [{ x: round(q.x, 0.001), y: round(q.y, 0.001) }, d];
    }
  }
  return best;
}

/** Double-click / Enter: commit the draft, then edit it in Select (R2). */
export function finishWalkpath() {
  const ed = useEditor.getState();
  if (ed.finishDraft()) ed.setTool('select');
}

/** Move one node to the picked tile (the path's own mode decides what is pickable). False = refused, nothing changed. */
export function movePathNode(id: string, index: number, raw: Pt): boolean {
  const fp = useProject.getState().project.floorPlan;
  const w = fp.walkpaths.find((q) => q.id === id);
  const p = w && pickPoint(raw, fp, w.mode, useEditor.getState().snap);
  if (!w || !p) return false;
  const cur = w.nodes[index];
  if (cur && cur.x === p.x && cur.y === p.y) return true;
  patchPath(id, { nodes: w.nodes.map((q, j) => (j === index ? p : q)) });
  return true;
}

/** Insert a node on the segment nearest raw, at the nearest pickable tile centre (B4). */
export function insertPathNodeAt(id: string, raw: Pt) {
  const fp = useProject.getState().project.floorPlan;
  const w = fp.walkpaths.find((q) => q.id === id);
  if (!w || w.nodes.length < 2) return;
  const p = useEditor.getState().snap ? nearestPickable(raw, fp, w.mode) : pickPoint(raw, fp, w.mode, false);
  if (!p) return;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < w.nodes.length - 1; i++) {
    const a = w.nodes[i];
    const b = w.nodes[i + 1];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? clamp(((raw.x - a.x) * (b.x - a.x) + (raw.y - a.y) * (b.y - a.y)) / l2, 0, 1) : 0;
    const d = dist(raw, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    if (d < bestD) [best, bestD] = [i, d];
  }
  insertPathNode(id, best + 1, p);
}

/* Catalogue (PLAN-5 §2.3) */

/** Select every item of a kind (the camera is left alone). */
export function selectKind(kind: ObjectKind) {
  const ids = useProject.getState().project.floorPlan.objects.filter((o) => o.kind === kind).map((o) => o.id);
  useEditor.getState().select({ kind: 'object', ids });
}

/** Shared size edit: unlocked items only, one undo step. Returns how many changed and how many were skipped as locked. */
export function resizeObjects(ids: string[], patch: Partial<Pick<FloorPlanObject, 'width' | 'depth' | 'height'>>): { changed: number; skipped: number } {
  const set = new Set(ids);
  const objs = useProject.getState().project.floorPlan.objects.filter((o) => set.has(o.id));
  const skipped = objs.filter((o) => o.locked).length;
  const changed = objs.length - skipped;
  if (changed) edit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) && !o.locked ? { ...o, ...patch } : o)) }));
  return { changed, skipped };
}

/** Move zones (and their polygons) by (dx, dy) metres as one undo step. Shared by 2D and 3D drags. */
export function moveZones(ids: string[], dx: number, dy: number) {
  const set = new Set(ids);
  edit((l) => ({ ...l, zones: l.zones.map((z) => (set.has(z.id) ? translateZone(z, dx, dy) : z)) }));
}

/** Draw a rectangle zone between two plan points (2D or 3D Zone tool). Each new zone gets the next colour of the
 *  palette so neighbouring zones are told apart; its category is picked in the Inspector. */
export function addZoneRect(a0: Pt, b0: Pt) {
  const plan = useProject.getState().project.floorPlan;
  const a = clampPoint(a0, plan), b = clampPoint(b0, plan); // a zone is drawn on the plan only
  if (Math.abs(b.x - a.x) <= 0.5 || Math.abs(b.y - a.y) <= 0.5) return;
  const zones = plan.zones;
  const used = new Set(zones.map((z) => z.color));
  const color = CATEGORY_COLORS.find((c) => !used.has(c)) ?? CATEGORY_COLORS[zones.length % CATEGORY_COLORS.length];
  addZone({ id: uid('zone'), name: `Zone ${zones.length + 1}`, categoryId: null, color, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width: Math.abs(b.x - a.x), depth: Math.abs(b.y - a.y) });
}

/** A zone of the given shape between two dragged corners: a rectangle, or the ellipse that fits that box. */
export function addZoneShape(shape: 'rect' | 'ellipse', a0: Pt, b0: Pt) {
  if (shape === 'rect') return addZoneRect(a0, b0);
  const plan = useProject.getState().project.floorPlan;
  const a = clampPoint(a0, plan), b = clampPoint(b0, plan);
  if (Math.abs(b.x - a.x) <= 0.5 || Math.abs(b.y - a.y) <= 0.5) return;
  addZonePolygon(ellipsePoints(a, b));
}

/** A free-shape (or ellipse) zone from its outline; nothing when it is too small. Returns whether a zone was added. */
export function addZonePolygon(pts: Pt[]): boolean {
  const plan = useProject.getState().project.floorPlan;
  const g = polygonZoneGeometry(pts.map((p) => clampPoint(p, plan)));
  if (!g) return false;
  const zones = plan.zones;
  const used = new Set(zones.map((z) => z.color));
  const color = CATEGORY_COLORS.find((c) => !used.has(c)) ?? CATEGORY_COLORS[zones.length % CATEGORY_COLORS.length];
  addZone({ id: uid('zone'), name: `Zone ${zones.length + 1}`, categoryId: null, color, ...g });
  return true;
}

/** Free-shape zone drawing: corners are added by clicks and kept in the editor until the shape is closed. */
export const zoneDraftOpen = () => useEditor.getState().tool === 'zone' && useEditor.getState().zoneDraft.length > 0;
export function addZoneCorner(p0: Pt, closeTolM: number) {
  const { zoneDraft, setZoneDraft } = useEditor.getState();
  const p = clampPoint(p0, useProject.getState().project.floorPlan);
  if (closesOutline(zoneDraft, p, closeTolM)) return void finishZoneShape();
  const last = zoneDraft[zoneDraft.length - 1];
  if (last && Math.hypot(last.x - p.x, last.y - p.y) < 1e-6) return; // a double-click's second click
  setZoneDraft([...zoneDraft, p]);
}
/** Close the free shape as a zone (when it has three corners and some area); the draft is cleared either way. */
export function finishZoneShape(): boolean {
  const { zoneDraft, setZoneDraft } = useEditor.getState();
  setZoneDraft([]);
  return zoneDraft.length >= 3 && addZonePolygon(zoneDraft);
}
export const cancelZoneShape = () => useEditor.getState().setZoneDraft([]);

/** "Draw a zone around them" for selected fixtures: a zone just around them (0.3 m margin), drawn on top so it wins
 *  over any zone underneath (zoneAt takes the last zone). The designer then names and describes it. */
export function zoneAroundObjects(ids: string[]) {
  const { project } = useProject.getState();
  const objs = project.floorPlan.objects.filter((o) => ids.includes(o.id));
  if (!objs.length) return;
  const pts = objs.flatMap((o) => corners(o));
  const m = 0.3;
  const x0 = Math.max(0, Math.min(...pts.map((p) => p.x)) - m), x1 = Math.min(project.floorPlan.widthM, Math.max(...pts.map((p) => p.x)) + m);
  const y0 = Math.max(0, Math.min(...pts.map((p) => p.y)) - m), y1 = Math.min(project.floorPlan.depthM, Math.max(...pts.map((p) => p.y)) + m);
  const zones = project.floorPlan.zones;
  const used = new Set(zones.map((z) => z.color));
  const color = CATEGORY_COLORS.find((c) => !used.has(c)) ?? CATEGORY_COLORS[zones.length % CATEGORY_COLORS.length];
  const id = uid('zone');
  edit((l) => ({ ...l, zones: [...l.zones, { id, name: `Zone ${zones.length + 1}`, categoryId: null, color, x: round((x0 + x1) / 2, 0.01), y: round((y0 + y1) / 2, 0.01), width: round(x1 - x0, 0.01), depth: round(y1 - y0, 0.01) }] }));
  useEditor.getState().select({ kind: 'zone', ids: [id] });
}

export function addZone(z: Zone) {
  edit((l) => ({ ...l, zones: [...l.zones, z] }));
  useEditor.getState().select({ kind: 'zone', ids: [z.id] });
}

export function addPath(p: Walkpath) {
  edit((l) => ({ ...l, walkpaths: [...l.walkpaths, p] }));
  useEditor.getState().select({ kind: 'path', ids: [p.id] });
}

export function deleteSelection() {
  const { selection, clearSelection } = useEditor.getState();
  if (!selection.ids.length) return;
  const ids = new Set(selection.ids);
  if (selection.kind === 'object') {
    // Locked objects are protected from accidental deletion.
    edit((l) => ({ ...l, objects: l.objects.filter((o) => !(ids.has(o.id) && !o.locked)) }));
  } else if (selection.kind === 'zone') edit((l) => ({ ...l, zones: l.zones.filter((z) => !ids.has(z.id)) }));
  else edit((l) => ({ ...l, walkpaths: l.walkpaths.filter((w) => !ids.has(w.id)) }));
  clearSelection();
}

export function duplicateSelection() {
  const { selection, select } = useEditor.getState();
  const ids = new Set(selection.ids);
  const off = 0.6;
  if (selection.kind === 'object') {
    const src = useProject.getState().project.floorPlan.objects.filter((o) => ids.has(o.id));
    const copies = src.map((o) => ({ ...o, id: uid('obj'), x: o.x + off, y: o.y + off, name: `${o.name} copy`, locked: false, provenance: 'user' as const }));
    edit((l) => ({ ...l, objects: [...l.objects, ...copies] }));
    select({ kind: 'object', ids: copies.map((c) => c.id) });
  } else if (selection.kind === 'zone') {
    const src = useProject.getState().project.floorPlan.zones.filter((z) => ids.has(z.id));
    const copies = src.map((z) => ({ ...translateZone(z, off, off), id: uid('zone'), name: `${z.name} copy` }));
    edit((l) => ({ ...l, zones: [...l.zones, ...copies] }));
    select({ kind: 'zone', ids: copies.map((c) => c.id) });
  } else {
    const src = useProject.getState().project.floorPlan.walkpaths.filter((w) => ids.has(w.id));
    const copies = src.map((w) => ({ ...w, id: uid('path'), name: `${w.name} copy`, nodes: w.nodes.map((n) => ({ x: n.x + off, y: n.y + off })) }));
    edit((l) => ({ ...l, walkpaths: [...l.walkpaths, ...copies] }));
    select({ kind: 'path', ids: copies.map((c) => c.id) });
  }
}

/**
 * Alt / Option-drag (2D and 3D): the dragged items stay where they were and copies land where they were dropped, as one
 * undo step; the copies become the selection. `patch` (e.g. a window's wall-snapped position) replaces the plain move
 * for a single object. Locked objects are not copied. Returns the copies' ids.
 */
export function copyMoved(kind: 'object' | 'zone', ids: string[], dx: number, dy: number, patch?: Partial<FloorPlanObject>): string[] {
  const set = new Set(ids);
  const fp = useProject.getState().project.floorPlan;
  if (kind === 'object') {
    const src = fp.objects.filter((o) => set.has(o.id) && !o.locked);
    const copies = src.map((o) => ({
      ...o, id: uid('obj'), name: `${o.name} copy`, locked: false, provenance: 'user' as const,
      x: round(o.x + dx, 0.001), y: round(o.y + dy, 0.001), ...(patch && src.length === 1 && patch),
    }));
    if (!copies.length) return [];
    edit((l) => ({ ...l, objects: [...l.objects, ...copies] }));
    useEditor.getState().select({ kind: 'object', ids: copies.map((c) => c.id) });
    return copies.map((c) => c.id);
  }
  const src = fp.zones.filter((z) => set.has(z.id));
  const copies = src.map((z) => ({ ...translateZone(z, dx, dy), id: uid('zone'), name: `${z.name} copy` }));
  if (!copies.length) return [];
  edit((l) => ({ ...l, zones: [...l.zones, ...copies] }));
  useEditor.getState().select({ kind: 'zone', ids: copies.map((c) => c.id) });
  return copies.map((c) => c.id);
}

export function nudgeSelection(dx: number, dy: number) {
  const { selection } = useEditor.getState();
  const ids = new Set(selection.ids);
  if (selection.kind === 'object') edit((l) => ({ ...l, objects: l.objects.map((o) => (ids.has(o.id) && !o.locked ? { ...o, x: o.x + dx, y: o.y + dy } : o)) }));
  else if (selection.kind === 'zone') edit((l) => ({ ...l, zones: l.zones.map((z) => (ids.has(z.id) ? translateZone(z, dx, dy) : z)) }));
}

// A walkpath draft becomes a path when it is finished, or when the tool or view changes (R1); Esc clears the draft first to cancel.
setDraftCommit((nodes, extendPathId, mode) => {
  if (extendPathId) {
    if (!nodes.length) return null;
    extendPath(extendPathId, nodes);
    useEditor.getState().select({ kind: 'path', ids: [extendPathId] });
    return extendPathId;
  }
  if (nodes.length < 2) return null;
  const id = uid('path');
  addPath({ id, name: `Walkpath ${useProject.getState().project.floorPlan.walkpaths.length + 1}`, mode, nodes, width: 1.6 });
  return id;
});

/* Draft undo (T5): Ctrl/Cmd+Z and Backspace pop the last draft point of a walkpath being drawn or extended. */
export const draftOpen = () => {
  const { draftPath, extendPathId } = useEditor.getState();
  return draftPath.length > 0 || !!extendPathId;
};

/** Remove the last draft point; removing the only one (or none, while extending) cancels the draft. False = no draft was open. */
export function removeLastDraftPoint(): boolean {
  if (zoneDraftOpen()) {
    const { zoneDraft, setZoneDraft } = useEditor.getState();
    setZoneDraft(zoneDraft.slice(0, -1));
    return true;
  }
  if (!draftOpen()) return false;
  const { draftPath, setDraftPath } = useEditor.getState();
  const rest = draftPath.slice(0, -1);
  setDraftPath(rest);
  if (!rest.length) useEditor.setState({ extendPathId: null });
  return true;
}

/* Chained walls (T6): click, move, click; each wall is its own undo step. */
export const useWallChain = create<{ first: Pt | null; last: Pt | null }>(() => ({ first: null, last: null }));
export const endWallChain = () => useWallChain.setState({ first: null, last: null });
export const wallChainOpen = () => !!useWallChain.getState().last;
useEditor.subscribe((s, p) => {
  if ((s.tool !== 'wall' || s.view !== p.view) && useWallChain.getState().first) endWallChain();
});

/** Add one wall between two points; under 0.3 m makes none. */
export function addWall(a: Pt, b: Pt): boolean {
  if (dist(a, b) < MIN_WALL_M) return false;
  const fp = useProject.getState().project.floorPlan;
  ({ a, b } = extendAtJoints(a, b, 0.2, fp));
  const len = dist(a, b);
  addObject(
    makeObject('wall', (a.x + b.x) / 2, (a.y + b.y) / 2, {
      name: `Wall ${fp.objects.filter((o) => o.kind === 'wall').length + 1}`,
      width: len,
      depth: 0.2,
      height: fp.wallHeight,
      rotation: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
      provenance: 'user',
      locked: false,
    }),
  );
  return true;
}

/** A Wall-tool click (already snapped). Starts a chain, extends it, or closes the room on the chain's first point (G7). */
export function wallClick(pt: Pt): 'started' | 'wall' | 'closed' | 'ignored' {
  const { first, last } = useWallChain.getState();
  if (!first || !last) {
    useWallChain.setState({ first: pt, last: pt });
    return 'started';
  }
  if (dist(last, first) >= MIN_WALL_M && isClosingClick(first, pt)) {
    addWall(last, first);
    endWallChain();
    return 'closed';
  }
  if (!addWall(last, pt)) return 'ignored';
  useWallChain.setState({ last: pt });
  return 'wall';
}

/** The one eligibility check for aligning: 2+ selected objects, all merchandising fixtures (shelf, gondola, display, table, counter; kinds may mix). */
export function alignTargets(selection: { kind: string; ids: string[] }, objects: FloorPlanObject[]): { ids: string[]; kind: ObjectKind } | null {
  if (selection.kind !== 'object' || selection.ids.length < 2) return null;
  const objs = selection.ids.map((id) => objects.find((o) => o.id === id));
  if (objs.some((o) => !o || !FIXTURE_KINDS.includes(o.kind))) return null;
  return { ids: selection.ids, kind: objs[0]!.kind };
}

export const alignDirection = (a: Pt, b: Pt): 'row' | 'column' => (Math.abs(b.y - a.y) <= Math.abs(b.x - a.x) ? 'row' : 'column');

/** Line every selected item up with the first (anchor) in a row (same y) or column (same x); locked items stay. One undo step. */
export function alignRowColumn(): boolean {
  const objs = useProject.getState().project.floorPlan.objects;
  const t = alignTargets(useEditor.getState().selection, objs);
  if (!t) return false;
  const [a, b] = t.ids.map((id) => objs.find((o) => o.id === id)!);
  const row = alignDirection(a, b) === 'row';
  const set = new Set(t.ids.slice(1).filter((id) => !objs.find((o) => o.id === id)!.locked));
  if (!set.size) return false; // everything else is locked: no empty undo step
  edit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) ? { ...o, ...(row ? { y: a.y } : { x: a.x }) } : o)) }));
  return true;
}

/** Align the second selected item to the first (anchor) on its axes, gap 0, as one undo step (D1). */
export function alignPair(mode: 'side' | 'back'): boolean {
  const { selection } = useEditor.getState();
  if (selection.kind !== 'object' || selection.ids.length !== 2) return false;
  const objs = useProject.getState().project.floorPlan.objects;
  if (!alignTargets(selection, objs)) return false;
  const [a, b] = selection.ids.map((id) => objs.find((o) => o.id === id)!);
  if (b.locked) return false;
  const r = (a.rotation * Math.PI) / 180;
  const u = mode === 'side' ? { x: Math.cos(r), y: Math.sin(r) } : { x: -Math.sin(r), y: Math.cos(r) };
  const gap = mode === 'side' ? (a.width + b.width) / 2 : (a.depth + b.depth) / 2;
  // a wall shelf's back is local -y, so back to back puts the second behind it; otherwise keep the side the second item is already on
  const sign = mode === 'back' && a.kind === 'shelf' ? -1 : (b.x - a.x) * u.x + (b.y - a.y) * u.y < 0 ? -1 : 1;
  const patch = { x: a.x + sign * gap * u.x, y: a.y + sign * gap * u.y, rotation: (a.rotation + (mode === 'back' ? 180 : 0)) % 360 };
  edit((l) => ({ ...l, objects: l.objects.map((o) => (o.id === b.id ? { ...o, ...patch } : o)) }));
  return true;
}

/** Set the gondola size (W/D/H from the S/M/L table) on unlocked items, one undo step. */
export const setGondolaSize = (ids: string[], size: GondolaSize) => void resizeObjects(ids, GONDOLA_SIZES[size]);

/** Set the body finish on unlocked items, one undo step. */
export function setFinish(ids: string[], finish: GondolaFinish) {
  const set = new Set(ids);
  edit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) && !o.locked ? { ...o, finish } : o)) }));
}
