import { Notice, Swatch } from '../components/ui';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { Category, SimulationResult } from '../domain/types';
import { categoryStats, fmtStat, kpis, replications } from '../analysis/analysis';

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'warn' }) {
  return (
    <>
      <dt className="text-mute">{label}</dt>
      <dd className={tone === 'warn' ? 'tnum text-right font-medium text-warn' : 'tnum text-right font-medium'}>{value}</dd>
    </>
  );
}

/** Compact summary of one saved result (mean and range over replications), with provenance and staleness. */
export function ResultSummary({ result: r, categories, stale }: { result: SimulationResult; categories: Category[]; stale: string[] }) {
  const c = r.counts;
  const k = kpis(r);
  const n = replications(r);
  const cat = new Map(categories.map((x) => [x.id, x]));
  const nameOf = (id: string) => cat.get(id)?.name ?? r.meta.params.categoryWeights.find((w) => w.id === id)?.name ?? id;
  return (
    <div className="space-y-4">
      {stale.length > 0 && (
        <Notice tone="warn" title="Out of date">
          {stale.join(' ')} Run again to update.
        </Notice>
      )}
      <p className="text-[11px] text-mute">{n > 1 ? `Mean (range) over ${n} replications.` : 'One replication (playback). Run the full simulation for the mean and range over seeds.'}</p>
      <dl className="grid grid-cols-2 gap-y-1.5 text-[12px]">
        <Row label="Visitors" value={fmtStat(k.visitors, 0)} />
        <Row label="Time in store" value={`${fmtStat(k.avgTimeInStoreMin)} min`} />
        <Row label="Stops per visitor" value={fmtStat(k.avgStops, 2)} />
        <Row label="…unplanned" value={fmtStat(k.avgUnplannedStops, 2)} />
        <Row label="Congestion skips" value={fmtStat(k.congestionSkips, 0)} />
        <Row label="Peak in store" value={fmtStat(k.peakConcurrent, 0)} />
        <Row label="Balked at the entrance" value={fmtStat(k.balked, 0)} tone={k.balked.max ? 'warn' : undefined} />
        {c.routeFailures > 0 && <Row label="Route failures" value={c.routeFailures} tone="warn" />}
        {c.timeouts > 0 && <Row label="Timeouts" value={c.timeouts} tone="warn" />}
        {c.stuck > 0 && <Row label="Stuck (engine safety limit)" value={c.stuck} tone="warn" />}
      </dl>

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

      <p className="text-[11px] leading-relaxed text-faint">
        Seeds {r.ensemble ? `${r.ensemble.seeds[0]}–${r.ensemble.seeds[r.ensemble.seeds.length - 1]}` : r.meta.seed} · layout v{r.meta.layoutVersion} · engine {r.meta.engineVersion} · inputs {r.meta.params.inputVariant}
        {r.createdAt && <> · {new Date(r.createdAt).toLocaleString()}</>}
      </p>
    </div>
  );
}
