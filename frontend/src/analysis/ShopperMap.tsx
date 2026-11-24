import { useMemo, useState } from 'react';
import { FloorPlanPreview } from '../components/FloorPlanPreview';
import { Card, Notice, Segmented } from '../components/ui';
import { corners } from '../domain/geometry';
import type { Category, FloorPlan, SimulationResult } from '../domain/types';
import { gridOf, HEAT_RAMP, heatScale, type HeatLayer } from './analysis';
import { filterLabel, TRUST, type FixtureRow, type ShopperFilter } from './insight';
import { TrustBadge } from './TrustBadge';

export type MapLayer = 'exposure' | HeatLayer;

/** One hue each, light → dark (luminance falls monotonically; checked in tests). */
export const RAMPS: Record<MapLayer, readonly string[]> = {
  exposure: HEAT_RAMP,
  footfall: ['#fde7da', '#fbd3bc', '#f8bd9c', '#f5a67c', '#f18f5c', '#eb6834', '#d95926', '#c04a1c', '#a23d16', '#833112', '#65260e'],
  dwell: ['#e6e0f8', '#d3c8f2', '#bfb0eb', '#ab98e4', '#9780dc', '#8268d3', '#6d52c4', '#5a40ad', '#483192', '#382576', '#291a5a'],
  congestion: ['#fee5d9', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#a50f15', '#67000d'],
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

const LAYERS: { value: MapLayer; label: string; help: string }[] = [
  { value: 'exposure', label: 'Seen by', help: 'Fixtures coloured by the share of shoppers who walk past them.' },
  { value: 'footfall', label: 'Walking', help: 'Where shoppers walk (all shoppers, mean over replications).' },
  { value: 'dwell', label: 'Stopping', help: 'Where shoppers stand and browse (all shoppers).' },
  { value: 'congestion', label: 'Crowding', help: 'Where shoppers are close together (all shoppers).' },
];

/** The layer switch, also used above a pair of maps. */
export function MapLayerPicker({ layer, onLayer }: { layer: MapLayer; onLayer: (l: MapLayer) => void }) {
  return <Segmented size="sm" value={layer} onChange={onLayer} options={LAYERS.map((l) => ({ value: l.value, label: l.label, title: l.help }))} />;
}

/** Shared scale for two maps: the larger exposure and the larger 99th-percentile cell of the two. */
export function sharedScale(layer: MapLayer, a: { result: SimulationResult; rows: FixtureRow[] }, b: { result: SimulationResult; rows: FixtureRow[] }) {
  const pctMax = (rows: FixtureRow[]) => Math.max(1, ...rows.map((x) => (Number.isFinite(x.passedPct) ? x.passedPct : 0)));
  const cap = (r: SimulationResult) => (layer === 'exposure' ? 0 : heatScale(gridOf(r, layer) ?? []).cap);
  return { maxPct: Math.max(pctMax(a.rows), pctMax(b.rows)), cap: Math.max(cap(a.result), cap(b.result)) };
}

const fmt = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v.toFixed(1));

/** The floor plan with a heat layer and clickable fixtures. */
export function ShopperMap({ result: r, fp, cats, rows, filter, layer, onLayer, selectedId, onSelect, shared, title, hidePicker }: {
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
}) {
  const [hover, setHover] = useState<string | null>(null);
  const sameLayout = fp.layoutVersion === r.meta.layoutVersion;
  const byId = useMemo(() => new Map(fp.objects.map((o) => [o.id, o])), [fp.objects]);
  const grid = layer === 'exposure' ? null : gridOf(r, layer);
  const own = useMemo(() => heatScale(grid ?? []), [grid]);
  const scale = shared ? { ...own, cap: shared.cap, capped: own.max > shared.cap } : own;
  const maxPct = shared?.maxPct ?? Math.max(1, ...rows.map((x) => (Number.isFinite(x.passedPct) ? x.passedPct : 0)));
  const ramp = RAMPS[layer];
  const { cols, cell } = r.grids;
  const cells = useMemo(
    () => (grid && scale.cap > 0 ? grid.map((v, i) => ({ i, c: v > 0 ? rampAt(ramp, v / scale.cap) : null })).filter((x): x is { i: number; c: string } => !!x.c) : []),
    [grid, scale.cap, ramp],
  );
  const hovered = rows.find((x) => x.id === hover);
  const meta = LAYERS.find((l) => l.value === layer)!;
  const exposureMissing = layer === 'exposure' && rows.every((x) => !Number.isFinite(x.passedPct));

  return (
    <Card
      pad={false}
      title={title ?? <span className="flex items-center gap-2">Store map <TrustBadge kind="layout" /></span>}
      subtitle={hidePicker ? undefined : `${meta.help}${layer === 'exposure' ? ` ${filterLabel(filter)}.` : ''} Click a fixture for details.`}
      actions={hidePicker ? undefined : <MapLayerPicker layer={layer} onLayer={onLayer} />}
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
      <div className="soft-canvas-shell relative m-2 rounded-xl p-3" onPointerLeave={() => setHover(null)}>
        <FloorPlanPreview
          fp={fp}
          cats={cats}
          showZones={false}
          className="block max-h-[520px] w-full"
          beneath={
            cells.length ? (
              <g shapeRendering="crispEdges" aria-hidden>
                {cells.map(({ i, c }) => (
                  <rect key={i} x={(i % cols) * cell} y={Math.floor(i / cols) * cell} width={cell} height={cell} fill={c} />
                ))}
              </g>
            ) : undefined
          }
        >
          {rows.map((x) => {
            const o = byId.get(x.id);
            if (!o) return null;
            const pts = corners(o).map((p) => `${p.x},${p.y}`).join(' ');
            const sel = x.id === selectedId;
            const fill = layer === 'exposure' && Number.isFinite(x.passedPct) ? rampAt(ramp, x.passedPct / maxPct) : 'transparent';
            return (
              <polygon
                key={x.id}
                points={pts}
                fill={fill}
                fillOpacity={layer === 'exposure' ? 0.95 : 0}
                stroke={sel ? '#1d2129' : x.id === hover ? '#3b4250' : x.unreachable ? '#c0392b' : '#8a93a1'}
                strokeWidth={sel ? 0.14 : x.id === hover ? 0.1 : 0.04}
                style={{ cursor: 'pointer' }}
                onPointerEnter={() => setHover(x.id)}
                onClick={() => onSelect(x.id)}
                role="button"
                aria-label={`${x.name}: ${Number.isFinite(x.passedPct) ? `${Math.round(x.passedPct)}% of shoppers walk past` : 'details'}`}
              />
            );
          })}
        </FloorPlanPreview>
        {hovered && (
          <div className="soft-panel pointer-events-none absolute left-4 top-4 rounded-lg px-2.5 py-1.5 text-[12px] leading-tight">
            <div className="font-semibold text-ink">{hovered.name}</div>
            <div className="text-mute">
              {Number.isFinite(hovered.passedPct) ? `${Math.round(hovered.passedPct)}% walk past · ` : ''}
              {fmt(hovered.stops)} stops per run
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line px-4 py-2.5 text-[11px] text-mute">
        <span className="flex items-center gap-2">
          <span className="h-2 w-24 rounded-full" style={{ background: `linear-gradient(to right, ${ramp.join(', ')})` }} aria-hidden />
          {layer === 'exposure' ? `0 – ${Math.round(maxPct)}% of shoppers walk past` : `0 – ${scale.capped ? '≥ ' : ''}${fmt(scale.cap)} ${layer === 'footfall' ? 'entries' : layer === 'dwell' ? 's stopped' : 's crowded'} per cell`}
        </span>
        {layer !== 'exposure' && filter !== 'all' && <span>Heat layers show all shoppers; the fixture colours and details follow the filter.</span>}
        <span className="ml-auto" title={TRUST.layout.help}>Red outline: unreachable</span>
      </div>
    </Card>
  );
}
