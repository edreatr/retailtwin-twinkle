import type { ObjectKind } from './types';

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
  door: { kind: 'door', label: 'Door', width: 1.0, depth: 0.2, height: 2.1, note: 'Single staff / service door' },
  entrance: { kind: 'entrance', label: 'Entrance', width: 3.0, depth: 0.3, height: 2.4, note: 'Customer entrance (shoppers spawn here)' },
  exit: { kind: 'exit', label: 'Exit', width: 2.4, depth: 0.3, height: 2.4, note: 'Customer exit (shoppers leave here)' },
  window: { kind: 'window', label: 'Window', width: 3.0, depth: 0.22, height: 1.8, note: 'Shopfront glazing' },
  pillar: { kind: 'pillar', label: 'Pillar', width: 0.5, depth: 0.5, height: 3.2, note: 'Structural column' },
  shelf: { kind: 'shelf', label: 'Wall shelf', width: 1.2, depth: 0.45, height: 2.1, note: 'Wall-mounted shelving bay' },
  gondola: { kind: 'gondola', label: 'Gondola', width: 2.4, depth: 0.9, height: 1.5, note: 'Double-sided island gondola' },
  fixture: { kind: 'fixture', label: 'Display / counter', width: 1.6, depth: 0.8, height: 1.0, note: 'Table, counter or feature display' },
  table: { kind: 'table', label: 'Display table', width: 1.6, depth: 1.0, height: 0.9, note: 'Free-standing display table' },
  counter: { kind: 'counter', label: 'Counter', width: 2.4, depth: 0.8, height: 1.0, note: 'Checkout or service counter' },
};

export const KIND_LABEL: Record<ObjectKind, string> = Object.fromEntries(
  Object.values(CATALOGUE).map((c) => [c.kind, c.label]),
) as Record<ObjectKind, string>;

export const ARCH_KINDS: ObjectKind[] = ['wall', 'door', 'entrance', 'exit', 'window', 'pillar'];
export const FIXTURE_KINDS: ObjectKind[] = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
