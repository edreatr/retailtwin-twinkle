import { Notice, Swatch } from '../components/ui';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { Category, SimulationResult } from '../domain/types';
import { categoryStats, fmtStat, kpis } from '../analysis/analysis';
import { PARTIES_PER_COUNTER_HOUR } from '../sim/engine';
import { ArrivalsChart, resultClock, seriesOf } from './VisitorsChart';

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'warn' }) {
  return (
    <>
      <dt className="text-mute">{label}</dt>
      <dd className={tone === 'warn' ? 'tnum text-right font-medium text-warn' : 'tnum text-right font-medium'}>{value}</dd>
    </>
  );
}

/** Waits people put up with: satisfaction stayed high up to about four minutes in line (RetailWire 2008 survey). */
const LONG_WAIT_SEC = 4 * 60;
const wait = (sec: number) => (sec < 60 ? `${Math.round(sec)} s` : `${Math.floor(sec / 60)} min ${String(Math.round(sec % 60)).padStart(2, '0')} s`);

/** The checkout: who went, how long they waited, the longest line; a warning when the counters cannot keep up. */
function CheckoutRows({ c, entered }: { c: NonNullable<SimulationResult['checkout']>; entered: number }) {
  const slow = c.avgWaitSec > LONG_WAIT_SEC;
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-y-1.5 text-[12px]">
        <Row label="Went to the checkout" value={`${Math.round(c.people)} people${entered ? ` (${Math.round((c.people / entered) * 100)}%)` : ''}`} />
        <Row label="Average wait in the queue" value={wait(c.avgWaitSec)} tone={slow ? 'warn' : undefined} />
        <Row label="Longest queue" value={`${Math.round(c.peakQueue)} ${Math.round(c.peakQueue) === 1 ? 'party' : 'parties'}`} tone={slow ? 'warn' : undefined} />
      </dl>
      {slow && (
        <Notice tone="warn" title="The checkout can’t keep up">
          People wait over {Math.round(LONG_WAIT_SEC / 60)} minutes on average. One counter serves about {PARTIES_PER_COUNTER_HOUR} parties an hour; add a counter, or check the crowd and the share who buy.
        </Notice>
      )}
    </div>
  );
}

/** Compact summary of one saved result (mean and range over replications), with provenance and staleness. */
export function ResultSummary({ result: r, categories, stale, chart }: { result: SimulationResult; categories: Category[]; stale: string[]; chart?: React.ReactNode }) {
  const c = r.counts;
  const k = kpis(r);
  const cat = new Map(categories.map((x) => [x.id, x]));
  const nameOf = (id: string) => cat.get(id)?.name ?? r.meta.params.categoryWeights.find((w) => w.id === id)?.name ?? id;
  return (
    <div className="space-y-4">
      {stale.length > 0 && (
        <Notice tone="warn" title="Out of date">
          {stale.join(' ')} Run again to update.
        </Notice>
      )}
      {/* Three columns on wide screens (arrivals and checkout | missions | categories), stacked on narrow ones. */}
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-3">
      <div className="min-w-0 space-y-4">
      {chart ?? <SavedArrivals r={r} />}
      {r.checkout && <CheckoutRows c={r.checkout} entered={c.entered} />}
      {(k.balked.max > 0 || c.routeFailures > 0 || c.timeouts > 0 || c.stuck > 0) && (
        <dl className="grid grid-cols-2 gap-y-1.5 text-[12px]">
          {k.balked.max > 0 && <Row label="Balked at the entrance" value={fmtStat(k.balked, 0)} tone="warn" />}
          {c.routeFailures > 0 && <Row label="Route failures" value={c.routeFailures} tone="warn" />}
          {c.timeouts > 0 && <Row label="Timeouts" value={c.timeouts} tone="warn" />}
          {c.stuck > 0 && <Row label="Stuck (engine safety limit)" value={c.stuck} tone="warn" />}
        </dl>
      )}
      </div>

      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
            <th className="py-1 font-semibold">Mission</th>
            <th className="text-right font-semibold">Entered</th>
            <th className="text-right font-semibold" title="Stops per shopper (planned + unplanned), first replication">Stops</th>
            <th className="text-right font-semibold">Time</th>
          </tr>
        </thead>
        <tbody>
          {MISSION_ORDER.map((m) => (
            <tr key={m} className="border-t border-line">
              <td className="py-1.5"><Swatch color={MISSIONS[m].color} /> <span className="ml-1">{MISSIONS[m].label}</span></td>
              <td className="tnum text-right">{r.missions[m].entered}</td>
              <td className="tnum text-right">{r.missions[m].avgStops.toFixed(2)}</td>
              <td className="tnum text-right">{(r.missions[m].avgTimeInStoreSec / 60).toFixed(1)} min</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
            <th className="py-1 font-semibold">Category</th>
            <th className="text-right font-semibold" title="Share of all stops, mean (range)">Share of stops</th>
            <th className="text-right font-semibold" title="Congestion skips, mean">Skips</th>
          </tr>
        </thead>
        <tbody>
          {categoryStats(r).map((s) => (
            <tr key={s.categoryId} className="border-t border-line">
              <td className="py-1.5"><Swatch color={cat.get(s.categoryId)?.color ?? '#8a93a1'} /> <span className="ml-1">{nameOf(s.categoryId)}</span></td>
              <td className="tnum text-right">{fmtStat(s.trafficSharePct)}%</td>
              <td className="tnum text-right">{s.congestionSkips.mean.toFixed(0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <p className="text-[11px] leading-relaxed text-faint">
        Seeds {r.ensemble ? `${r.ensemble.seeds[0]}–${r.ensemble.seeds[r.ensemble.seeds.length - 1]}` : r.meta.seed} · layout v{r.meta.layoutVersion} · engine {r.meta.engineVersion}
        {r.createdAt && <> · {new Date(r.createdAt).toLocaleString()}</>}
      </p>
    </div>
  );
}

/** The saved run's arrivals over time, or a prompt to run again for results from before it was recorded. */
function SavedArrivals({ r }: { r: SimulationResult }) {
  const s = seriesOf(r);
  if (!s) return <p className="py-3 text-center text-[12px] text-mute">Run again to see arrivals per hour.</p>;
  const n = r.timeline?.seeds ?? 1;
  return <ArrivalsChart s={s} clock={resultClock(r)} caption={n > 1 ? `Mean of ${n} repeats` : 'One sample run'} />;
}
