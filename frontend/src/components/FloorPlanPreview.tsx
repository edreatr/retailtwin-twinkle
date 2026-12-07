import { useMemo } from 'react';
import { fixtureZone } from '../domain/geometry';
import { buildNavGrid } from '../domain/navgrid';
import type { Category, FloorPlan } from '../domain/types';
import { boxOf, zoneBox } from '../domain/snap';
import { zoneLabelSpot } from '../domain/zoneLabel';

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
};

/** Read-only SVG rendering of the shared floor-plan geometry. Used outside the editor (import, simulation, results). */
export function FloorPlanPreview({ fp, cats, showNav = false, showZones = true, zoneLines = false, showPaths = false, className, children, beneath, view }: {
  fp: FloorPlan;
  cats: Category[];
  /** Zoom (1 = whole plan) and the plan point at the centre of the view, in metres. */
  view?: { zoom: number; cx: number; cy: number };
  showNav?: boolean;
  showZones?: boolean;
  /** Zone outlines (no fill) and names drawn over `beneath`, so a heatmap does not hide the zoning. */
  zoneLines?: boolean;
  showPaths?: boolean;
  className?: string;
  /** Drawn on top of everything, in plan metres. */
  children?: React.ReactNode;
  /** Drawn above the floor and zones but beneath walls and fixtures (e.g. a heatmap), in plan metres. */
  beneath?: React.ReactNode;
}) {
  const col = useMemo(() => new Map(cats.map((c) => [c.id, c.color])), [cats]);
  const nav = useMemo(() => (showNav ? buildNavGrid(fp) : null), [showNav, fp]);
  const m = 1.2;
  return (
    <svg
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
        const c = (z.categoryId && col.get(z.categoryId)) || '#8a93a1';
        const style = { fill: c, opacity: 0.16, stroke: c, strokeWidth: 0.04, strokeDasharray: '0.25 0.15' };
        return z.polygon ? <polygon key={z.id} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...style} /> : <rect key={z.id} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...style} />;
      })}
      {beneath}
      {zoneLines && fp.zones.map((z) => {
        const c = (z.categoryId && col.get(z.categoryId)) || '#8a93a1';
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
      {(showZones || zoneLines) && <ZoneLabels fp={fp} col={col} />}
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
        const colour = (z.categoryId && col.get(z.categoryId)) || z.color || '#8a93a1';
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
