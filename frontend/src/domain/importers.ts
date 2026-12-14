/** Upload formats, light browser-side inspection, and conversion of a backend ImportResult into the shared FloorPlan. */
import type { ImportResult, ZoningResponse } from '../api/importApi';
import { emptyFloorPlan } from './sample';
import { FIXTURE_KINDS } from './catalogue';
import { uid } from './categories';
import { LOW_CONFIDENCE, type Category, type FilledFrom, type FloorPlan, type FloorPlanObject, type ImportSourceType, type Model3dRef, type Underlay } from './types';

export type FormatSupport = 'geometry' | 'model' | 'planned';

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
  { ext: 'png', label: 'PNG', dim: '2D', support: 'geometry', detail: 'Walls, columns, fixtures and tinted zones traced and marked to check; scale set by you.' },
  { ext: 'jpg', label: 'JPG', dim: '2D', support: 'geometry', detail: 'Same as PNG.' },
  { ext: 'pdf', label: 'PDF', dim: '2D', support: 'geometry', detail: 'Vector page read like SVG.' },
  { ext: 'skp', label: 'SketchUp', dim: '3D', support: 'model', detail: 'Read with the SketchUp SDK on the server. Groups and components become walls, fixtures and doors with their real 3D shape.' },
  { ext: 'dae', label: 'COLLADA', dim: '3D', support: 'model', detail: "SketchUp's File → Export → 3D Model. Same result as .skp, with no SDK needed." },
  { ext: 'glb', label: 'GLB / GLTF', dim: '3D', support: 'model', detail: 'Real 3D shapes; names of nodes say what each piece is.' },
  { ext: 'gltf', label: 'GLB / GLTF', dim: '3D', support: 'model', detail: 'Single-file .gltf (embedded buffers) only; otherwise export .glb.' },
  { ext: 'obj', label: 'OBJ', dim: '3D', support: 'model', detail: 'Units and up axis are guessed (OBJ stores neither).' },
];

