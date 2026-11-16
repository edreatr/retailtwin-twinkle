/** Lightweight inspection of uploaded drawings. These read metadata only — they do NOT extract editable geometry. */

export type FormatSupport = 'underlay' | 'summary' | 'preview' | 'planned';

export interface FormatInfo {
  ext: string;
  label: string;
  dim: '2D' | '3D';
  support: FormatSupport;
  detail: string;
}

export const FORMATS: FormatInfo[] = [
  { ext: 'dxf', label: 'DXF', dim: '2D', support: 'summary', detail: 'Reads layers, entity counts and drawing units. Geometry extraction is planned (Phase 2).' },
  { ext: 'svg', label: 'SVG', dim: '2D', support: 'underlay', detail: 'Used as a scaled reference underlay; element counts reported. Vector → walls extraction is planned.' },
  { ext: 'png', label: 'PNG', dim: '2D', support: 'underlay', detail: 'Reference underlay + two-point scale calibration. Walls are traced manually.' },
  { ext: 'jpg', label: 'JPG', dim: '2D', support: 'underlay', detail: 'Reference underlay + two-point scale calibration. Walls are traced manually.' },
  { ext: 'pdf', label: 'PDF', dim: '2D', support: 'preview', detail: 'Browser preview only. Export a page as PNG to use it as an underlay (PDF rasterising is planned).' },
  { ext: 'glb', label: 'GLB / GLTF', dim: '3D', support: 'planned', detail: 'Not supported in this build. Planned: preview, scale/orientation check, floor-level selection.' },
  { ext: 'gltf', label: 'GLB / GLTF', dim: '3D', support: 'planned', detail: 'Not supported in this build.' },
  { ext: 'obj', label: 'OBJ', dim: '3D', support: 'planned', detail: 'Not supported in this build. Planned alongside GLB.' },
];

export const SUPPORT_LABEL: Record<FormatSupport, string> = {
  underlay: 'Underlay + manual tracing',
  summary: 'Inspect only',
  preview: 'Preview only',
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

export function inspectSvg(text: string): { w: number; h: number; counts: Record<string, number> } | null {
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
  return { w, h, counts };
}
