import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_COLORS } from '../domain/categories';
import { fixtureZone } from '../domain/geometry';
import { buildNavGrid } from '../domain/navgrid';
import type { Category, FloorPlan } from '../domain/types';
import { boxOf, zoneBox } from '../domain/snap';
import { innerPoint, zoneLabelSpot } from '../domain/zoneLabel';
import { placeLabels } from '../domain/labelLayout';

const STYLE: Record<string, { fill: string; stroke: string }> = {
  wall: { fill: '#2b303b', stroke: '#2b303b' },
  pillar: { fill: '#5b6270', stroke: '#3b4250' },
  window: { fill: '#a9d2ea', stroke: '#5a9cc2' },
  door: { fill: '#c9a77c', stroke: '#8a6f4f' },
  entrance: { fill: '#2fa36b', stroke: '#1f8a5b' },
  exit: { fill: '#e0a23a', stroke: '#b7791f' },
  shelf: { fill: '#cfd5de', stroke: '#8a93a1' },
  gondola: { fill: '#cfd5de', stroke: '#8a93a1' },
  fixture: { fill: '#e3e6eb', stroke: '#8a93a1' },
  table: { fill: '#e3e6eb', stroke: '#8a93a1' },
  counter: { fill: '#e3e6eb', stroke: '#8a93a1' },
  checkout: { fill: '#f3e3c3', stroke: '#9a6b1f' },
};

