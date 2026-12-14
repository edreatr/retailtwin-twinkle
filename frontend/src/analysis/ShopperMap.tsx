import { Eye, Footprints, Hand, Minus, MousePointerClick, Plus, RotateCcw, Users } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArchPlan } from '../components/ArchPlan';
import { Card, Notice, Segmented } from '../components/ui';
import { corners, zoneArea } from '../domain/geometry';
import { zoneBox } from '../domain/snap';
import type { Category, FloorPlan, SimulationResult, Zone } from '../domain/types';
import { gridOf, HEAT_RAMP, heatScale, type HeatLayer } from './analysis';
import { TRUST, type FixtureRow, type ShopperFilter } from './insight';
import { TrustBadge } from './TrustBadge';

export type MapLayer = 'exposure' | HeatLayer;

/** Highlight for the picked fixture: magenta, which no map layer uses, so it shows on every colour. */
export const PICK = '#e0218a';

/** Bounding box of a fixture or zone by id on a plan, metres; null if the plan has no such item. */
function itemBox(fp: FloorPlan, id: string): { x0: number; y0: number; x1: number; y1: number } | null {
  const o = fp.objects.find((x) => x.id === id);
  const z = o ? null : fp.zones.find((x) => x.id === id);
  const pts = o ? corners(o) : z?.polygon?.length ? z.polygon : z ? [{ x: z.x - z.width / 2, y: z.y - z.depth / 2 }, { x: z.x + z.width / 2, y: z.y + z.depth / 2 }] : null;
  if (!pts) return null;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/**
 * A pulsing ring round each changed fixture or zone (by id) so the eye finds what moved. Items the plan does not have
 * (added on the other side of a comparison) are skipped. Draw inside an ArchPlan (plan metres).
 */
export function PulseMarks({ fp, ids, color = PICK, still = false }: { fp: FloorPlan; ids: readonly string[]; color?: string; still?: boolean }) {
  const PAD = 0.45;
  return (
    <g pointerEvents="none" aria-hidden>
      {ids.map((id) => {
        const b = itemBox(fp, id);
        if (!b) return null;
        const box = { x: b.x0 - PAD, y: b.y0 - PAD, width: b.x1 - b.x0 + 2 * PAD, height: b.y1 - b.y0 + 2 * PAD, rx: 0.35 };
        return (
          <g key={id}>
            {still ? (
              <rect {...box} fill="none" stroke={color} strokeOpacity={0.85} strokeWidth={0.08} strokeDasharray="0.35 0.2" />
            ) : (
              <>
                <rect {...box} fill={color} fillOpacity={0.14} stroke={color} strokeWidth={0.12} />
                <rect {...box} className="change-pulse" fill="none" stroke={color} strokeWidth={0.14} />
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** Outline of the zone(s) the analysis is talking about: near-black, so it reads on every layer and zone colour. */
export const FOCUS = '#1d2129';

/** The zone(s) to light up on the map, and the words on its tag. */
export interface ZoneFocus {
  zones: Zone[];
  /** Tag text, e.g. the zone or category name. */
  label: string;
}

/** A zone's outline as points (its polygon, or its rectangle). */
export function zoneRing(z: Zone) {
  return z.polygon?.length
    ? z.polygon
    : [
        { x: z.x - z.width / 2, y: z.y - z.depth / 2 },
        { x: z.x + z.width / 2, y: z.y - z.depth / 2 },
        { x: z.x + z.width / 2, y: z.y + z.depth / 2 },
        { x: z.x - z.width / 2, y: z.y + z.depth / 2 },
      ];
}

/**
 * Lights up the focused zone(s) on the 2D map, in the plan's drafting style: the rest of the store fades back, the zone
 * gets a crisp outline on a white halo with corner brackets just outside it, and a squared label (its colour, name and
 * floor area) sits on a short leader above it. A soft ring pulses once when the focus changes. Clicks pass through.
 */
function ZoneSpotlight({ focus, fp, cats }: { focus: ZoneFocus; fp: FloorPlan; cats: Category[] }) {
  const m = 2;
  const ring = (z: Zone) => `M${zoneRing(z).map((q) => `${q.x} ${q.y}`).join('L')}Z`;
  const veil = `M${-m} ${-m}H${fp.widthM + m}V${fp.depthM + m}H${-m}Z` + focus.zones.map(ring).join('');
  const size = Math.max(fp.widthM, fp.depthM);
  const fs = Math.max(0.28, Math.min(0.52, size / 52));
  const line = Math.max(0.05, size / 500);
  const key = focus.zones.map((z) => z.id).join('|');
  return (
    <g key={key} pointerEvents="none" aria-hidden className="zone-focus-in">
      <path d={veil} fillRule="evenodd" fill="#f4f2ee" fillOpacity={0.58} />
      {focus.zones.map((z) => {
        const d = ring(z);
        const b = zoneBox(z);
        const color = (z.categoryId && cats.find((c) => c.id === z.categoryId)?.color) || z.color || '#8a93a1';
        const name = (focus.zones.length > 1 ? z.name.trim() || focus.label : focus.label).toUpperCase();
        const area = `${Math.round(zoneArea(z))} m²`;
        // Corner brackets a little outside the zone's box, like a selection on a drawing.
        const o = fs * 0.45;
        const arm = Math.min(fs * 1.6, (b.maxX - b.minX) / 3, (b.maxY - b.minY) / 3);
        const x0 = b.minX - o, x1 = b.maxX + o, y0 = b.minY - o, y1 = b.maxY + o;
        const brackets = `M${x0} ${y0 + arm}V${y0}H${x0 + arm}M${x1 - arm} ${y0}H${x1}V${y0 + arm}M${x1} ${y1 - arm}V${y1}H${x1 - arm}M${x0 + arm} ${y1}H${x0}V${y1 - arm}`;
        // The label: swatch, name, area. Above the zone on a leader, or inside its top edge at the top of the plan.
        const pad = fs * 0.55;
        const sw = fs * 0.75;
        const w = pad + sw + fs * 0.45 + name.length * fs * 0.66 + fs * 0.7 + area.length * fs * 0.56 + pad;
        const h = fs * 1.9;
        const above = y0 - h - fs * 0.9 >= -m;
        const ty = above ? y0 - h - fs * 0.9 : b.minY + fs * 0.4;
        const tx = Math.min(Math.max((b.minX + b.maxX) / 2 - w / 2, -m), fp.widthM + m - w);
        const cx = (b.minX + b.maxX) / 2;
        return (
          <g key={z.id}>
            <path d={d} fill={color} fillOpacity={0.12} />
            <path d={d} fill="none" stroke={color} strokeLinejoin="round" className="zone-focus-pulse" />
            <path d={d} fill="none" stroke="#ffffff" strokeWidth={line * 4} strokeLinejoin="round" />
            <path d={d} fill="none" stroke={FOCUS} strokeWidth={line * 1.3} strokeLinejoin="round" />
            <path d={brackets} fill="none" stroke={FOCUS} strokeWidth={line * 1.6} strokeLinecap="square" />
            {above && <line x1={cx} y1={ty + h} x2={cx} y2={y0} stroke={FOCUS} strokeWidth={line} />}
            {above && <circle cx={cx} cy={b.minY} r={line * 2.2} fill={FOCUS} />}
            <g transform={`translate(${tx} ${ty})`}>
              <rect width={w} height={h} rx={fs * 0.18} fill="#ffffff" stroke={FOCUS} strokeWidth={line} />
              <rect x={pad} y={(h - sw) / 2} width={sw} height={sw} rx={fs * 0.12} fill={color} stroke="rgba(0,0,0,0.15)" strokeWidth={line * 0.5} />
              <text x={pad + sw + fs * 0.45} y={h / 2} fontSize={fs} fontWeight={700} letterSpacing={fs * 0.05} dominantBaseline="central" fill={FOCUS}>
                {name}
                <tspan dx={fs * 0.6} fontWeight={500} letterSpacing={0} fill="#6b6e73">{area}</tspan>
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}

/** Loaded on first use, so the 2D page (and tests) never pull in three.js. */
const ShopperMap3D = lazy(() => import('./ShopperMap3D').then((m) => ({ default: m.ShopperMap3D })));

/**
 * Soft spectral scale for the floor layers (walking, stopping, crowding): calm blue for quiet floor, through mint and
 * yellow, to warm coral for the busiest spots. The fixture layer ("Seen by") keeps a single blue, light → dark.
 */
export const FLOOR_RAMP = ['#9fb3f2', '#a6cdf3', '#b2e3e6', '#c9edc9', '#e8f2b0', '#fbe8a2', '#f9d08f', '#f4b383', '#ee9a80', '#e5807c'] as const;

/** Ramps per layer. "Seen by" gets steadily darker (checked in tests); the floor layers use FLOOR_RAMP. */
export const RAMPS: Record<MapLayer, readonly string[]> = {
  exposure: HEAT_RAMP,
  footfall: FLOOR_RAMP,
  dwell: FLOOR_RAMP,
  congestion: FLOOR_RAMP,
};

export function rampAt(ramp: readonly string[], t: number): string {
  const x = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(x));
  const f = x - i;
  const p = (h: string) => [1, 3, 5].map((j) => parseInt(h.slice(j, j + 2), 16));
  const a = p(ramp[i]);
  const b = p(ramp[i + 1]);
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('')}`;
}

const LAYERS: { value: MapLayer; label: string; icon: ReactNode; question: string; help: string }[] = [
  { value: 'exposure', label: 'Seen by', icon: <Eye size={13} aria-hidden />, question: 'Which fixtures do shoppers walk past?', help: 'Fixtures coloured by the share of shoppers who walk past them.' },
  { value: 'footfall', label: 'Walking', icon: <Footprints size={13} aria-hidden />, question: 'Where do shoppers walk?', help: 'Where shoppers walk (all shoppers, mean over replications).' },
  { value: 'dwell', label: 'Stopping', icon: <Hand size={13} aria-hidden />, question: 'Where do shoppers stop and browse?', help: 'Where shoppers stop to browse (all shoppers). Each stop is drawn about a metre wide, so stops near each other add up. Checkout queues are not included: buyers are sent there, not drawn to it.' },
  { value: 'congestion', label: 'Crowding', icon: <Users size={13} aria-hidden />, question: 'Where does it get crowded?', help: 'Where shoppers are close together (all shoppers).' },
];

/** The layer switch, also used above a pair of maps. */
export function MapLayerPicker({ layer, onLayer }: { layer: MapLayer; onLayer: (l: MapLayer) => void }) {
  return <Segmented size="sm" value={layer} onChange={onLayer} options={LAYERS.map((l) => ({ value: l.value, label: <span className="inline-flex items-center gap-1.5">{l.icon}{l.label}</span>, title: l.help }))} />;
}

/** Shared scale for two maps: the larger exposure and the larger 99th-percentile cell of the two. */
export function sharedScale(layer: MapLayer, a: { result: SimulationResult; rows: FixtureRow[] }, b: { result: SimulationResult; rows: FixtureRow[] }) {
  const pctMax = (rows: FixtureRow[]) => Math.max(1, ...rows.map((x) => (Number.isFinite(x.passedPct) ? x.passedPct : 0)));
  const cap = (r: SimulationResult) => (layer === 'exposure' ? 0 : heatScale(gridOf(r, layer) ?? []).cap);
  return { maxPct: Math.max(pctMax(a.rows), pctMax(b.rows)), cap: Math.max(cap(a.result), cap(b.result)) };
}

const fmt = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v.toFixed(1));

/** The floor plan with a heat layer and clickable fixtures. */
export type MapZoom = { zoom: number; cx: number; cy: number };

/** What a "Show on map" button points at. key changes on every press, so pressing again zooms back in. */
export type MapCallout = { key: number; label: string; at?: { x: number; y: number } };

export function ShopperMap({ result: r, fp, cats, rows, filter, layer, onLayer, selectedId, onSelect, shared, title, hidePicker, zoneId, onZone, markZones, pulseIds, pulseStill, plain, zoomView, onZoomView, actions, focus, onClear, callout }: {
  result: SimulationResult;
  fp: FloorPlan;
  cats: Category[];
  rows: FixtureRow[];
  filter: ShopperFilter;
  layer: MapLayer;
  onLayer: (l: MapLayer) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Comparison: the same colour scale on both maps, a custom title, and the layer picker shown elsewhere. */
  shared?: { maxPct: number; cap: number };
  title?: React.ReactNode;
  hidePicker?: boolean;
  /** The zone open in the panel beside the map, outlined; clicking a zone's floor picks it. */
  zoneId?: string | null;
  onZone?: (id: string) => void;
  /** A click on empty floor (no zone or fixture under it, 2D): stop focusing on a zone or fixture. */
  onClear?: () => void;
  /** Zones to outline and tint (e.g. two areas a change swapped). */
  markZones?: string[];
  /** Fixtures and zones to ring with a pulse (e.g. what a new layout changed), drawn on top in 2D. */
  pulseIds?: readonly string[];
  /** Draw pulseIds as a fine still outline instead of a pulse. */
  pulseStill?: boolean;
  /** Plan only: no heat, plain fixtures. */
  plain?: boolean;
  /** 2D zoom and pan, controlled (so two maps can move together); missing = the map keeps its own. */
  zoomView?: MapZoom;
  onZoomView?: (v: MapZoom) => void;
  /** Buttons in the header (shown when the layer picker is hidden). */
  actions?: React.ReactNode;
  /** Zone(s) the panel or a note is about: lit up on the map. */
  focus?: ZoneFocus | null;
  /** What "Show on map" points at: a label, and a spot to zoom to and pin (missing = the label only). */
  callout?: MapCallout | null;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [hoverZone, setHoverZone] = useState<string | null>(null);
  const [view, setView] = useState<'2d' | '3d'>('2d');
  // 2D zoom and pan: scroll zooms towards the pointer, drag moves once zoomed in.
  const home: MapZoom = { zoom: 1, cx: fp.widthM / 2, cy: fp.depthM / 2 };
  const [ownZoom, setOwnZoom] = useState<MapZoom>(home);
  const zv = zoomView ?? ownZoom;
  const setZv = onZoomView ?? setOwnZoom;
  const zvRef = useRef(zv);
  zvRef.current = zv;
  const shell = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const toPlan = (cx: number, cy: number) => {
    const svg = shell.current?.querySelector('svg');
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = svg.createSVGPoint();
    pt.x = cx;
    pt.y = cy;
    const q = pt.matrixTransform(m.inverse());
    return { x: q.x, y: q.y, k: 1 / m.a };
  };
  // A new callout: zoom in on its spot (2D), so it is plain what is being shown.
  useEffect(() => {
    if (!callout) return;
    setZv(callout.at ? { zoom: 2.5, cx: callout.at.x, cy: callout.at.y } : home);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callout?.key]);
  const zoomAt = (f: number, at?: { x: number; y: number }) => {
    const v = zvRef.current;
    const z = Math.max(1, Math.min(10, v.zoom * f));
    if (z <= 1.001) return setZv(home);
    const p = at ?? { x: v.cx, y: v.cy };
    const k = v.zoom / z;
    setZv({ zoom: z, cx: p.x + (v.cx - p.x) * k, cy: p.y + (v.cy - p.y) * k });
  };
  useEffect(() => {
    const el = shell.current;
    if (!el || view !== '2d') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = toPlan(e.clientX, e.clientY);
      zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, p ?? undefined);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  const sameLayout = fp.layoutVersion === r.meta.layoutVersion;
  const byId = useMemo(() => new Map(fp.objects.map((o) => [o.id, o])), [fp.objects]);
  const stopping = layer === 'dwell';
  const grid = layer === 'exposure' || plain ? null : gridOf(r, layer);
  const own = useMemo(() => heatScale(grid ?? []), [grid]);
  const scale = shared ? { ...own, cap: shared.cap, capped: own.max > shared.cap } : own;
  const maxPct = shared?.maxPct ?? Math.max(1, ...rows.map((x) => (Number.isFinite(x.passedPct) ? x.passedPct : 0)));
  const ramp = RAMPS[layer];
  const { cols, cell } = r.grids;
  const heat = useMemo(() => (grid && scale.cap > 0 ? smoothHeat(grid, cols, r.grids.rows, ramp, heatOpts(layer)) : null), [grid, cols, r.grids.rows, ramp, layer]);
  const hovered = rows.find((x) => x.id === hover);
  const selectedObj = selectedId ? byId.get(selectedId) : undefined;
  const selectedPts = selectedObj ? corners(selectedObj).map((p) => `${p.x},${p.y}`).join(' ') : '';
  const fixtureColors = useMemo(
    () => new Map(rows.filter((x) => Number.isFinite(x.passedPct)).map((x) => [x.id, rampAt(ramp, x.passedPct / maxPct)])),
    [rows, maxPct, ramp],
  );
  const meta = LAYERS.find((l) => l.value === layer)!;
  const exposureMissing = layer === 'exposure' && rows.every((x) => !Number.isFinite(x.passedPct));

  return (
    <Card
      pad={false}
      fill
      title={title ?? <span className="flex items-center gap-2">Store map <TrustBadge kind="layout" /></span>}
      subtitle={hidePicker ? undefined : meta.question}
      actions={hidePicker ? actions : <MapLayerPicker layer={layer} onLayer={onLayer} />}
    >
      {!sameLayout && !r.layout && (
        <div className="px-4 pt-3">
          <Notice tone="warn" title="The layout changed since this run">Fixtures are drawn where they are now, which may not be where shoppers saw them.</Notice>
        </div>
      )}
      {exposureMissing && (
        <div className="px-4 pt-3">
          <Notice tone="warn" title="Re-run for exposure">This result is from an older engine and did not record how many shoppers walk past each fixture.</Notice>
        </div>
      )}
      <div
        ref={shell}
        className={`soft-canvas-shell relative m-2 min-h-[560px] flex-1 touch-none overflow-hidden rounded-xl ${view === '2d' && zv.zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onPointerLeave={() => {
          setHover(null);
          drag.current = null;
        }}
        onPointerDown={(e) => {
          if (view === '2d' && zv.zoom > 1 && e.button === 0) drag.current = { x: e.clientX, y: e.clientY, cx: zv.cx, cy: zv.cy, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          d.moved = true;
          const k = toPlan(e.clientX, e.clientY)?.k ?? 0.05;
          setZv({ ...zvRef.current, cx: d.cx - dx * k, cy: d.cy - dy * k });
        }}
        onPointerUp={() => (drag.current = null)}
        onClickCapture={(e) => {
          // A drag is not a click on a fixture (nor a click outside one).
          if (drag.current?.moved) e.stopPropagation();
        }}
        onClick={(e) => {
          if (view === '2d' && onClear && !(e.target as Element).closest('[data-pick]')) onClear();
        }}
      >
        {view === '3d' ? (
          <Suspense fallback={<div className="grid h-full place-items-center text-[12.5px] text-mute">Loading 3D view…</div>}>
          <ShopperMap3D
            fp={fp}
            cats={cats}
            rows={rows}
            colors={layer === 'exposure' ? fixtureColors : null}
            heat={layer === 'exposure' || !heat ? null : { canvas: heat.canvas, width: cols * cell, depth: r.grids.rows * cell }}
            selectedId={selectedId}
            onSelect={onSelect}
            onHover={setHover}
            focus={focus ?? null}
            pulseIds={pulseIds}
          />
          </Suspense>
        ) : (
        <ArchPlan
          fp={fp}
          cats={cats}
          showZones={false}
          zoneLines
          view={zv}
          className="absolute left-3 top-3 block h-[calc(100%-24px)] w-[calc(100%-24px)]"
          beneath={
            heat ? <image href={heat.url} x={0} y={0} width={cols * cell} height={r.grids.rows * cell} preserveAspectRatio="none" aria-hidden /> : undefined
          }
        >
          {markZones?.length
            ? fp.zones.filter((z) => markZones.includes(z.id)).map((z) => {
                const tint = (z.categoryId && cats.find((c) => c.id === z.categoryId)?.color) || '#8a93a1';
                const shape = { fill: tint, fillOpacity: 0.35, stroke: PICK, strokeWidth: 0.16, strokeDasharray: '0.45 0.25', pointerEvents: 'none' as const };
                return z.polygon?.length ? (
                  <polygon key={`mark-${z.id}`} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...shape} />
                ) : (
                  <rect key={`mark-${z.id}`} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...shape} />
                );
              })
            : null}
          {onZone &&
            fp.zones.map((z) => {
              const on = z.id === zoneId;
              const tint = (z.categoryId && cats.find((c) => c.id === z.categoryId)?.color) || '#8a93a1';
              // Picked: a light wash of its colour (the spotlight draws the outline and label). Hover: a fine dark outline.
              const hov = hoverZone === z.id && !on;
              const shape = { 'data-pick': true, fill: on ? tint : hov ? FOCUS : '#ffffff', fillOpacity: on ? 0.16 : hov ? 0.05 : 0.001, stroke: hov ? FOCUS : 'none', strokeOpacity: 0.7, strokeWidth: 0.06, style: { cursor: 'pointer' }, onClick: () => onZone(z.id), onPointerEnter: () => setHoverZone(z.id), onPointerLeave: () => setHoverZone(null) };
              return z.polygon?.length ? (
                <polygon key={`zone-${z.id}`} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...shape}><title>{z.name}</title></polygon>
              ) : (
                <rect key={`zone-${z.id}`} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...shape}><title>{z.name}</title></rect>
              );
            })}
          {rows.map((x) => {
            const o = byId.get(x.id);
            if (!o) return null;
            const pts = corners(o).map((p) => `${p.x},${p.y}`).join(' ');
            const sel = x.id === selectedId;
            const tinted = layer === 'exposure' && !plain;
            const fill = tinted && Number.isFinite(x.passedPct) ? rampAt(ramp, x.passedPct / maxPct) : 'transparent';
            return (
              <polygon
                key={x.id}
                data-pick
                points={pts}
                fill={tinted ? fill : '#f3f3f1'}
                fillOpacity={tinted ? 0.95 : stopping && !plain ? 0.35 : 0.92}
                stroke={x.id === hover ? '#3b4250' : x.unreachable ? '#c0392b' : sel ? '#ffffff' : '#8a93a1'}
                strokeWidth={x.id === hover ? 0.1 : sel ? 0.06 : 0.04}
                style={{ cursor: 'pointer' }}
                onPointerEnter={() => setHover(x.id)}
                onClick={() => onSelect(x.id)}
                role="button"
                aria-label={`${x.name}: ${Number.isFinite(x.passedPct) ? `${Math.round(x.passedPct)}% of shoppers walk past` : 'details'}`}
              />
            );
          })}
          {focus && focus.zones.length > 0 && <ZoneSpotlight focus={focus} fp={fp} cats={cats} />}
          {pulseIds?.length ? <PulseMarks fp={fp} ids={pulseIds} still={pulseStill} /> : null}
          {callout?.at && (
            // "Show on map": a big pulsing pin on the spot, readable at any zoom.
            <g pointerEvents="none" aria-hidden>
              <circle cx={callout.at.x} cy={callout.at.y} r={1.6} fill={PICK} fillOpacity={0.12} stroke={PICK} strokeWidth={0.2}>
                <animate attributeName="r" values="1.2;2.2;1.2" dur="1.6s" repeatCount="indefinite" />
                <animate attributeName="stroke-opacity" values="0.9;0.2;0.9" dur="1.6s" repeatCount="indefinite" />
              </circle>
              <circle cx={callout.at.x} cy={callout.at.y} r={0.35} fill={PICK} stroke="#fff" strokeWidth={0.1} />
            </g>
          )}
          {selectedObj && (
            // The picked fixture: a bright pulsing ring that stands out on every layer and colour.
            <g pointerEvents="none" aria-hidden>
              <polygon points={selectedPts} fill="none" stroke={PICK} strokeOpacity={0.35} strokeLinejoin="round" strokeWidth={0.5}>
                <animate attributeName="stroke-width" values="0.3;0.9;0.3" dur="1.6s" repeatCount="indefinite" />
                <animate attributeName="stroke-opacity" values="0.5;0.1;0.5" dur="1.6s" repeatCount="indefinite" />
              </polygon>
              <polygon points={selectedPts} fill="none" stroke={PICK} strokeLinejoin="round" strokeWidth={0.18} />
            </g>
          )}
        </ArchPlan>
        )}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-center gap-1.5 rounded-full bg-panel/85 px-2.5 py-1 text-[11px] text-mute shadow-sm backdrop-blur">
          <MousePointerClick size={12} aria-hidden />
          {view === '3d' ? 'Click a fixture · drag to turn (✋ to move) · right-drag moves · scroll zooms' : `${onZone ? `Click a zone or a fixture for details${onClear ? ' · click outside to clear' : ''}` : 'Click a fixture for details'} · scroll zooms${zv.zoom > 1 ? ' · drag moves' : ''}`}
        </div>
        {view === '2d' && (
          <div data-pick className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-full bg-panel/90 p-0.5 shadow-sm backdrop-blur">
            <button type="button" className="grid h-7 w-7 place-items-center rounded-full text-ink-2 hover:bg-sunken" onClick={() => zoomAt(1.4)} title="Zoom in" aria-label="Zoom in"><Plus size={14} /></button>
            <button type="button" className="grid h-7 w-7 place-items-center rounded-full text-ink-2 hover:bg-sunken disabled:opacity-40" onClick={() => zoomAt(1 / 1.4)} disabled={zv.zoom <= 1} title="Zoom out" aria-label="Zoom out"><Minus size={14} /></button>
            <button type="button" className="grid h-7 w-7 place-items-center rounded-full text-ink-2 hover:bg-sunken disabled:opacity-40" onClick={() => setZv(home)} disabled={zv.zoom <= 1} title="Whole store" aria-label="Back to the whole store"><RotateCcw size={13} /></button>
          </div>
        )}
        <div data-pick className="absolute right-3 top-3 z-10 rounded-full bg-panel/90 shadow-sm backdrop-blur">
          <Segmented size="sm" value={view} onChange={setView} options={[{ value: '2d' as const, label: '2D' }, { value: '3d' as const, label: '3D' }]} />
        </div>
        {callout && !hovered && (
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[70%] items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium text-white shadow-sm" style={{ background: PICK }}>
            <span className="text-white/75">Showing</span> <span className="truncate">{callout.label}</span>
          </div>
        )}
        {!callout && focus && focus.zones.length > 0 && !hovered && (
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[11px] font-medium text-white shadow-sm">
            <span className="h-2.5 w-2.5 rounded-[3px] ring-1 ring-white/60" style={{ background: (focus.zones[0].categoryId && cats.find((c) => c.id === focus.zones[0].categoryId)?.color) || '#8a93a1' }} aria-hidden />
            <span className="text-white/60">Showing</span> {focus.label}
          </div>
        )}
        {hovered && (
          <div className="hover-tip pointer-events-none absolute left-4 top-4 rounded-lg px-2.5 py-1.5 text-[12.5px] leading-tight">
            <div className="font-semibold text-ink">{hovered.name}</div>
            <div className="text-mute">
              {Number.isFinite(hovered.passedPct) ? `${Math.round(hovered.passedPct)}% walk past · ` : ''}
              {fmt(hovered.stops)} stops per run
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-line px-4 py-3">
        <Legend ramp={ramp} words={legendWords(layer, Math.round(maxPct), heat?.cap ?? scale.cap, heat ? heat.capped : scale.capped, cell)} />
        <span className="ml-auto flex items-center gap-1.5 text-[11.5px] text-mute" title={TRUST.layout.help}>
          <span className="h-3 w-3 rounded-[3px] border-2 border-[#c0392b]" aria-hidden /> Red outline: shoppers can't reach it
        </span>
        {layer !== 'exposure' && filter !== 'all' && <span className="w-full text-[11px] text-faint">The floor colours show all shoppers; fixture details follow the shopper you picked.</span>}
      </div>
    </Card>
  );
}

/** "45 s", "13 min", "1.5 h". */
function duration(sec: number) {
  if (sec < 90) return `${Math.round(sec)} s`;
  if (sec < 90 * 60) return `${Math.round(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} h`;
}

/** Plain words for each end of the colour bar, and what the darkest colour means. */
export function legendWords(layer: MapLayer, maxPct: number, cap: number, capped: boolean, cell: number) {
  const more = capped ? ' or more' : '';
  const spot = `spot (${cell === 0.5 ? '½' : cell} m square)`;
  switch (layer) {
    case 'exposure':
      return { low: 'Few walk past', high: 'Most walk past', darkest: `Darkest: ${maxPct}% of shoppers walk past the fixture` };
    case 'footfall':
      return { low: 'Few walk here', high: 'Busiest path', darkest: `Reddest: ${Math.round(cap).toLocaleString()}${more} shoppers walk over each ${spot} around here in a run` };
    case 'dwell':
      return { low: 'Nobody stops', high: 'Most browsing', darkest: `Reddest: about ${duration(cap)}${more} of browsing on each ${spot} around here, in a run. Each stop is drawn wide (about 1 m), so stops near each other add up; checkout queues are not included` };
    case 'congestion':
      return { low: 'Never crowded', high: 'Most crowded', darkest: `Reddest: shoppers are crowded on each ${spot} around here for ${duration(cap)}${more} in total, in a run` };
  }
}

/** The colour bar with words at both ends and one line saying what the darkest colour means. */
function Legend({ ramp, words }: { ramp: readonly string[]; words: { low: string; high: string; darkest: string } }) {
  return (
    <div className="min-w-[260px]">
      <div className="flex items-center gap-2.5 text-[11.5px] font-medium text-ink-2">
        <span>{words.low}</span>
        <span className="h-2.5 w-40 rounded-full ring-1 ring-black/5" style={{ background: `linear-gradient(to right, ${ramp.join(', ')})` }} aria-hidden />
        <span>{words.high}</span>
      </div>
      <div className="mt-1 text-[11px] text-faint">{words.darkest}</div>
    </div>
  );
}

/** Pixels per grid cell in the heat image, and how far the smoothing reaches (Gaussian sigma, in cells). */
const HEAT_UPSCALE = 6;
const HEAT_SIGMA_CELLS = 1.6;
/** Opacity of the floor colour, so fixtures, zones and the floor still show through a little. */
const HEAT_ALPHA = 0.82;

/**
 * Stopping: every stop is drawn where the shopper stood, but wide (Gaussian sigma 2.4 cells, about 1.2 m), so stops
 * spread along a gondola overlap and add up into one warm area, as a checkout queue's do. One very busy fixture must
 * not wash the rest out: the top 3% of the floor is the reddest (cap at the 97th percentile), and colours follow the
 * square root (gamma 0.5), so a fixture with a fifth of the busiest one's browsing still shows almost half-way up.
 */
export const STOP_HEAT = { sigma: 2.4, gamma: 0.5, cap: 0.97 };
/** Walking: the usual footprint (1.6 cells), with the same forgiving scale, so side aisles with steady traffic show
 *  rather than only the main route from the door. */
export const WALK_HEAT = { sigma: 1.6, gamma: 0.5, cap: 0.97 };
/** Smoothing and colour scale per floor layer (crowding keeps the plain scale: only real hotspots should stand out). */
export const heatOpts = (layer: MapLayer) => (layer === 'dwell' ? STOP_HEAT : layer === 'footfall' ? WALK_HEAT : undefined);

/** The smooth heat image for a floor layer. */
export function layerHeat(r: SimulationResult, layer: HeatLayer) {
  const g = gridOf(r, layer);
  if (!g || !g.some((v) => v > 0)) return null;
  return smoothHeat(g, r.grids.cols, r.grids.rows, RAMPS[layer], heatOpts(layer));
}

/** Separable Gaussian blur of a row-major grid (edges use the cells that exist). */
export function gaussian(grid: readonly number[], cols: number, rows: number, sigma: number): Float32Array {
  const rad = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * rad + 1 }, (_, i) => Math.exp(-((i - rad) ** 2) / (2 * sigma * sigma)));
  const pass = (src: ArrayLike<number>, horizontal: boolean) => {
    const out = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        let sum = 0;
        let w = 0;
        for (let d = -rad; d <= rad; d++) {
          const xx = horizontal ? x + d : x;
          const yy = horizontal ? y : y + d;
          if (xx < 0 || yy < 0 || xx >= cols || yy >= rows) continue;
          sum += src[yy * cols + xx] * k[d + rad];
          w += k[d + rad];
        }
        out[y * cols + x] = w ? sum / w : 0;
      }
    return out;
  };
  return pass(pass(grid, true), false);
}

/**
 * The heat grid as a smooth field covering the floor: values are blurred (so busy areas read as soft regions, not
 * squares), scaled to the 99th percentile of the smoothed field (or opts.cap), interpolated between cell centres, and coloured
 * on the ramp. Quiet floor is the low end of the ramp, not empty. Returns the scale top for the legend.
 */
export function smoothHeat(grid: readonly number[], cols: number, rows: number, ramp: readonly string[], opts?: { sigma: number; gamma?: number; cap?: number; fade?: number }) {
  const field = gaussian(grid, cols, rows, opts?.sigma ?? HEAT_SIGMA_CELLS);
  const sorted = Array.from(field).filter((v) => v > 0).sort((a, b) => a - b);
  const max = sorted.length ? sorted[sorted.length - 1] : 0;
  const cap = sorted.length ? Math.max(1e-9, sorted[Math.floor((opts?.cap ?? 0.99) * (sorted.length - 1))]) : 1;
  const lut = Array.from({ length: 256 }, (_, i) => {
    const hex = rampAt(ramp, i / 255);
    return [1, 3, 5].map((j) => parseInt(hex.slice(j, j + 2), 16));
  });
  const W = cols * HEAT_UPSCALE;
  const H = rows * HEAT_UPSCALE;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(W, H);
  const at = (x: number, y: number) => field[Math.min(rows - 1, Math.max(0, y)) * cols + Math.min(cols - 1, Math.max(0, x))];
  for (let py = 0; py < H; py++) {
    const fy = (py + 0.5) / HEAT_UPSCALE - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    for (let px = 0; px < W; px++) {
      const fx = (px + 0.5) / HEAT_UPSCALE - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const v = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
      const t = Math.min(1, v / cap);
      const c = lut[Math.round(t ** (opts?.gamma ?? 1) * 255)];
      const k = (py * W + px) * 4;
      img.data[k] = c[0];
      img.data[k + 1] = c[1];
      img.data[k + 2] = c[2];
      img.data[k + 3] = Math.round(255 * HEAT_ALPHA * (opts?.fade ? Math.min(1, t / opts.fade) : 1));
    }
  }
  g.putImageData(img, 0, 0);
  return { canvas, url: canvas.toDataURL('image/png'), cap, capped: max > cap };
}
