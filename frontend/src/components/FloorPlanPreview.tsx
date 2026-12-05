import { useMemo } from 'react';
import { CATEGORY_COLORS } from '../domain/categories';
import { fixtureZone, pointInZone } from '../domain/geometry';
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
export function FloorPlanPreview({ fp, cats, showNav = false, showZones = true, zoneLines = false, showPaths = false, paletteZones = false, className, children, beneath }: {
  fp: FloorPlan;
  cats: Category[];
  showNav?: boolean;
  showZones?: boolean;
  /** Zone outlines (no fill) and names drawn over `beneath`, so a heatmap does not hide the zoning. */
  zoneLines?: boolean;
  showPaths?: boolean;
  /** Zones with no category yet (a zoning plan under review) get distinct colours, so each one can be told apart. */
  paletteZones?: boolean;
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
  return (
    <svg viewBox={`${-m} ${-m} ${fp.widthM + 2 * m} ${fp.depthM + 2 * m}`} className={className} role="img" aria-label="Floor plan preview">
      <rect x={0} y={0} width={fp.widthM} height={fp.depthM} fill="#fbfbfc" stroke="#e3e6eb" strokeWidth={0.05} />
      {fp.underlay && (
        <image href={fp.underlay.dataUrl} x={fp.underlay.offsetX} y={fp.underlay.offsetY} width={fp.underlay.widthM} height={(fp.underlay.widthM * fp.underlay.pxHeight) / fp.underlay.pxWidth} opacity={fp.underlay.opacity} />
      )}
      {showZones && fp.zones.map((z) => {
        const c = zcol(z);
        const style = { fill: c, opacity: paletteZones ? 0.3 : 0.16, stroke: c, strokeWidth: 0.04, strokeDasharray: '0.25 0.15' };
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
      {(showZones || zoneLines) && (paletteZones ? <ZoneNumbers fp={fp} col={col} /> : <ZoneLabels fp={fp} col={col} />)}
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

/** A numbered disc per zone (1 = the first zone), legible at review size; the names go in a key beside the preview. */
function ZoneNumbers({ fp, col }: { fp: FloorPlan; col: Map<string, string> }) {
  const r = Math.max(fp.widthM, fp.depthM) / 45;
  return (
    <g pointerEvents="none">
      {fp.zones.map((z, i) => {
        const q = innerPoint(z);
        const p = { x: q.x - r, y: q.y - r };
        const c = (z.categoryId && col.get(z.categoryId)) || col.get(`zone:${z.id}`) || '#8a93a1';
        return (
          <g key={z.id} data-testid="zone-number">
            <circle cx={p.x + r} cy={p.y + r} r={r} style={{ fill: c, stroke: '#fff', strokeWidth: r * 0.18 }} />
            <text x={p.x + r} y={p.y + r * 1.36} fontSize={r * 1.05} fontWeight={700} textAnchor="middle" fill="#fff">{i + 1}</text>
          </g>
        );
      })}
    </g>
  );
}

/** The point of a zone furthest from its edges (on a 24 × 24 sample): a disc there sits well inside even an L-shape. */
export function innerPoint(z: FloorPlan['zones'][number]): { x: number; y: number } {
  const b = zoneBox(z);
  const ring = z.polygon && z.polygon.length >= 3 ? z.polygon : [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }];
  const edge = (x: number, y: number) => {
    let d = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], c = ring[i];
      const l2 = (c.x - a.x) ** 2 + (c.y - a.y) ** 2;
      const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * (c.x - a.x) + (y - a.y) * (c.y - a.y)) / l2)) : 0;
      d = Math.min(d, Math.hypot(x - a.x - t * (c.x - a.x), y - a.y - t * (c.y - a.y)));
    }
    return d;
  };
  let best = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }, bestD = -1;
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    const p = { x: b.minX + ((i + 0.5) / 24) * (b.maxX - b.minX), y: b.minY + ((j + 0.5) / 24) * (b.maxY - b.minY) };
    if (!pointInZone(p, z)) continue;
    const d = edge(p.x, p.y);
    if (d > bestD) [best, bestD] = [p, d];
  }
  return best;
}
