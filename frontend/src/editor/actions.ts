import { uid } from '../domain/categories';
import { translateZone } from '../domain/geometry';
import type { FloorPlanObject, Walkpath, Zone } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const edit = (fn: Parameters<ReturnType<typeof useProject.getState>['editLayout']>[0], history = true) =>
  useProject.getState().editLayout(fn, { history });

export function addObject(o: FloorPlanObject) {
  edit((l) => ({ ...l, objects: [...l.objects, o] }));
  useEditor.getState().select({ kind: 'object', ids: [o.id] });
}

export function patchObjects(ids: string[], patch: Partial<FloorPlanObject>, history = true) {
  const set = new Set(ids);
  edit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) ? { ...o, ...patch } : o)) }), history);
}

/** Per-object patches (e.g. after a drag/transform of several nodes). */
export function patchObjectsEach(patches: Record<string, Partial<FloorPlanObject>>) {
  edit((l) => ({ ...l, objects: l.objects.map((o) => (patches[o.id] ? { ...o, ...patches[o.id] } : o)) }));
}

export function patchZone(id: string, patch: Partial<Zone>) {
  edit((l) => ({ ...l, zones: l.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)) }));
}

export function patchPath(id: string, patch: Partial<Walkpath>) {
  edit((l) => ({ ...l, walkpaths: l.walkpaths.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));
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

export function nudgeSelection(dx: number, dy: number) {
  const { selection } = useEditor.getState();
  const ids = new Set(selection.ids);
  if (selection.kind === 'object') edit((l) => ({ ...l, objects: l.objects.map((o) => (ids.has(o.id) && !o.locked ? { ...o, x: o.x + dx, y: o.y + dy } : o)) }));
  else if (selection.kind === 'zone') edit((l) => ({ ...l, zones: l.zones.map((z) => (ids.has(z.id) ? translateZone(z, dx, dy) : z)) }));
}
