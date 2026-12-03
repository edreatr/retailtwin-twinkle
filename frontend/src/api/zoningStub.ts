// STUB(round11): replaced by the Import builder (alignZoning, withZoning) and the Spatial builder (unreachableZones).
// The Lead drops this file at merge and points the imports in ZoningReview / DesignFlow / EditorPage at the real modules.
import type { FloorPlan, Zone } from '../domain/types';
import type { ImportResult } from './importApi';

export interface ZoningResponse {
  zones: Zone[];
  entrances: { name: string; kind: string; x: number; y: number; width: number; rotation: number }[];
  escalatorLabels: { name: string; x: number; y: number }[];
  transform: { scale: number; rotation: number; dx: number; dy: number };
  fitError: number | null;
  needsPoints: boolean;
  message?: string;
}
type P = { x: number; y: number };

export const alignZoning = async (_file: File, _plan: ImportResult['floorPlan'] | FloorPlan, _points?: { plan: P; model: P }[]): Promise<ZoningResponse> => ({
  zones: [], entrances: [], escalatorLabels: [], transform: { scale: 1, rotation: 0, dx: 0, dy: 0 }, fitError: null, needsPoints: false, message: 'Zoning alignment is not connected yet.',
});
export const withZoning = (modelPlan: FloorPlan, res: ZoningResponse, _fileName: string): FloorPlan => ({ ...modelPlan, zones: [...modelPlan.zones, ...res.zones] });
export const unreachableZones = (_plan: FloorPlan): Zone[] => [];
