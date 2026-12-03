import type { FloorPlanObject, ObjectKind } from './types';

export interface CatalogueItem {
  kind: ObjectKind;
  label: string;
  width: number;
  depth: number;
  height: number;
  note: string;
}

/** Default realistic dimensions (metres) used when placing new objects. Adjustable in the inspector. */
export const CATALOGUE: Record<ObjectKind, CatalogueItem> = {
  wall: { kind: 'wall', label: 'Wall', width: 4, depth: 0.2, height: 3.2, note: 'Partition wall, 200 mm' },
  door: { kind: 'door', label: 'Staff door', width: 1.0, depth: 0.2, height: 2.1, note: 'Staff / service door (shoppers never walk through it)' },
  entrance: { kind: 'entrance', label: 'Entrance & exit', width: 3.0, depth: 0.3, height: 2.4, note: 'Customer entrance and exit (shoppers come in and leave here)' },
  // Older plans and imports only: opened or imported, an exit becomes an entrance & exit (domain/doorTypes.ts).
  exit: { kind: 'exit', label: 'Exit', width: 2.4, depth: 0.3, height: 2.4, note: 'Customer exit (shoppers leave here)' },
  window: { kind: 'window', label: 'Window', width: 3.0, depth: 0.22, height: 1.8, note: 'Shopfront glazing' },
  pillar: { kind: 'pillar', label: 'Pillar', width: 0.5, depth: 0.5, height: 3.2, note: 'Structural column' },
  shelf: { kind: 'shelf', label: 'Wall shelf', width: 1.2, depth: 0.45, height: 2.1, note: 'Wall-mounted shelving bay' },
  gondola: { kind: 'gondola', label: 'Gondola', width: 2.4, depth: 0.9, height: 1.5, note: 'Double-sided island gondola' },
  fixture: { kind: 'fixture', label: 'Display / counter', width: 1.6, depth: 0.8, height: 1.0, note: 'Table, counter or feature display' },
  table: { kind: 'table', label: 'Display table', width: 1.6, depth: 1.0, height: 0.9, note: 'Free-standing display table' },
  counter: { kind: 'counter', label: 'Counter', width: 2.4, depth: 0.8, height: 1.0, note: 'Service or display counter (shoppers browse it)' },
  checkout: { kind: 'checkout', label: 'Checkout counter', width: 1.8, depth: 0.8, height: 1.0, note: 'Where paying shoppers go before they leave (required)' },
};

export const KIND_LABEL: Record<ObjectKind, string> = Object.fromEntries(
  Object.values(CATALOGUE).map((c) => [c.kind, c.label]),
) as Record<ObjectKind, string>;

export const ARCH_KINDS: ObjectKind[] = ['wall', 'door', 'entrance', 'exit', 'window', 'pillar'];
export const FIXTURE_KINDS: ObjectKind[] = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
/** Store furniture that is not merchandise: shoppers never browse it. */
export const SERVICE_KINDS: ObjectKind[] = ['checkout'];

export interface CatalogueKind { kind: ObjectKind; label: string; items: FloorPlanObject[] }

/** What the plan holds, grouped Architecture then Fixtures; kinds with no items are left out (PLAN-5 E1). */
export function catalogueGroups(objects: FloorPlanObject[]): { group: 'Architecture' | 'Fixtures'; kinds: CatalogueKind[] }[] {
  const kinds = (ks: readonly ObjectKind[]) => ks.map((kind) => ({ kind, label: KIND_LABEL[kind], items: objects.filter((o) => o.kind === kind) })).filter((k) => k.items.length);
  return ([['Architecture', ARCH_KINDS], ['Fixtures', [...FIXTURE_KINDS, ...SERVICE_KINDS]]] as const).map(([group, ks]) => ({ group, kinds: kinds(ks) })).filter((g) => g.kinds.length);
}

/** The shared kind when 2+ objects all have one kind, else null (the type panel's rule, PLAN-5 §2.3). */
export function sameKind(objs: FloorPlanObject[]): ObjectKind | null {
  return objs.length >= 2 && objs.every((o) => o.kind === objs[0].kind) ? objs[0].kind : null;
}
