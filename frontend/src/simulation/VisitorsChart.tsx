import { useState } from 'react';
import type { SimulationResult } from '../domain/types';

const W = 320;
const H = 150;
const PAD = { l: 30, r: 8, t: 12, b: 22 };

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
  /** Arrived so far (cumulative) at 0, stepSec, 2·stepSec, ... as far as the run has got. */
  arrived: readonly number[];
  /** Where the run is now, when it is still going (live playback). */
  head?: { sec: number; arrived: number };
  /** Length of the arrival window, seconds. */
  totalSec: number;
  /** Arrivals per hour the Scenario set (the demand), one per hour, for the faint markers. */
  expected?: readonly number[];
  /** Replications behind the bars (1 = one sample day). */
  seeds?: number;
}

/** Cumulative arrivals at time `sec`, read off the samples (linear in between) and the live head. */
function cumAt(s: ArrivalsSeries, sec: number): number {
  const pts = s.arrived.map((v, i) => ({ t: i * s.stepSec, v }));
  if (s.head && (!pts.length || s.head.sec > pts[pts.length - 1].t)) pts.push({ t: s.head.sec, v: s.head.arrived });
  if (!pts.length) return 0;
  if (sec <= pts[0].t) return pts[0].v;
  for (let i = 1; i < pts.length; i++) {
    if (sec <= pts[i].t) {
      const a = pts[i - 1], b = pts[i];
      return a.v + ((b.v - a.v) * (sec - a.t)) / Math.max(1e-9, b.t - a.t);
    }
  }
  return pts[pts.length - 1].v;
}

/**
 * Arrivals per hour: one bar per hour of the run, filling in live during playback (the current hour's bar grows).
 * A faint tick on each bar marks what the Scenario set for that hour, so the simulation can be seen following it,
 * with the natural ups and downs of random arrivals. A saved full run shows the mean over its simulated days.
 */