/** Read-only SVG rendering of the shared floor-plan geometry. Used outside the editor (import, simulation, results). */
export function FloorPlanPreview({ fp, cats, showNav = false, showZones = true, zoneLines = false, showPaths = false, paletteZones = false, numbersOnly = false, highlight, className, children, beneath, view }: {
  fp: FloorPlan;
  cats: Category[];
  /** Zoom (1 = whole plan) and the plan point at the centre of the view, in metres. */
  view?: { zoom: number; cx: number; cy: number };
  showNav?: boolean;
  showZones?: boolean;
  /** Zone outlines (no fill) and names drawn over `beneath`, so a heatmap does not hide the zoning. */
  zoneLines?: boolean;
  showPaths?: boolean;
  /** Zones with no category yet (a zoning plan under review) get distinct colours, so each one can be told apart. */
  paletteZones?: boolean;
  /** With paletteZones: only the numbered discs, no names (a mini-map whose key is the list beside it). */
  numbersOnly?: boolean;
  /** A zone to pick out: drawn solid and outlined, the others faded. */
  highlight?: string | null;
  className?: string;
  /** Drawn on top of everything, in plan metres. */
  children?: React.ReactNode;
  /** Drawn above the floor and zones but beneath walls and fixtures (e.g. a heatmap), in plan metres. */
  beneath?: React.ReactNode;
}) {
  const col = useMemo(() => {
    const m = new Map(cats.map((c) => [c.id, c.color]));
    if (paletteZones) fp.zones.forEach((z, i) => { if (!z.categoryId || !m.has(z.categoryId)) m.set(`zone:${z.id}`, CATEGORY_COLORS[i % CATEGORY_COLORS.length]); });
    return m;
  }, [cats, paletteZones, fp.zones]);
  const zcol = (z: FloorPlan['zones'][number]) => (z.categoryId && col.get(z.categoryId)) || col.get(`zone:${z.id}`) || '#8a93a1';
  const nav = useMemo(() => (showNav ? buildNavGrid(fp) : null), [showNav, fp]);
  const m = 1.2;
  // Screen pixels per plan metre, so review labels can be drawn at a readable size whatever the preview's size.
  const svgRef = useRef<SVGSVGElement>(null);
  const [ppm, setPpm] = useState(0);
  useEffect(() => {
    const el = svgRef.current;
    if (!paletteZones || !el || typeof ResizeObserver === 'undefined') return;
    const fit = () => { const r = el.getBoundingClientRect(); setPpm(Math.min(r.width / (fp.widthM + 2 * m), r.height / (fp.depthM + 2 * m))); };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, [paletteZones, fp.widthM, fp.depthM]);
  return (
    <svg
      ref={svgRef}
      viewBox={
        view && view.zoom > 1
          ? `${view.cx - (fp.widthM + 2 * m) / view.zoom / 2} ${view.cy - (fp.depthM + 2 * m) / view.zoom / 2} ${(fp.widthM + 2 * m) / view.zoom} ${(fp.depthM + 2 * m) / view.zoom}`
          : `${-m} ${-m} ${fp.widthM + 2 * m} ${fp.depthM + 2 * m}`
      }
      className={className}
      role="img"
      aria-label="Floor plan preview"
    >
      <rect x={0} y={0} width={fp.widthM} height={fp.depthM} fill="#fbfbfc" stroke="#e3e6eb" strokeWidth={0.05} />
      {fp.underlay && (
        <image href={fp.underlay.dataUrl} x={fp.underlay.offsetX} y={fp.underlay.offsetY} width={fp.underlay.widthM} height={(fp.underlay.widthM * fp.underlay.pxHeight) / fp.underlay.pxWidth} opacity={fp.underlay.opacity} />
      )}
      {showZones && fp.zones.map((z) => {
        const c = zcol(z);
        const style = highlight
          ? z.id === highlight ? { fill: c, fillOpacity: 0.7, stroke: '#17181a', strokeWidth: 0.3 } : { fill: c, opacity: 0.08, stroke: c, strokeWidth: 0.04, strokeDasharray: '0.25 0.15' }
          : { fill: c, opacity: paletteZones ? 0.3 : 0.16, stroke: c, strokeWidth: 0.04, strokeDasharray: '0.25 0.15' };
        return z.polygon ? <polygon key={z.id} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...style} /> : <rect key={z.id} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...style} />;
      })}
      {beneath}
      {zoneLines && fp.zones.map((z) => {
        const c = zcol(z);
        const shape = (style: React.SVGProps<SVGPolygonElement & SVGRectElement>) =>
          z.polygon ? <polygon points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...style} /> : <rect x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...style} />;
        return (
          <g key={z.id} fill="none" pointerEvents="none">
            {shape({ stroke: '#ffffff', strokeOpacity: 0.85, strokeWidth: 0.14 })}
            {shape({ stroke: c, strokeWidth: 0.07, strokeDasharray: '0.3 0.18' })}
          </g>
        );
      })}
      {nav && (
        <path
          fill="#c0392b"
          opacity={0.18}
          d={(() => {
            let d = '';
            for (let r = 0; r < nav.rows; r++) for (let c = 0; c < nav.cols; c++) if (nav.blocked[r * nav.cols + c]) d += `M${c * nav.cell} ${r * nav.cell}h${nav.cell}v${nav.cell}h${-nav.cell}z`;
            return d;
          })()}
        />
      )}
      {showPaths && fp.walkpaths.map((w) => (
        <polyline key={w.id} points={w.nodes.map((n) => `${n.x},${n.y}`).join(' ')} fill="none" stroke={w.mode === 'preferred' ? '#1f8a5b' : w.mode === 'restricted' ? '#d17a00' : '#c0392b'} strokeWidth={0.08} strokeDasharray="0.4 0.25" />
      ))}
      {fp.objects.filter((o) => o.visible).map((o) => {
        const s = STYLE[o.kind];
        const catId = fixtureZone(o, fp.zones)?.categoryId;
        const fill = (catId && col.get(catId)) || s.fill;
        return <rect key={o.id} x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth} transform={`translate(${o.x} ${o.y}) rotate(${o.rotation})`} fill={fill} stroke={s.stroke} strokeWidth={0.03} />;
      })}
      {children}
      {/* Zone names stay on top, so shoppers walking or browsing over them never hide them. */}
      {(showZones || zoneLines) && (paletteZones ? <ZoneNumbers fp={fp} col={col} ppm={ppm * (view && view.zoom > 1 ? view.zoom : 1)} numbersOnly={numbersOnly} /> : <ZoneLabels fp={fp} col={col} />)}
    </svg>
  );
}

/**
 * Zone names, drawn as in Design: semibold uppercase in the zone's colour, top-left of the zone or on the first grid spot
 * no fixture covers, above the fixtures and the shoppers. Only a label that still overlaps a fixture gets a faint
 * light tag behind it. Sizes are in plan metres, scaled to the plan.
 */
