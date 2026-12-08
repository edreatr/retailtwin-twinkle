import { useRef, useState } from 'react';
import { useProject } from '../store/projectStore';
import { zoneLabel } from '../domain/categories';
import type { Category, SimulationResult } from '../domain/types';
import { categoryName, categoryStats, DEMAND_COLOR, VISITS_COLOR, weightShares } from './analysis';

const ROW = 30;
const TOP = 26;
const LABEL_W = 112;
const W = 560;
const RIGHT = 44;
const SURFACE = '#eae8e6';

/**
 * Dumbbell per category: demand weight (light) vs actual share of stops (dark), same % scale, one hue in two
 * shades. The legend names both; the share value is labelled at its dot; the full figures are in the table below.
 */
export function DemandVsVisits({ result: r, cats }: { result: SimulationResult; cats: Category[] }) {
  const ws = weightShares(r);
  const zones = useProject((st) => st.project.floorPlan.zones);
  // Short labels: the zone name, falling back to the category (the full "zone · category" is in the table below).
  const rows = categoryStats(r).map((c) => ({ id: c.categoryId, name: zoneLabel(c.categoryId, zones) ?? categoryName(r, c.categoryId, cats), weight: ws.get(c.categoryId) ?? 0, share: c.trafficSharePct.mean })).sort((a, b) => b.weight - a.weight);
  const maxV = Math.max(10, ...rows.flatMap((x) => [x.weight, x.share]));
  const top = Math.ceil(maxV / 10) * 10;
  const H = TOP + rows.length * ROW + 22;
  const x = (v: number) => LABEL_W + (v / top) * (W - LABEL_W - RIGHT);
  const ticks = Array.from({ length: top / 10 + 1 }, (_, i) => i * 10);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ k: number; left: number; top: number } | null>(null);

  return (
    <div ref={box} className="relative" onPointerLeave={() => setHover(null)}>
      <div className="mb-2 flex items-center gap-4 text-[12.5px] text-ink-2">
        <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: DEMAND_COLOR }} /> Demand weight</span>
        <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: VISITS_COLOR }} /> Share of stops</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Demand weight versus share of stops for ${rows.length} categories. Figures are in the category table.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={TOP - 8} y2={TOP + rows.length * ROW} stroke="#d8d6d3" strokeWidth={1} />
            <text x={x(t)} y={H - 6} textAnchor="middle" fontSize={11} fill="#898783" className="tnum">{t}%</text>
          </g>
        ))}
        {rows.map((d, k) => {
          const y = TOP + k * ROW + ROW / 2 - 4;
          const hi = hover?.k === k;
          return (
            <g
              key={d.id}
              tabIndex={0}
              onFocus={() => setHover({ k, left: x(Math.max(d.weight, d.share)) / W * (box.current?.clientWidth ?? W), top: y })}
              onBlur={() => setHover(null)}
              onPointerMove={(e) => {
                const b = box.current?.getBoundingClientRect();
                if (b) setHover({ k, left: e.clientX - b.left, top: e.clientY - b.top });
              }}
              style={{ outline: 'none' }}
            >
              {/* hit target: the whole row */}
              <rect x={0} y={y - ROW / 2} width={W} height={ROW} fill={hi ? '#deddda' : 'transparent'} rx={6} />
              <text x={LABEL_W - 10} y={y + 4} textAnchor="end" fontSize={12} fill="#444442">{d.name}</text>
              <line x1={x(d.weight)} x2={x(d.share)} y1={y} y2={y} stroke="#b4b1ac" strokeWidth={2} strokeLinecap="round" />
              <circle cx={x(d.weight)} cy={y} r={5} fill={DEMAND_COLOR} stroke={SURFACE} strokeWidth={2} />
              <circle cx={x(d.share)} cy={y} r={5} fill={VISITS_COLOR} stroke={SURFACE} strokeWidth={2} />
              <text x={x(d.share) + (d.share >= d.weight ? 10 : -10)} y={y + 4} textAnchor={d.share >= d.weight ? 'start' : 'end'} fontSize={11} fill="#5b5a57" className="tnum">
                {d.share.toFixed(1)}%
              </text>
            </g>
          );
        })}
      </svg>
      {hover && (
        <div className="hover-tip pointer-events-none absolute z-10 rounded-lg px-2.5 py-1.5 text-[12.5px] leading-snug" style={{ left: Math.min(hover.left + 12, (box.current?.clientWidth ?? 0) - 190), top: hover.top + 10 }}>
          <div className="mb-0.5 font-medium text-ink-2">{rows[hover.k].name}</div>
          <div className="flex items-center gap-2"><span className="inline-block h-0.5 w-3" style={{ background: VISITS_COLOR }} /><b className="tnum text-ink">{rows[hover.k].share.toFixed(1)}%</b><span className="text-mute">of stops</span></div>
          <div className="flex items-center gap-2"><span className="inline-block h-0.5 w-3" style={{ background: DEMAND_COLOR }} /><b className="tnum text-ink">{rows[hover.k].weight.toFixed(1)}%</b><span className="text-mute">demand weight</span></div>
          <div className="tnum text-mute">{(rows[hover.k].share - rows[hover.k].weight >= 0 ? '+' : '') + (rows[hover.k].share - rows[hover.k].weight).toFixed(1)} pts</div>
        </div>
      )}
    </div>
  );
}
