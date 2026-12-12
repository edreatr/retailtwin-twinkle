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
  units: { name?: 'm' | 'cm' | 'mm' | 'in' | 'ft' | 'px' | 'pt' | null; metresPerUnit?: number | null; paperMetresPerUnit?: number | null };
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  primitives: Primitive[];
  raster?: { pxWidth: number; pxHeight: number } | null;
  warnings: string[];
}

export interface ImportResult {
  /** Always applied when set (PLAN-4 §2.2); needsConfirmation only flags low confidence, and note explains why. */
  scale: { metresPerUnit?: number | null; source?: ScaleSource | null; needsConfirmation: boolean; evidence?: string | null; confidence?: number | null; note?: string | null; candidates?: ScaleCandidate[] };
  /** File units; plan (0,0) is the top-left wall centreline. */
  origin: { x: number; y: number };
  floorPlan: { widthM: number; depthM: number; objects: FloorPlanObject[]; zones: Zone[] };
  warnings: string[];
  /** Set when the import came from a 3D model. */
  model?: { format: 'skp' | 'dae' | 'glb' | 'gltf' | 'obj'; triangles: number; backdropTriangles: number; floorLevel: number; summary: string } | null;
}

export class ImportApiError extends Error {}

const BASE = '/api/v1';
const TIMEOUT_MS = 60_000;
const DOWN = 'The import service is not running. Start it with `cd backend && uv run uvicorn app.main:app --port 8000` and try again.';

async function call<T>(path: string, init?: RequestInit, timeoutMs = TIMEOUT_MS): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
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

export type ScaleSource = 'file-units' | 'dimension-text' | 'scale-bar' | 'scale-notation' | 'units-text' | 'assumed' | 'user';
export interface ScaleCandidate { source: ScaleSource; metresPerUnit: number; confidence: number; evidence: string }

export const mapRaw = (raw: RawPrimitives, metresPerUnit?: number): Promise<ImportResult> =>
  call('/import/map', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metresPerUnit ? { raw, metresPerUnit } : { raw }) });

/* ------------------------------------------------------------------ */
/* 3D models                                                           */
/* ------------------------------------------------------------------ */

const MODEL_TIMEOUT_MS = 5 * 60_000;