export const SUPPORT_LABEL: Record<FormatSupport, string> = {
  geometry: 'Walls, fixtures and zones',
  model: 'Walls, fixtures and real 3D shapes',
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

/** Turn a mapped import into a FloorPlan for replaceFloorPlan. Returns null only when there is no scale at all (PLAN-4: the backend always sets one, assumed if need be).
 *  Zones arrive uncategorised; the name read from the file stays in `suggestedCategory` for the user to accept (PLAN-3 decision 3).
 *  `categories` is no longer used and can be dropped by the callers. */
export function planFromImport(result: ImportResult, opts: { name: string; type: ImportSourceType; categories?: Category[]; underlay: Underlay | null; model3d?: Model3dRef | null }): FloorPlan | null {
  const { scale, floorPlan: fp } = result;
  if (!scale.metresPerUnit) return null;
  const zones = fp.zones.map((z) => ({
    ...z,
    categoryId: null,
    ...(isLow(z.confidence) && { name: z.name + CHECK }),
  }));
  const objects = fp.objects.map((o) => ({
    ...o,
    visible: o.visible ?? true,
    ...(isLow(o.confidence) && { name: o.name + CHECK, locked: false }),
  }));
  const toCheck = objects.filter((o) => isLow(o.confidence)).length + zones.filter((z) => isLow(z.confidence)).length;
  const mpu = +scale.metresPerUnit.toPrecision(4);
  // Only the user's own value is "set"; an automatic scale names its evidence (PLAN-4 §2.2), plus any disagreement or fallback note.
  const scaleNote = result.model ? `${result.model.summary} Sizes from the model's own units.`
    : scale.source === 'user' ? `Scale set by the user: 1 unit = ${mpu} m.`
    : scale.source === 'file-units' ? 'Scale from file units.'
    : `Scale from ${scale.evidence ?? 'the drawing'}: 1 unit = ${mpu} m.`;
  return {
    ...emptyFloorPlan(opts.name, fp.widthM, fp.depthM),
    objects,
    zones,
    underlay: opts.underlay,
    model3d: opts.model3d ?? null,
    source: {
      type: opts.type,
      fileName: opts.name,
      status: 'confirmed',
      scaleConfirmed: !scale.needsConfirmation, // an assumed scale is not confirmed
      notes: [scaleNote, ...(scale.note ? [scale.note] : []), ...(toCheck ? [`${toCheck} item${toCheck === 1 ? '' : 's'} marked “(check)” — low confidence, please review.`] : []), ...result.warnings],
    },
  };
}

const MATCH_M = 0.5; // the backend returns a matched opening or landing at that object's own position

/** Put an aligned zoning plan on the model's plan (PLAN-11 §3): its named zones (categories follow by the zone sync),
 *  the plan's labels on the matching openings and escalator landings, a door into a staff-only zone as a staff door, and
 *  openings the model lacks added. Each carries its "From zoning plan" source. Applies nothing while the fit needs points. */
export function withZoning(modelPlan: FloorPlan, res: ZoningResponse, fileName: string): FloorPlan {
  if (res.needsPoints || !res.zones.length) return modelPlan;
  const page = res.zones[0].from?.name?.page;
  const src = (label: string): FilledFrom => ({ kind: 'zoning-plan', file: fileName, ...(page && { page }), label });
  const objects = [...modelPlan.objects];
  const nearest = (p: { x: number; y: number }, ok: (o: FloorPlanObject) => boolean) => {
    let best = -1, d = MATCH_M;
    objects.forEach((o, i) => {
      const di = Math.hypot(o.x - p.x, o.y - p.y);
      if (ok(o) && di <= d) [best, d] = [i, di];
    });
    return best;
  };
  // Openings that become plain doorways: inside the store, or a model door the plan's entrance moved to the shopfront.
  const opening = (o: FloorPlanObject) => ['door', 'entrance', 'exit'].includes(o.kind) && o.source !== 'escalator';
  const inside = new Set<number>();
  for (const d of res.doorways ?? []) {
    const i = nearest(d, opening);
    if (i >= 0) inside.add(i);
  }
  for (const e of res.entrances) {
    const from = { name: src(e.name), kind: src(e.name) };
    const i = nearest(e, (o) => opening(o) && !inside.has(objects.indexOf(o)));
    if (i >= 0) objects[i] = { ...objects[i], name: e.name, kind: e.kind, from };
    else objects.push({ id: uid('imp-entrance'), kind: e.kind, name: e.name, x: e.x, y: e.y, rotation: e.rotation, width: e.width, depth: 0.2,
      height: e.kind === 'door' ? 2.1 : 2.4, locked: false, visible: true, permanent: true, provenance: 'imported', from });
  }
  for (const l of res.escalatorLabels) {
    const i = nearest(l, (o) => o.kind === 'entrance' && o.source === 'escalator'); // never the escalator's run-block walls
    if (i >= 0) objects[i] = { ...objects[i], name: l.name, from: { name: src(l.name) } };
  }
  const fit = res.fitError !== null ? ` (fit error ${res.fitError} m)` : '';
  const doorNote = inside.size ? [`${inside.size} doorway${inside.size === 1 ? '' : 's'} left open (inside the store, or replaced by an entrance on the shopfront).`] : [];
  return {
    ...modelPlan,
    objects: objects.filter((_, i) => !inside.has(i)),
    storeOutline: res.storeOutline && res.storeOutline.length >= 3 ? res.storeOutline : null,
    zones: res.zones.map((z) => ({ ...z, categoryId: null })),
    source: { ...modelPlan.source, notes: [...modelPlan.source.notes, `Zones from the zoning plan ${fileName}${fit}.`, ...doorNote] },
  };
}

/** One-line review summary, e.g. "8 walls · 5 zones · 36 fixtures · 3 to check". */
/** What a file was read as: walls, zones, fixtures and how many to check. `zoneCount` overrides the file's own zones
 *  (a zone layout lined up with it brings its zones, which the plan then shows). */
export function importSummary(result: ImportResult, zoneCount?: number): string {
  const { objects } = result.floorPlan;
  const zones = result.floorPlan.zones;
  const walls = objects.filter((o) => o.kind === 'wall').length;
  const fixtures = objects.filter((o) => FIXTURE_KINDS.includes(o.kind)).length;
  const check = objects.filter((o) => isLow(o.confidence)).length + (zoneCount == null ? zones.filter((z) => isLow(z.confidence)).length : 0);
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  return [n(walls, 'wall'), n(zoneCount ?? zones.length, 'zone'), n(fixtures, 'fixture'), ...(check ? [`${check} to check`] : [])].join(' · ');
}
