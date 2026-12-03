import { create } from 'zustand';

/** The Design page's guided steps, in order. Store type, zones and zone demand are required; the floor plan is checked. */
export type FlowStep = 'storeType' | 'layout' | 'zones' | 'demand';
export const FLOW_STEPS: FlowStep[] = ['storeType', 'layout', 'zones', 'demand'];

/** Which step is open in the guided panel (one at a time; null = all folded). */
export const useFlow = create<{ open: FlowStep | null }>(() => ({ open: null }));
export const openStep = (open: FlowStep | null) => useFlow.setState({ open });
