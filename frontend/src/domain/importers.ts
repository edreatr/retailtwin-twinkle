/** Upload formats, light browser-side inspection, and conversion of a backend ImportResult into the shared FloorPlan. */
import type { ImportResult, RawPrimitives } from '../api/importApi';
import { FIXTURE_KINDS } from './catalogue';
import { pointInZone } from './geometry';
import { emptyFloorPlan } from './sample';
import { LOW_CONFIDENCE, type Category, type FloorPlan, type ImportSourceType, type Underlay } from './types';

export type FormatSupport = 'geometry' | 'planned';

export interface FormatInfo {
  ext: string;
  label: string;
  dim: '2D' | '3D';
  support: FormatSupport;
  detail: string;
}

export const FORMATS: FormatInfo[] = [
  { ext: 'dxf', label: 'DXF', dim: '2D', support: 'geometry', detail: 'Walls, openings, fixtures and zones from layers; scale from $INSUNITS.' },
  { ext: 'svg', label: 'SVG', dim: '2D', support: 'geometry', detail: 'Vector walls, fixtures and zones; scale from units or dimension labels, confirmed by you.' },
  { ext: 'png', label: 'PNG', dim: '2D', support: 'geometry', detail: 'Walls and columns auto-traced; scale set by you. Other items are traced in Design.' },
  { ext: 'jpg', label: 'JPG', dim: '2D', support: 'geometry', detail: 'Same as PNG.' },
  { ext: 'pdf', label: 'PDF', dim: '2D', support: 'geometry', detail: 'Vector page read like SVG.' },
  { ext: 'glb', label: 'GLB / GLTF', dim: '3D', support: 'planned', detail: 'Not supported in this build. Planned: preview, scale/orientation check, floor-level selection.' },
  { ext: 'gltf', label: 'GLB / GLTF', dim: '3D', support: 'planned', detail: 'Not supported in this build.' },
  { ext: 'obj', label: 'OBJ', dim: '3D', support: 'planned', detail: 'Not supported in this build. Planned alongside GLB.' },
];

export const SUPPORT_LABEL: Record<FormatSupport, string> = {
  geometry: 'Walls, fixtures and zones',
  planned: 'Not yet supported',
};

export const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';
export const formatFor = (name: string) => FORMATS.find((f) => f.ext === extOf(name));

const DXF_UNITS: Record<number, string> = { 0: 'unitless', 1: 'inches', 2: 'feet', 4: 'millimetres', 5: 'centimetres', 6: 'metres' };

export interface DxfSummary {
  units: string;
  unitsCode: number | null;
  layers: string[];
  entities: Record<string, number>;
  entityTotal: number;
}

export function inspectDxf(text: string): DxfSummary {
  const lines = text.split(/\r?\n/);
  const entities: Record<string, number> = {};
  const layers = new Set<string>();
  let section = '';
  let unitsCode: number | null = null;
  let awaitUnits = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'ENDSEC') {
      section = '';
      continue;
    }
    if (code === '0' && val === 'SECTION') continue;
    if (code === '2' && (lines[i - 2]?.trim() === '0' && lines[i - 1]?.trim() === 'SECTION')) section = val;
    if (section === 'HEADER') {
      if (code === '9') awaitUnits = val === '$INSUNITS';
      else if (awaitUnits && code === '70') {
        unitsCode = parseInt(val, 10);
        awaitUnits = false;
      }
    }
    if (section === 'ENTITIES') {
      if (code === '0') entities[val] = (entities[val] ?? 0) + 1;
      if (code === '8') layers.add(val);
    }
  }
  return {
    units: unitsCode !== null ? (DXF_UNITS[unitsCode] ?? `code ${unitsCode}`) : 'not specified',
    unitsCode,
    layers: [...layers].sort(),
    entities,
    entityTotal: Object.values(entities).reduce((a, b) => a + b, 0),
  };
}

export function inspectSvg(text: string): { x: number; y: number; w: number; h: number; counts: Record<string, number> } | null {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) return null;
  const vb = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  const num = (a: string | null) => (a && parseFloat(a)) || 0;
  const w = vb && vb.length === 4 ? vb[2] : num(svg.getAttribute('width')) || 1000;
  const h = vb && vb.length === 4 ? vb[3] : num(svg.getAttribute('height')) || 700;
  const counts: Record<string, number> = {};
  for (const t of ['line', 'polyline', 'polygon', 'rect', 'path', 'circle', 'text']) {
    const n = doc.getElementsByTagName(t).length;
    if (n) counts[t] = n;
  }
  const x = vb && vb.length === 4 ? vb[0] : 0;
  const y = vb && vb.length === 4 ? vb[1] : 0;
  return { x, y, w, h, counts };
}

