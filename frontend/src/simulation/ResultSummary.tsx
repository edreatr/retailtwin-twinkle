import { Badge, Notice, Swatch } from '../components/ui';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { Category, SimulationResult } from '../domain/types';

const min = (sec: number) => (sec / 60).toFixed(1);

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'warn' }) {
  return (
    <>
      <dt className="text-mute">{label}</dt>
      <dd className={tone === 'warn' ? 'tnum text-right font-medium text-warn' : 'tnum text-right font-medium'}>{value}</dd>
    </>
  );
}

/** Compact summary of one saved simulation result, with its provenance and any reasons it is out of date. */
export function ResultSummary({ result: r, categories, stale }: { result: SimulationResult; categories: Category[]; stale: string[] }) {
  const c = r.counts;
  const cat = new Map(categories.map((k) => [k.id, k]));
  const nameOf = (id: string) => cat.get(id)?.name ?? r.meta.params.categoryWeights.find((w) => w.id === id)?.name ?? id;
  return (
    <div className="space-y-4">
      {stale.length > 0 && (
        <Notice tone="warn" title="Out of date">
          {stale.join(' ')} Run again to update.
        </Notice>
      )}
      <dl className="grid grid-cols-2 gap-y-1.5 text-[12px]">
        <Row label="Arrived" value={c.arrived.toLocaleString()} />
        <Row label="Entered" value={c.entered.toLocaleString()} />
        <Row label="Balked at the entrance" value={c.balked.toLocaleString()} tone={c.balked ? 'warn' : undefined} />
        <Row label="Peak concurrent" value={r.peakConcurrent} />
        <Row label="Route failures" value={c.routeFailures} tone={c.routeFailures ? 'warn' : undefined} />
        <Row label="Shelf full, chose elsewhere" value={(c.crowdedSkips ?? 0).toLocaleString()} />
        <Row label="Unplanned stops" value={(c.impulseStops ?? 0).toLocaleString()} />
        <Row label="…became full visits" value={(c.conversions ?? 0).toLocaleString()} />
        <Row label="Timeouts" value={c.timeouts} tone={c.timeouts ? 'warn' : undefined} />
        {c.stuck > 0 && <Row label="Stuck (engine safety limit)" value={c.stuck} tone="warn" />}
        <Row label="Avg categories visited" value={r.avgCategoriesVisited.toFixed(2)} />
        <Row label="Avg path" value={`${r.avgPathMetres.toFixed(0)} m`} />
      </dl>

      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
            <th className="py-1 font-semibold">Mission</th>
            <th className="text-right font-semibold">Entered</th>
            <th className="text-right font-semibold">Time in store</th>
          </tr>
        </thead>
        <tbody>
          {MISSION_ORDER.map((m) => (
            <tr key={m} className="border-t border-line">
              <td className="py-1.5"><Swatch color={MISSIONS[m].color} /> <span className="ml-1">{MISSIONS[m].label}</span></td>
              <td className="tnum text-right">{r.missions[m].entered}</td>
              <td className="tnum text-right">{min(r.missions[m].avgTimeInStoreSec)} min</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
            <th className="py-1 font-semibold">Category</th>
            <th className="text-right font-semibold" title="Share of all visits">Share</th>
            <th className="text-right font-semibold" title="% of shoppers who visited it">Reach</th>
            <th className="text-right font-semibold" title="Mean browsing time per visit">Dwell</th>
            <th className="text-right font-semibold" title="Unplanned stops, and stops per shopper who saw the category while walking">Unplanned</th>
          </tr>
        </thead>
        <tbody>
          {r.categories.map((k) => (
            <tr key={k.categoryId} className="border-t border-line">
              <td className="py-1.5">
                <Swatch color={cat.get(k.categoryId)?.color ?? '#8a93a1'} /> <span className="ml-1">{nameOf(k.categoryId)}</span>
                {k.routeFailures > 0 && <Badge tone="warn" className="ml-1.5">unreachable ×{k.routeFailures}</Badge>}
              </td>
              <td className="tnum text-right">{k.trafficSharePct.toFixed(1)}%</td>
              <td className="tnum text-right">{k.reachPct.toFixed(0)}%</td>
              <td className="tnum text-right">{Math.round(k.avgDwellSec)} s</td>
              <td className="tnum text-right">{k.impulseStops ?? 0} <span className="text-faint">({(k.stopRatePct ?? 0).toFixed(1)}%)</span></td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="text-[11px] leading-relaxed text-faint">
        Seed {r.meta.seed} · layout v{r.meta.layoutVersion} · engine {r.meta.engineVersion}
        {r.createdAt && <> · {new Date(r.createdAt).toLocaleString()}</>}
      </p>
    </div>
  );
}