export function ArrivalsChart({ s, caption, clock }: { s: ArrivalsSeries; caption: string; clock?: (sec: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const hours = Math.max(1, Math.ceil(s.totalSec / 3600 - 1e-9));
  const now = s.head ? Math.min(s.head.sec, s.totalSec) : s.totalSec;
  const bars = Array.from({ length: hours }, (_, h) => {
    const t0 = h * 3600;
    const t1 = Math.min((h + 1) * 3600, s.totalSec);
    if (now <= t0) return null;
    return { h, v: Math.max(0, cumAt(s, Math.min(t1, now)) - cumAt(s, t0)), filling: now < t1, span: (t1 - t0) / 3600 };
  });
  const exp = s.expected ?? [];
  const top = Math.max(10, ...bars.map((b) => b?.v ?? 0), ...exp.slice(0, hours));
  const step = niceStep(top, 4);
  const yMax = Math.ceil(top / step) * step;
  const plotW = W - PAD.l - PAD.r;
  const bw = plotW / hours;
  const gap = Math.min(2, bw * 0.2);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
  const at = (sec: number) => {
    const c = clock?.(sec);
    if (c) return c;
    return `${Math.round(sec / 3600)} h`;
  };
  const yTicks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, k) => k * step);
  const labelEvery = Math.max(1, Math.ceil(hours / 6));
  const fmt = (v: number) => Math.round(v).toLocaleString();
  const hb = hover !== null ? bars[hover] : null;

  return (
    <figure className="m-0">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold text-ink">Arrivals per hour</span>
        <span className="text-right text-[11px] text-mute">{caption}</span>
      </figcaption>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Arrivals per hour, ${hours} hours`} onPointerLeave={() => setHover(null)}>
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={v === 0 ? 1 : 0.6} />
              <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fontSize={9} fill="var(--color-mute)" className="tnum">{fmt(v)}</text>
            </g>
          ))}
          {bars.map((b, h) => {
            const x0 = PAD.l + h * bw + gap / 2;
            const w = Math.max(1, bw - gap);
            return (
              <g key={h} onPointerEnter={() => setHover(h)}>
                {/* hit target: the whole column */}
                <rect x={PAD.l + h * bw} y={PAD.t} width={bw} height={H - PAD.t - PAD.b} fill="transparent" />
                {b && b.v > 0 && (
                  <path
                    d={`M${x0},${y(0)}V${y(b.v) + Math.min(3, w / 2)}q0,-${Math.min(3, w / 2)} ${Math.min(3, w / 2)},-${Math.min(3, w / 2)}H${x0 + w - Math.min(3, w / 2)}q${Math.min(3, w / 2)},0 ${Math.min(3, w / 2)},${Math.min(3, w / 2)}V${y(0)}Z`}
                    fill="var(--color-accent-ink)"
                    opacity={hover === h ? 1 : b.filling ? 0.55 : 0.85}
                  />
                )}
                {exp[h] !== undefined && <line x1={x0} x2={x0 + w} y1={y(exp[h])} y2={y(exp[h])} stroke="var(--color-ink-2)" strokeWidth={1} strokeDasharray="2 1.5" opacity={0.55} />}
                {h % labelEvery === 0 && <text x={PAD.l + h * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize={9} fill="var(--color-mute)" className="tnum">{at(h * 3600)}</text>}
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <div className="soft-panel pointer-events-none absolute top-0 rounded-lg px-2 py-1 text-[11px] leading-tight shadow" style={{ left: `${((PAD.l + (hover + 0.5) * bw) / W) * 100}%`, transform: `translateX(${hover > hours / 2 ? '-105%' : '5%'})` }}>
            <span className="block font-medium text-ink">{at(hover * 3600)}{hb?.filling ? ' (so far)' : ''}</span>
            <span className="tnum block text-ink-2">{hb ? `${fmt(hb.v)} arrived` : 'Not reached yet'}</span>
            {exp[hover] !== undefined && <span className="tnum block text-mute">{fmt(exp[hover])} set in Scenario</span>}
          </div>
        )}
      </div>
      {exp.length > 0 && (
        <p className="mt-1 flex items-center gap-1.5 text-[10.5px] text-mute">
          <svg width="14" height="4" aria-hidden><line x1="0" x2="14" y1="2" y2="2" stroke="var(--color-ink-2)" strokeDasharray="2 1.5" opacity={0.7} /></svg>
          set in Scenario. Bars differ a little: people arrive at random moments.
        </p>
      )}
    </figure>
  );
}

/** A saved result's arrivals (mean over replications) with the demand it was run with. */
export function seriesOf(r: SimulationResult): ArrivalsSeries | null {
  const tl = r.timeline;
  if (!tl?.arrived || tl.arrived.length < 2) return null;
  const expected = r.meta.params.demand?.hourly.map((h) => h.rate);
  const totalSec = r.config.durationSec || (tl.arrived.length - 1) * tl.stepSec;
  return { stepSec: tl.stepSec, arrived: tl.arrived, totalSec, expected: expected ?? flatExpected(r, totalSec), seeds: tl.seeds };
}

/** Flat arrivals (no location adjustment): the same rate every hour. */
const flatExpected = (r: SimulationResult, totalSec: number) => Array.from({ length: Math.max(1, Math.ceil(totalSec / 3600 - 1e-9)) }, () => r.config.arrivalsPerHour);

/** Clock labels for a saved result that followed opening hours. */
export function resultClock(r: SimulationResult): ((sec: number) => string) | undefined {
  const hourly = r.meta.params.demand?.hourly;
  if (!hourly?.length) return undefined;
  const multiDay = hourly[hourly.length - 1].day > 0;
  return (sec: number) => {
    const h = Math.min(hourly.length - 1, Math.floor(sec / 3600));
    const row = hourly[h];
    return `${multiDay ? `${row.dayName.slice(0, 3)} ` : ''}${String(row.hour).padStart(2, '0')}:00`;
  };
}