function ZoneLabels({ fp, col }: { fp: FloorPlan; col: Map<string, string> }) {
  const fs = Math.max(0.22, Math.min(0.42, Math.max(fp.widthM, fp.depthM) / 60));
  const pad = fs * 0.5;
  const blockers = fp.objects.filter((o) => o.visible !== false).map(boxOf);
  return (
    <g pointerEvents="none">
      {fp.zones.map((z) => {
        const text = z.name.trim().toUpperCase();
        if (!text) return null;
        const colour = (z.categoryId && col.get(z.categoryId)) || col.get(`zone:${z.id}`) || z.color || '#8a93a1';
        // Rough text size for a semibold uppercase sans: about 0.66 em per letter.
        const w = text.length * fs * 0.66, h = fs * 1.15;
        const p = zoneLabelSpot(zoneBox(z), blockers, w, h, 0.5, pad, pad * 0.8);
        const overlaps = blockers.some((b) => p.x < b.maxX && p.x + w > b.minX && p.y < b.maxY && p.y + h > b.minY);
        const t = fs * 0.15;
        return (
          <g key={z.id}>
            {overlaps && <rect x={p.x - t} y={p.y - t} width={w + 2 * t} height={h + 2 * t} rx={fs * 0.25} fill="#fbfbfc" opacity={0.85} />}
            <text x={p.x} y={p.y + fs * 0.9} fontSize={fs} fontWeight={600} fill={colour} opacity={0.95}>{text}</text>
          </g>
        );
      })}
    </g>
  );
}

/** Colours for a zoning plan under review, the same ones FloorPlanPreview's paletteZones draws (for a key beside it). */
export const reviewZoneColour = (i: number) => CATEGORY_COLORS[i % CATEGORY_COLORS.length];

/** Width of a bold capital, in ems (the zone names are upper case): the pill fits its name, so the name never runs
 *  past its edge onto the drawing's own text underneath. */
const CAP_W = 0.72;

/** A numbered disc per zone (1 = the first zone), legible at review size; the names go in a key beside the preview. */
function ZoneNumbers({ fp, col, ppm, numbersOnly = false }: { fp: FloorPlan; col: Map<string, string>; ppm: number; numbersOnly?: boolean }) {
  // A numbered disc and the zone's name, at a readable size on screen (~10 px), wrapped to the zone's width and placed
  // so no two labels overlap; the number matches the key beside the preview.
  const px = ppm > 0 ? 1 / ppm : Math.max(fp.widthM, fp.depthM) / 330;
  const fs = 10 * px, lh = fs * 1.15, r = fs * 0.75, pad = 2.5 * px;
  const items = fp.zones.map((z, i) => {
    const b = zoneBox(z);
    const maxW = Math.max(b.maxX - b.minX - 2 * pad, 7 * fs * CAP_W);
    const lines: string[] = [];
    if (!numbersOnly) for (const word of z.name.trim().toUpperCase().split(/\s+/)) {
      const last = lines[lines.length - 1];
      if (last && (last.length + 1 + word.length) * fs * CAP_W <= maxW) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    const w = numbersOnly ? 2 * r + 2 * pad : 2 * r + 3 * px + Math.max(...lines.map((l) => l.length * fs * CAP_W)) + 2 * pad;
    const h = Math.max(2 * r, lines.length * lh) + 2 * pad;
    const q = innerPoint(z);
    const c = { x: q.x - w / 2, y: q.y - h / 2 };
    const all = [0, -1, 1, -2, 2, -3, 3].flatMap((k) => [{ x: c.x, y: c.y + k * h * 0.6 }, { x: c.x + k * w * 0.3, y: c.y }]);
    const onPlan = all.map((a) => ({ x: Math.min(Math.max(a.x, 0), fp.widthM - w), y: Math.min(Math.max(a.y, 0), fp.depthM - h) })); // never cut off at the edge
    const cands = onPlan;
    return { z, i, lines, w, h, cands, mustShow: true };
  });
  const spots = placeLabels(items, px * 2);
  return (
    <g pointerEvents="none">
      {items.map(({ z, i, lines, w, h }, k) => {
        const at = spots[k]!;
        const c = (z.categoryId && col.get(z.categoryId)) || col.get(`zone:${z.id}`) || '#8a93a1';
        const ty = at.y + h / 2 - ((lines.length - 1) * lh) / 2 + fs * 0.35;
        return (
          <g key={z.id} data-testid="zone-number">
            {!numbersOnly && <rect x={at.x} y={at.y} width={w} height={h} rx={h * 0.3} style={{ fill: '#ffffff', fillOpacity: 0.97, stroke: c, strokeWidth: px }} />}
            <circle cx={at.x + pad + r} cy={at.y + h / 2} r={r} style={{ fill: c, stroke: 'none' }} />
            <text x={at.x + pad + r} y={at.y + h / 2 + fs * 0.35} fontSize={fs * 0.9} fontWeight={700} textAnchor="middle" fill="#fff">{i + 1}</text>
            {lines.map((l, n) => (
              <text key={n} x={at.x + pad + 2 * r + 3 * px} y={ty + n * lh} fontSize={fs} fontWeight={600} fill="#2b303b" data-testid="zone-name">{l}</text>
            ))}
          </g>
        );
      })}
    </g>
  );
}

