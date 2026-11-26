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

/** Points every `stepSec` from 0, so a run and its playback share one sampling (at most about 240 points). */
export const timelineStepSec = (durationSec: number) => Math.max(60, Math.ceil(durationSec / 240 / 60) * 60);

export interface ArrivalsSeries {
  stepSec: number;
  /** Arrived so far at 0, stepSec, 2·stepSec, ... (as far as the run has got). */
  arrived: readonly number[];
  /** Inside at the same times. */
  inStore: readonly number[];
  low?: readonly number[];
  high?: readonly number[];
  /** Where the line is now, when it is still growing (live playback). */
  head?: { sec: number; arrived: number; inStore: number };
  /** Length of the time axis: the whole arrival window, so a live line moves across it. */
  totalSec: number;
}

/**
 * Arrived so far: everyone who has come to the store, rising through the run. One line, a faint band for the
 * lowest-to-highest replication when there are several, the current total labelled at the line's tip, and a hover
 * readout. During playback the line grows live across a fixed time axis.
 */
export function ArrivalsChart({ s, caption, clock }: { s: ArrivalsSeries; caption: string; clock?: (sec: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const pts = s.arrived.map((v, i) => ({ sec: i * s.stepSec, v, inside: s.inStore[i] ?? 0 }));
  if (s.head && (!pts.length || s.head.sec > pts[pts.length - 1].sec)) pts.push({ sec: s.head.sec, v: s.head.arrived, inside: s.head.inStore });
  const totalSec = Math.max(s.totalSec, pts[pts.length - 1]?.sec ?? 0, 1);
  const top = Math.max(...(s.high ?? []), ...pts.map((p) => p.v), 10);
  const step = niceStep(top, 4);
  const yMax = Math.ceil(top / step) * step;
  const x = (sec: number) => PAD.l + (sec / totalSec) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.sec).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const band = s.low && s.high && s.low.length > 1
    ? `${s.high.map((v, i) => `${i ? 'L' : 'M'}${x(i * s.stepSec).toFixed(1)},${y(v).toFixed(1)}`).join('')}${[...s.low].map((_, j) => { const i = s.low!.length - 1 - j; return `L${x(i * s.stepSec).toFixed(1)},${y(s.low![i]).toFixed(1)}`; }).join('')}Z`
    : null;

  const at = (sec: number) => {
    const c = clock?.(sec);
    if (c) return c;
    const mins = Math.round(sec / 60);
    return mins < 60 ? `${mins} min` : `${(sec / 3600).toFixed(sec % 3600 ? 1 : 0)} h`;
  };
  const yTicks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, k) => k * step);
  const tip = pts[pts.length - 1];
  const fmt = (v: number) => Math.round(v).toLocaleString();

  const onMove = (e: React.PointerEvent) => {
    if (!pts.length) return;
    const rect = svg.current!.getBoundingClientRect();
    const sec = ((((e.clientX - rect.left) / rect.width) * W - PAD.l) / (W - PAD.l - PAD.r)) * totalSec;
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].sec - sec) < Math.abs(pts[best].sec - sec)) best = i;
    setHover(best);
  };
  const hp = hover !== null ? pts[Math.min(hover, pts.length - 1)] : null;

  return (
    <figure className="m-0">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold text-ink">Arrived so far</span>
        <span className="text-right text-[11px] text-mute">{caption}</span>
      </figcaption>
      <div className="relative">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none" role="img" aria-label={`Arrived so far: ${fmt(tip?.v ?? 0)}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={v === 0 ? 1 : 0.6} />
              <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fontSize={9} fill="var(--color-mute)" className="tnum">{fmt(v)}</text>
            </g>
          ))}
          {[0, 0.5, 1].map((f, k) => (
            <text key={k} x={x(f * totalSec)} y={H - 6} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'} fontSize={9} fill="var(--color-mute)" className="tnum">{at(f * totalSec)}</text>
          ))}
          {band && <path d={band} fill="var(--color-accent)" opacity={0.16} />}
          {pts.length > 1 && <path d={line} fill="none" stroke="var(--color-accent-ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {tip && <circle cx={x(tip.sec)} cy={y(tip.v)} r={3} fill="var(--color-accent-ink)" />}
          {hp && (
            <g>
              <line x1={x(hp.sec)} x2={x(hp.sec)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-faint)" strokeWidth={0.8} />
              <circle cx={x(hp.sec)} cy={y(hp.v)} r={3.5} fill="var(--color-accent-ink)" stroke="#fff" strokeWidth={1.5} />
            </g>
          )}
        </svg>
        {hp ? (
          <div className="soft-panel pointer-events-none absolute top-0 rounded-lg px-2 py-1 text-[11px] leading-tight shadow" style={{ left: `${(x(hp.sec) / W) * 100}%`, transform: `translateX(${hp.sec > totalSec / 2 ? '-105%' : '5%'})` }}>
            <span className="block font-medium text-ink">{at(hp.sec)}</span>
            <span className="tnum block text-ink-2">{fmt(hp.v)} arrived so far</span>
            <span className="tnum block text-mute">{fmt(hp.inside)} inside</span>
          </div>
        ) : tip && (
          <div className="pointer-events-none absolute text-[11px] font-semibold text-ink" style={{ left: `${(x(tip.sec) / W) * 100}%`, top: `${(y(tip.v) / H) * 100}%`, transform: `translate(${tip.sec > totalSec * 0.8 ? '-115%' : '6px'}, -130%)` }}>
            <span className="tnum">{fmt(tip.v)}</span>
          </div>
        )}
      </div>
    </figure>
  );
}

/** A saved result's arrivals over time (mean over replications, with the band). */
export function seriesOf(r: SimulationResult): ArrivalsSeries | null {
  const tl = r.timeline;
  if (!tl?.arrived || tl.arrived.length < 2) return null;
  return { stepSec: tl.stepSec, arrived: tl.arrived, inStore: tl.inStore, low: tl.arrivedLow, high: tl.arrivedHigh, totalSec: (tl.arrived.length - 1) * tl.stepSec };
}

/** Clock labels for a saved result that followed opening hours. */
export function resultClock(r: SimulationResult): ((sec: number) => string) | undefined {
  const hourly = r.meta.params.demand?.hourly;
  if (!hourly?.length) return undefined;
  const multiDay = hourly[hourly.length - 1].day > 0;
  return (sec: number) => {
    const h = Math.min(hourly.length - 1, Math.floor(sec / 3600));
    const row = hourly[h];
    const mins = Math.floor((sec - h * 3600) / 60);
    const hour = row.hour + Math.floor(mins / 60);
    return `${multiDay ? `${row.dayName.slice(0, 3)} ` : ''}${String(hour % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  };
}
