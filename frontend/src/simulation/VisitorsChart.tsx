import { useRef, useState } from 'react';
import type { SimulationResult } from '../domain/types';

const W = 320;
const H = 150;
const PAD = { l: 34, r: 14, t: 12, b: 22 };

/** A round step for an axis from 0 to max with about `n` ticks (1, 2 or 5 × a power of ten). */
function niceStep(max: number, n: number) {
  const raw = Math.max(1, max) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw;
}

/**
 * Visitors so far: everyone who has walked in, rising through the run. One line (the mean over replications), a faint
 * band for the lowest-to-highest replication, the final total labelled at the end, and a hover readout.
 */
export function VisitorsChart({ r }: { r: SimulationResult }) {
  const tl = r.timeline;
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  if (!tl || tl.entered.length < 2) return <p className="py-3 text-center text-[12px] text-mute">Run again to see visitors over time.</p>;

  const n = tl.entered.length;
  const top = Math.max(...(tl.enteredHigh ?? tl.entered), 1);
  const step = niceStep(top, 4);
  const yMax = Math.ceil(top / step) * step;
  const x = (i: number) => PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
  const line = tl.entered.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const band = tl.enteredLow && tl.enteredHigh
    ? `${tl.enteredHigh.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')}${tl.enteredLow.map((_, j) => { const i = n - 1 - j; return `L${x(i).toFixed(1)},${y(tl.enteredLow![i]).toFixed(1)}`; }).join('')}Z`
    : null;

  // Time labels: clock times when the run follows opening hours, else hours since the start.
  const hourly = r.meta.params.demand?.hourly;
  const totalSec = (n - 1) * tl.stepSec;
  const at = (sec: number) => {
    const h = Math.floor(sec / 3600);
    if (hourly?.[h]) {
      const row = hourly[h];
      const m = Math.round((sec % 3600) / 60);
      const multiDay = hourly[hourly.length - 1].day > 0;
      return `${multiDay ? `${row.dayName.slice(0, 3)} ` : ''}${String(row.hour).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    const mins = Math.round(sec / 60);
    return mins < 60 ? `${mins} min` : `${(sec / 3600).toFixed(sec % 3600 ? 1 : 0)} h`;
  };
  const xTicks = [0, 0.5, 1].map((f) => Math.round(f * (n - 1)));
  const yTicks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, k) => k * step);
  const last = tl.entered[n - 1];
  const fmt = (v: number) => Math.round(v).toLocaleString();

  const onMove = (e: React.PointerEvent) => {
    const rect = svg.current!.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1)))));
  };
  const hv = hover ?? null;

  return (
    <figure className="m-0">
      <figcaption className="mb-1 flex items-baseline justify-between text-[12px]">
        <span className="font-semibold text-ink">Visitors so far</span>
        <span className="text-[11px] text-mute">{tl.seeds && tl.seeds > 1 ? `Mean of ${tl.seeds} days; band: lowest to highest` : 'One sample day'}</span>
      </figcaption>
      <div className="relative">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none" role="img" aria-label={`Visitors so far: ${fmt(last)} by ${at(totalSec)}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={v === 0 ? 1 : 0.6} />
              <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fontSize={9} fill="var(--color-mute)" className="tnum">{fmt(v)}</text>
            </g>
          ))}
          {xTicks.map((i, k) => (
            <text key={k} x={x(i)} y={H - 6} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'} fontSize={9} fill="var(--color-mute)" className="tnum">{at(i * tl.stepSec)}</text>
          ))}
          {band && <path d={band} fill="var(--color-accent)" opacity={0.16} />}
          <path d={line} fill="none" stroke="var(--color-accent-ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(n - 1)} cy={y(last)} r={3} fill="var(--color-accent-ink)" />
          {hv !== null && (
            <g>
              <line x1={x(hv)} x2={x(hv)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-faint)" strokeWidth={0.8} />
              <circle cx={x(hv)} cy={y(tl.entered[hv])} r={3.5} fill="var(--color-accent-ink)" stroke="#fff" strokeWidth={1.5} />
            </g>
          )}
        </svg>
        {hv !== null ? (
          <div className="soft-panel pointer-events-none absolute top-0 rounded-lg px-2 py-1 text-[11px] leading-tight shadow" style={{ left: `${(x(hv) / W) * 100}%`, transform: `translateX(${hv > n / 2 ? '-105%' : '5%'})` }}>
            <span className="block font-medium text-ink">{at(hv * tl.stepSec)}</span>
            <span className="tnum block text-ink-2">{fmt(tl.entered[hv])} visitors so far</span>
            <span className="tnum block text-mute">{fmt(tl.inStore[hv])} inside</span>
          </div>
        ) : (
          <div className="pointer-events-none absolute right-4 text-[11px] font-semibold text-ink" style={{ top: `${(y(last) / H) * 100 - 14}%` }}>
            <span className="tnum">{fmt(last)}</span>
          </div>
        )}
      </div>
    </figure>
  );
}
