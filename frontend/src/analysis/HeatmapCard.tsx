import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FloorPlanPreview } from '../components/FloorPlanPreview';
import { Card, Notice, Segmented } from '../components/ui';
import { zoneAt } from '../domain/geometry';
import type { Category, FloorPlan, SimulationResult } from '../domain/types';
import { gridOf, HEAT_LAYERS, HEAT_RAMP, heatScale, topCells, type HeatLayer } from './analysis';

const fmt = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v.toFixed(1));

/** Heatmap of one result grid over the floor plan, with a per-cell hover readout, legend and a "busiest spots" list. */
export function HeatmapCard({ result: r, fp, cats, layer, onLayer }: { result: SimulationResult; fp: FloorPlan; cats: Category[]; layer: HeatLayer; onLayer: (l: HeatLayer) => void }) {
  const grid = gridOf(r, layer);
  const scale = useMemo(() => heatScale(grid ?? []), [grid]);
  const { cols, cell } = r.grids;
  const cells = useMemo(
    () => (grid ? grid.map((v, i) => ({ i, c: scale.color(v) })).filter((x): x is { i: number; c: string } => !!x.c) : []),
    [grid, scale],
  );
  const meta = HEAT_LAYERS.find((l) => l.id === layer)!;
  const sameLayout = fp.layoutVersion === r.meta.layoutVersion;
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ i: number; left: number; top: number } | null>(null);

  const onMove = (e: ReactPointerEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm || !grid || !box.current) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    const c = Math.floor(p.x / cell);
    const row = Math.floor(p.y / cell);
    if (c < 0 || row < 0 || c >= cols || row >= r.grids.rows) return setHover(null);
    const b = box.current.getBoundingClientRect();
    setHover({ i: row * cols + c, left: e.clientX - b.left, top: e.clientY - b.top });
  };

  const hx = hover ? ((hover.i % cols) + 0.5) * cell : 0;
  const hy = hover ? (Math.floor(hover.i / cols) + 0.5) * cell : 0;
  const hzone = hover && sameLayout ? zoneAt({ x: hx, y: hy }, fp.zones) : undefined;
  const top = useMemo(() => topCells(r, layer, 5), [r, layer]);

  return (
    <Card
      pad={false}
      title="Where shoppers go"
      subtitle={<>{meta.help} <span className="text-faint">{(r.grids.seeds ?? 1) > 1 ? `Mean of ${r.grids.seeds} runs (seeds); ranges per fixture are in the table.` : 'Single run (one seed).'}</span></>}
      actions={
        <Segmented
          size="sm"
          value={layer}
          onChange={onLayer}
          options={HEAT_LAYERS.map((l) => ({ value: l.id, label: l.label, disabled: !gridOf(r, l.id), title: gridOf(r, l.id) ? l.help : 'Not recorded by this engine version' }))}
        />
      }
    >
      {!sameLayout && (
        <div className="px-4 pt-3">
          <Notice tone="warn" title="The layout has changed since this run">The heatmap is drawn over the current plan, so fixtures may not line up with where shoppers were.</Notice>
        </div>
      )}
      <div ref={box} className="soft-canvas-shell relative m-2 rounded-xl p-3" onPointerLeave={() => setHover(null)}>
        <FloorPlanPreview
          fp={fp}
          cats={cats}
          showZones={false}
          className="block max-h-[480px] w-full"
          beneath={
            <g shapeRendering="crispEdges" aria-hidden>
              {cells.map(({ i, c }) => (
                <rect key={i} x={(i % cols) * cell} y={Math.floor(i / cols) * cell} width={cell} height={cell} fill={c} />
              ))}
            </g>
          }
        >
          {/* zone outlines and names, so the heat reads against the layout */}
          {fp.zones.map((z) => (
            <g key={z.id} pointerEvents="none">
              {z.polygon ? (
                <polygon points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke="#5b5a57" strokeWidth={0.04} strokeDasharray="0.25 0.15" opacity={0.7} />
              ) : (
                <rect x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} fill="none" stroke="#5b5a57" strokeWidth={0.04} strokeDasharray="0.25 0.15" opacity={0.7} />
              )}
              <text x={z.x - z.width / 2 + 0.2} y={z.y - z.depth / 2 + 0.55} fontSize={0.42} fill="#444442" fontWeight={600}>
                {z.name}
              </text>
            </g>
          ))}
          {hover && <rect x={hx - cell / 2} y={hy - cell / 2} width={cell} height={cell} fill="none" stroke="#1d2129" strokeWidth={0.06} pointerEvents="none" />}
          <rect x={0} y={0} width={fp.widthM} height={fp.depthM} fill="transparent" onPointerMove={onMove} />
        </FloorPlanPreview>
        {hover && grid && (
          <div
            className="soft-panel pointer-events-none absolute z-10 rounded-lg px-2.5 py-1.5 text-[12px] leading-tight"
            style={{ left: Math.min(hover.left + 14, (box.current?.clientWidth ?? 0) - 170), top: Math.max(4, hover.top - 52) }}
          >
            <div className="tnum text-[14px] font-semibold text-ink">
              {fmt(grid[hover.i])} <span className="text-[11px] font-normal text-mute">{meta.unit}</span>
            </div>
            <div className="text-mute">
              {hzone ? `${hzone.name} · ` : ''}({hx.toFixed(1)} m, {hy.toFixed(1)} m)
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-start gap-x-8 gap-y-3 border-t border-line px-4 py-3 text-[12px]">
        <div className="min-w-[220px] flex-1">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">{meta.label}, whole run</div>
          <div className="h-2.5 w-full max-w-[320px] rounded-full" style={{ background: `linear-gradient(to right, ${HEAT_RAMP.join(', ')})` }} />
          <div className="mt-1 flex max-w-[320px] justify-between text-[11px] text-mute">
            <span className="tnum">&gt; 0</span>
            <span className="tnum">
              {scale.capped ? '≥ ' : ''}
              {fmt(scale.cap)} {meta.unit}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-faint">Unshaded cells had none. Darkest is the top 1% of cells (max {fmt(scale.max)}).</p>
        </div>
        <div className="min-w-[220px] flex-1">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">Busiest spots</div>
          {top.length ? (
            <ol className="space-y-0.5">
              {top.map((t, k) => {
                const z = sameLayout ? zoneAt(t, fp.zones) : undefined;
                return (
                  <li key={k} className="flex justify-between gap-3">
                    <span className="text-ink-2">
                      {k + 1}. {z ? z.name : 'Aisle / no zone'} <span className="text-faint">({t.x.toFixed(1)}, {t.y.toFixed(1)} m)</span>
                    </span>
                    <span className="tnum text-ink">{fmt(t.value)}</span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-mute">Nothing recorded for this layer.</p>
          )}
        </div>
      </div>
    </Card>
  );
}
