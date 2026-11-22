import { useRef, useState } from 'react';
import type { Demand, DemandHour } from '../domain/demand';

/** Single series, one hue; validated against the app's panel surface (#eae8e6): contrast ≥ 3:1. */
const BAR = '#256abf';
const SURFACE = '#eae8e6';

interface Group {
  title: string;
  hours: DemandHour[];
}

/** For a week: one typical weekday (Mon) and one weekend day (Sat). Otherwise the run's own hours. */
function groupsOf(d: Demand): Group[] {
  const days = [...new Set(d.hours.map((h) => h.day))];
  if (days.length >= 7) {
    const wk = d.hours.filter((h) => h.day === 0);
    const we = d.hours.filter((h) => h.dayKind === 'weekend' && h.day === d.hours.find((x) => x.dayKind === 'weekend')!.day);
    return [{ title: 'Each weekday', hours: wk }, { title: 'Each weekend day', hours: we }];
  }
  return [{ title: '', hours: d.hours }];
}

/**
 * Expected arrivals per hour as columns (≤ 24 px, rounded top, square at the baseline). The title names the series,
 * so there is no legend; the peak is labelled; every column has a hover / focus readout.
 */
export function HourlyArrivals({ demand }: { demand: Demand }) {
  const groups = groupsOf(demand);
  const max = Math.max(1, ...demand.hours.map((h) => h.rate));
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ h: DemandHour; left: number; top: number } | null>(null);
  const H = 96;

  return (
    <div ref={box} className="relative" onPointerLeave={() => setTip(null)}>
      <div className={groups.length > 1 ? 'grid grid-cols-1 gap-4 md:grid-cols-2' : ''}>
        {groups.map((g) => {
          const n = g.hours.length;
          const W = Math.max(240, n * 30);
          const slot = W / n;
          const bw = Math.min(24, slot - 4);
          const peak = g.hours.reduce((a, b) => (b.rate > a.rate ? b : a), g.hours[0]);
          const showEvery = n > 16 ? 3 : n > 10 ? 2 : 1;
          return (
            <div key={g.title || 'run'}>
              {g.title && <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">{g.title}</div>}
              <svg viewBox={`0 0 ${W} ${H + 34}`} className="block w-full" role="img" aria-label={`Expected arrivals per hour${g.title ? `, ${g.title.toLowerCase()}` : ''}: peak ${Math.round(peak.rate)} at ${peak.hour}:00.`}>
                <line x1={0} x2={W} y1={H + 14} y2={H + 14} stroke="#cecbc7" strokeWidth={1} />
                {g.hours.map((h, i) => {
                  const bh = Math.max(1, (h.rate / max) * H);
                  const x = i * slot + (slot - bw) / 2;
                  const y = H + 14 - bh;
                  const r = Math.min(4, bw / 2, bh);
                  return (
                    <g
                      key={`${h.day}-${h.hour}`}
                      tabIndex={0}
                      style={{ outline: 'none' }}
                      onPointerMove={(e) => {
                        const b = box.current?.getBoundingClientRect();
                        if (b) setTip({ h, left: e.clientX - b.left, top: e.clientY - b.top });
                      }}
                      onFocus={() => {
                        const b = box.current?.getBoundingClientRect();
                        if (b) setTip({ h, left: ((i + 0.5) / n) * b.width, top: 20 });
                      }}
                      onBlur={() => setTip(null)}
                    >
                      {/* hit target: the whole slot, taller than the bar */}
                      <rect x={i * slot} y={0} width={slot} height={H + 14} fill="transparent" />
                      <path d={`M${x},${H + 14} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${H + 14} Z`} fill={BAR} stroke={tip?.h === h ? '#1d2129' : SURFACE} strokeWidth={tip?.h === h ? 1.5 : 0} />
                      {h === peak && (
                        <text x={x + bw / 2} y={y - 4} textAnchor="middle" fontSize={11} fill="#444442" className="tnum">{Math.round(h.rate)}</text>
                      )}
                      {i % showEvery === 0 && (
                        <text x={i * slot + slot / 2} y={H + 28} textAnchor="middle" fontSize={10.5} fill="#898783" className="tnum">{String(h.hour).padStart(2, '0')}</text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          );
        })}
      </div>
      {tip && (
        <div className="soft-panel pointer-events-none absolute z-10 rounded-lg px-2.5 py-1.5 text-[12px] leading-snug" style={{ left: Math.min(tip.left + 12, (box.current?.clientWidth ?? 0) - 170), top: Math.max(0, tip.top - 44) }}>
          <div className="tnum text-[14px] font-semibold text-ink">{tip.h.rate.toFixed(0)} <span className="text-[11px] font-normal text-mute">shoppers expected</span></div>
          <div className="text-mute">{tip.h.dayName ? `${tip.h.dayName} ` : ''}{String(tip.h.hour).padStart(2, '0')}:00–{String((tip.h.hour + 1) % 24).padStart(2, '0')}:00</div>
        </div>
      )}
    </div>
  );
}
