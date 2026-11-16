/** Typed client for the local import backend. Wire types mirror backend/app/models.py (shared/geometry.schema.json). */
import type { FloorPlanObject, Zone } from '../domain/types';

type XYTuple = [number, number];

export interface Primitive {
  id: string;
  type: 'line' | 'polyline' | 'polygon' | 'arc' | 'circle' | 'text' | 'dimension';
  layer?: string | null;
  points?: XYTuple[] | null;
  holes?: XYTuple[][] | null;
  closed?: boolean | null;
  center?: XYTuple | null;
  radius?: number | null;
  startAngle?: number | null;
  endAngle?: number | null;
  text?: string | null;
  fontSize?: number | null;
  angle?: number | null;
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number | null;
  measurement?: number | null;
  measurementM?: number | null;
}

export interface RawPrimitives {
  source: { type: 'dxf' | 'svg' | 'pdf' | 'png'; fileName: string; page?: number | null };
  units: { name?: 'm' | 'cm' | 'mm' | 'in' | 'ft' | 'px' | 'pt' | null; metresPerUnit?: number | null };
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  primitives: Primitive[];
  raster?: { pxWidth: number; pxHeight: number } | null;
  warnings: string[];
}

export interface ImportResult {
  scale: { metresPerUnit?: number | null; source?: 'file-units' | 'dimension-text' | 'user' | null; needsConfirmation: boolean; evidence?: string | null };
  /** File units; plan (0,0) is the top-left wall centreline. */
  origin: { x: number; y: number };
  floorPlan: { widthM: number; depthM: number; objects: FloorPlanObject[]; zones: Zone[] };
  warnings: string[];
}

export class ImportApiError extends Error {}

const BASE = '/api/v1';
const TIMEOUT_MS = 60_000;
const DOWN = 'The import service is not running. Start it with `cd backend && uv run uvicorn app.main:app --port 8000` and try again.';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new ImportApiError('The file took too long to read. Try a smaller or simpler drawing.');
    throw new ImportApiError(DOWN);
  }
  // The Vite proxy answers 502/503/504 when nothing listens on :8000.
  if (res.status >= 502 && res.status <= 504) throw new ImportApiError(DOWN);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const detail = typeof body?.detail === 'string' ? body.detail : null;
    throw new ImportApiError(detail ?? `The import service could not read this file (error ${res.status}).`);
  }
  return res.json() as Promise<T>;
}

export const health = () => call<unknown>('/health').then(() => true, () => false);

export function parseFile(file: File): Promise<RawPrimitives> {
  const body = new FormData();
  body.append('file', file);
  return call('/import/parse', { method: 'POST', body });
}

export const mapRaw = (raw: RawPrimitives, metresPerUnit?: number): Promise<ImportResult> =>
  call('/import/map', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metresPerUnit ? { raw, metresPerUnit } : { raw }) });