/** Upload a 3D model; the backend answers with a GLB whose scene extras hold the ImportResult. */
export async function importModel(file: File): Promise<{ glb: ArrayBuffer; result: ImportResult }> {
  const body = new FormData();
  body.append('file', file);
  let res: Response;
  try {
    res = await fetch(`${BASE}/import/model`, { method: 'POST', body, signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new ImportApiError('The model took too long to read. Hide or purge detailed items (people, plants, products) and try again.');
    throw new ImportApiError(DOWN);
  }
  if (res.status >= 502 && res.status <= 504) throw new ImportApiError(DOWN);
  if (!res.ok) {
    const detail = await res.json().then((b) => (typeof b?.detail === 'string' ? b.detail : null), () => null);
    throw new ImportApiError(detail ?? `The import service could not read this model (error ${res.status}).`);
  }
  const glb = await res.arrayBuffer();
  const { readGlbJson } = await import('../store/modelAssets');
  const scenes = readGlbJson(glb).scenes as { extras?: { retailTwin?: ImportResult } }[] | undefined;
  const result = scenes?.[0]?.extras?.retailTwin;
  if (!result) throw new ImportApiError('The import service returned a model without a floor plan.');
  return { glb, result };
}

/** POST /import/zoning (PLAN-11 §3). Model metres; while needsPoints, zones are in the plan's own metres and nothing is aligned. */
export interface ZoningResponse {
  zones: Zone[];
  entrances: { name: string; kind: 'entrance' | 'door'; x: number; y: number; width: number; rotation: number }[];
  escalatorLabels: { name: string; x: number; y: number }[];
  /** Model openings inside the store that the plan doesn't name: open doorways (removed as entrances / doors). */
  doorways?: { x: number; y: number }[];
  /** The plan's lease line in model metres (null without one): simulated shoppers stay inside it. */
  storeOutline?: { x: number; y: number }[] | null;
  /** model = scale · R(rotation) · plan + (dx, dy); rotation in degrees, clockwise on screen. */
  transform: { scale: number; rotation: number; dx: number; dy: number };
  fitError: number | null;
  needsPoints: boolean;
  message?: string;
}

/** Points: `plan` in the plan file's units (pt / px, as parsed), `model` in model metres. */
export interface PointPair { plan: { x: number; y: number }; model: { x: number; y: number } }

/** Line a zoning plan up with the model's floor plan (ImportResult.floorPlan), or fit it to two point pairs. */
export function alignZoning(file: File, plan: { objects: FloorPlanObject[] }, points?: [PointPair, PointPair]): Promise<ZoningResponse> {
  const body = new FormData();
  body.append('file', file);
  body.append('plan', JSON.stringify({ objects: plan.objects }));
  if (points) body.append('points', JSON.stringify(points));
  return call('/import/zoning', { method: 'POST', body }, MODEL_TIMEOUT_MS);
}

export interface ModelCapabilities { formats: string[]; skp: boolean; skpHelp: string | null; maxBytes: number }
export const modelCapabilities = () => call<ModelCapabilities>('/import/model/capabilities');

/** Objects of the layout that came from a .skp, with where they were then and where they are now. */
export function skpMoves(objects: readonly FloorPlanObject[]) {
  return objects
    .filter((o) => o.skpSource && o.skpSource.paths.length)
    .map((o) => ({ paths: o.skpSource!.paths, from: { x: o.skpSource!.x, y: o.skpSource!.y, rotation: o.skpSource!.rotation }, to: { x: o.x, y: o.y, rotation: o.rotation }, wx: o.skpSource!.wx, wy: o.skpSource!.wy }));
}

/** What a new design adds to the .skp: its zones as floor areas, the AI's ideas as solids, and the fixtures that did not
 *  fit moved to a hidden tag. All in the model's frame (metres, x east, y south). */
export interface SkpExtras {
  hide: string[][];
  areas: { name: string; points: [number, number][]; color: string; opacity?: number }[];
  pieces: { name: string; x: number; y: number; rotation: number; parts: { shape: 'box' | 'cylinder'; x: number; y: number; z: number; w: number; d: number; h: number; color: string; opacity?: number }[] }[];
}

/** Plan → model frame, fitted on every imported object (where it stood in the plan and in the model at import):
 *  a turn and a move, never a scale. */
export function planToModel(objects: readonly FloorPlanObject[]) {
  const src = objects.filter((o) => o.skpSource).map((o) => o.skpSource!);
  if (!src.length) return null;
  const n = src.length;
  const px = src.reduce((t, s) => t + s.x, 0) / n, py = src.reduce((t, s) => t + s.y, 0) / n;
  const mx = src.reduce((t, s) => t + s.wx, 0) / n, my = src.reduce((t, s) => t + s.wy, 0) / n;
  let a = 0, b = 0;
  for (const s of src) {
    const x = s.x - px, y = s.y - py, u = s.wx - mx, v = s.wy - my;
    a += x * u + y * v;
    b += x * v - y * u;
  }
  const th = n > 1 && Math.hypot(a, b) > 1e-9 ? Math.atan2(b, a) : 0;
  const c = Math.cos(th), sn = Math.sin(th);
  return {
    point: (p: { x: number; y: number }): [number, number] => [mx + c * (p.x - px) - sn * (p.y - py), my + sn * (p.x - px) + c * (p.y - py)],
    turnDeg: (th * 180) / Math.PI,
  };
}

/** Send the original .skp and the layout; get the same .skp back with the fixtures moved (and a new design's extras), plus counts. */
export async function exportSkp(file: File, objects: readonly FloorPlanObject[], extras?: SkpExtras): Promise<{ blob: Blob; moved: number; skipped: number; added: number; hidden: number }> {
  const body = new FormData();
  body.append('file', file);
  body.append('moves', JSON.stringify(skpMoves(objects)));
  if (extras) body.append('extras', JSON.stringify(extras));
  let res: Response;
  try {
    res = await fetch(`${BASE}/import/model/export-skp`, { method: 'POST', body, signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
  } catch {
    throw new ImportApiError(DOWN);
  }
  if (!res.ok) {
    const detail = await res.json().then((b) => (typeof b?.detail === 'string' ? b.detail : null), () => null);
    throw new ImportApiError(detail ?? `The SketchUp file could not be written (error ${res.status}).`);
  }
  return { blob: await res.blob(), moved: Number(res.headers.get('X-Moved') ?? 0), skipped: Number(res.headers.get('X-Skipped') ?? 0), added: Number(res.headers.get('X-Added') ?? 0), hidden: Number(res.headers.get('X-Hidden') ?? 0) };
}