/** Place a source image under the plan. `frame` is the area the image covers, in file units (raster: 0,0,pxWidth; SVG: viewBox). */
export function importUnderlay(result: ImportResult, frame: { x: number; y: number; w: number }, dataUrl: string, fileName: string, pxWidth: number, pxHeight: number): Underlay | null {
  const mpu = result.scale.metresPerUnit;
  if (!mpu) return null;
  return { dataUrl, fileName, widthM: frame.w * mpu, pxWidth, pxHeight, opacity: 0.55, offsetX: (frame.x - result.origin.x) * mpu, offsetY: (frame.y - result.origin.y) * mpu };
}

const CHECK = ' (check)';
const isLow = (c?: number) => c !== undefined && c !== null && c < LOW_CONFIDENCE;

/** Turn a mapped import into a FloorPlan for replaceFloorPlan. Returns null until a scale is set (decision 4: never assumed). */
export function planFromImport(result: ImportResult, opts: { name: string; type: ImportSourceType; categories: Category[]; underlay: Underlay | null }): FloorPlan | null {
  const { scale, floorPlan: fp } = result;
  if (!scale.metresPerUnit) return null;
  const catByName = new Map(opts.categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const zones = fp.zones.map((z) => ({
    ...z,
    categoryId: z.categoryId ?? catByName.get(z.name.trim().toLowerCase().replace(/ zone$/, '')) ?? null,
    ...(isLow(z.confidence) && { name: z.name + CHECK }),
  }));
  // Merchandise takes the category of the zone it stands in, like placing it in the editor does.
  const zoneCat = (p: { x: number; y: number }) => zones.find((z) => z.categoryId && pointInZone(p, z))?.categoryId ?? null;
  const objects = fp.objects.map((o) => ({
    ...o,
    categoryId: o.categoryId ?? (FIXTURE_KINDS.includes(o.kind) ? zoneCat(o) : null),
    visible: o.visible ?? true,
    ...(isLow(o.confidence) && { name: o.name + CHECK, locked: false }),
  }));
  const toCheck = objects.filter((o) => isLow(o.confidence)).length + zones.filter((z) => isLow(z.confidence)).length;
  const scaleNote = scale.source === 'file-units' ? 'Scale from file units.' : `Scale confirmed: 1 unit = ${+scale.metresPerUnit.toPrecision(4)} m${scale.evidence ? ` (${scale.evidence})` : ''}.`;
  return {
    ...emptyFloorPlan(opts.name, fp.widthM, fp.depthM),
    objects,
    zones,
    underlay: opts.underlay,
    source: {
      type: opts.type,
      fileName: opts.name,
      status: 'confirmed',
      scaleConfirmed: true,
      notes: [scaleNote, ...(toCheck ? [`${toCheck} item${toCheck === 1 ? '' : 's'} marked “(check)” — low confidence, please review.`] : []), ...result.warnings],
    },
  };
}

/** One-line review summary, e.g. "8 walls · 5 zones · 36 fixtures · 3 to check". */
export function importSummary(result: ImportResult): string {
  const { objects, zones } = result.floorPlan;
  const walls = objects.filter((o) => o.kind === 'wall').length;
  const fixtures = objects.filter((o) => o.kind === 'shelf' || o.kind === 'gondola' || o.kind === 'fixture').length;
  const check = objects.filter((o) => isLow(o.confidence)).length + zones.filter((z) => isLow(z.confidence)).length;
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  return [n(walls, 'wall'), n(zones.length, 'zone'), n(fixtures, 'fixture'), ...(check ? [`${check} to check`] : [])].join(' · ');
}

/** Outline drawing of parsed vector primitives as an SVG data URL (file units), so DXF/PDF can be previewed and calibrated like an image. */
export function rawPreviewSvg(raw: RawPrimitives): string {
  const { minX, minY, maxX, maxY } = raw.bounds;
  const shapes = raw.primitives.map((p) => {
    if (p.points?.length) return `<${p.closed || p.type === 'polygon' ? 'polygon' : 'polyline'} points="${p.points.map(([x, y]) => `${x},${y}`).join(' ')}"/>`;
    if (p.type === 'circle' && p.center && p.radius) return `<circle cx="${p.center[0]}" cy="${p.center[1]}" r="${p.radius}"/>`;
    return '';
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${(1000 * (maxY - minY)) / (maxX - minX || 1)}" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}"><style>*{vector-effect:non-scaling-stroke}</style><g fill="none" stroke="#2b303b" stroke-width="1">${shapes.join('')}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
