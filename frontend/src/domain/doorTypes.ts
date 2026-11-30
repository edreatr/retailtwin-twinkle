/**
 * Door types. The Door tool places one of two kinds, which the simulation treats differently:
 * - entrance (Entrance & exit): shoppers come in and leave here;
 * - door (Staff door): staff only. Shoppers treat it as closed: they never walk through it.
 * The designer picks the type when placing and can change a placed door's type later. Older plans and imported
 * drawings may hold a third kind, a separate exit ('exit'); it becomes an entrance & exit when the plan is opened or
 * imported (`withoutExitOnly`), so every door is one of the two types.
 */
import { CATALOGUE } from './catalogue';
import type { FloorPlan, ObjectKind } from './types';

export type DoorKind = 'entrance' | 'door';

export const DOOR_TYPES: { kind: DoorKind; label: string; hint: string; colour: string }[] = [
  { kind: 'entrance', label: 'Entrance & exit', hint: 'Shoppers come in and leave here.', colour: '#2fa36b' },
  { kind: 'door', label: 'Staff door', hint: 'Staff only: shoppers never walk through it.', colour: '#8a7a66' },
];

export const DOOR_KINDS: readonly ObjectKind[] = DOOR_TYPES.map((d) => d.kind);
export const isDoorKind = (k: string): k is DoorKind => (DOOR_KINDS as readonly string[]).includes(k);
export const doorType = (k: DoorKind) => DOOR_TYPES.find((d) => d.kind === k)!;

// Default names of every door type, past and present: a door with one of these follows its type when it changes.
const DEFAULT_NAMES = new Set(['entrance / exit', 'entrance', 'exit', 'exit only', 'door', 'inside door', ...DOOR_TYPES.map((d) => d.label.toLowerCase())]);

/** The name a door gets on its new type: a name the designer chose ("Main entrance") is kept; a default one
 *  ("Entrance / Exit 2", "Door") follows the type and keeps its number ("Staff door 2"). */
export function renamedDoor(name: string, to: DoorKind): string {
  const m = /^(.*?)(?:\s+(\d+))?$/.exec(name.trim())!;
  if (name.trim() && !DEFAULT_NAMES.has(m[1].toLowerCase())) return name;
  return m[2] ? `${CATALOGUE[to].label} ${m[2]}` : CATALOGUE[to].label;
}

/** The plan with every separate exit turned into an entrance & exit (same place and size). Unchanged plans are
 *  returned as they are. */
export function withoutExitOnly<T extends Pick<FloorPlan, 'objects'>>(fp: T): T {
  if (!fp.objects.some((o) => o.kind === 'exit')) return fp;
  return { ...fp, objects: fp.objects.map((o) => (o.kind === 'exit' ? { ...o, kind: 'entrance' as const, name: renamedDoor(o.name, 'entrance') } : o)) };
}
