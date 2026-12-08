import { create } from 'zustand';

/** The Design page's guided steps, in order. Store type, zones and zone demand are required; the floor plan is checked. */
export type FlowStep = 'storeType' | 'layout' | 'zones' | 'demand';
export const FLOW_STEPS: FlowStep[] = ['storeType', 'layout', 'zones', 'demand'];

/** Which step is open in the guided panel (one at a time; null = all folded). */
export const useFlow = create<{ open: FlowStep | null }>(() => ({ open: null }));
export const openStep = (open: FlowStep | null) => useFlow.setState({ open });

/** A zoning plan chosen on the Design page (drop zone, toolbar or a file dropped on the canvas), reviewed in Zones. */
export const useZoningFile = create<{ file: File | null }>(() => ({ file: null }));
export const ZONING_ACCEPT = '.pdf,.png,.jpg,.jpeg,.svg,.dxf';
const ZONING_EXT = ZONING_ACCEPT.split(',');
export const isZoningFile = (f: File) => ZONING_EXT.some((e) => f.name.toLowerCase().endsWith(e));
/** Take a zoning plan from anywhere on the page: open the Zones step, where it is lined up and reviewed. */
export function takeZoningFile(f: File | null) {
  useZoningFile.setState({ file: f });
  if (f) openStep('zones');
}
