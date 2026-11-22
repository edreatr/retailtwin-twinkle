import { AlertTriangle, BarChart3, Download, FileSpreadsheet, Info, Map as MapIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { goto } from '../components/AppShell';
import { Badge, Button, Card, EmptyState, Notice, PageBody, PageHeader, Select, Stat, Swatch } from '../components/ui';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import { staleReasons } from '../domain/results';
import type { SimulationResult } from '../domain/types';
import { categoryName, kpiDelta, kpis, matchedDemand, observations, resultCsv, shareDeltas, weightShares, type HeatLayer, type Kpis } from '../analysis/analysis';
import { DemandVsVisits } from '../analysis/DemandVsVisits';
import { HeatmapCard } from '../analysis/HeatmapCard';
import { selectActiveScenario, useProject } from '../store/projectStore';

const download = (name: string, type: string, body: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
};
const safe = (s: string) => s.replace(/[^\w-]+/g, '_');

function label(r: SimulationResult) {
  const when = r.createdAt ? new Date(r.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'unsaved';
  return `${r.meta.scenarioName} · seed ${r.meta.seed} · layout v${r.meta.layoutVersion} · ${when}`;
}

const signed = (v: number, digits: number, unit = '') => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}${unit}`;

export function ResultsPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const cats = project.context.categories;
  const results = project.results;
  const newestFirst = useMemo(() => [...results].reverse(), [results]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string>('');
  const [layer, setLayer] = useState<HeatLayer>('footfall');

  const r = newestFirst.find((x) => x.id === pickedId) ?? newestFirst[0];
  const base = compareId ? newestFirst.find((x) => x.id === compareId && x.id !== r?.id) : undefined;

  const exportAssumptions = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      note: 'Scenario assumptions and category weights. Illustrative unless sourced from your own data.',
      project: project.name,
      layoutVersion: project.floorPlan.layoutVersion,
      location: project.context.mrtStation,
      retailType: project.context.retailType,
      categoryWeights: cats.map(({ name, weight }) => ({ name, weightPct: weight })),
      weightSource: project.context.weightSource,
      scenario: sc,
    };
    download(`${safe(sc.name)}_assumptions.json`, 'application/json', JSON.stringify(payload, null, 2));
  };

  const header = (
    <PageHeader
      title="Results & insights"
      description="What the simulated shoppers did: where they went, what they visited, and where it got crowded."
      actions={
        <div className="flex flex-wrap gap-2">
          {r && <Button onClick={() => download(`${safe(r.meta.scenarioName)}_seed${r.meta.seed}_metrics.csv`, 'text/csv', resultCsv(r, cats))}><FileSpreadsheet size={14} /> Export metrics (CSV)</Button>}
          <Button onClick={exportAssumptions}><Download size={14} /> Export scenario assumptions</Button>
        </div>
      }
    />
  );

  if (!r) {
    return (
      <PageBody wide>
        {header}
        <EmptyState icon={<BarChart3 size={28} />} title="No simulation results yet" action={<Button variant="primary" onClick={() => goto('simulation')}>Go to simulation</Button>}>
          Run a simulation, or let playback reach the end, to see results here.
        </EmptyState>
      </PageBody>
    );
  }

  return <ResultView key={r.id} header={header} r={r} base={base} results={newestFirst} pickedId={r.id} onPick={setPickedId} compareId={base?.id ?? ''} onCompare={setCompareId} layer={layer} onLayer={setLayer} />;
}

function ResultView({ header, r, base, results, pickedId, onPick, compareId, onCompare, layer, onLayer }: {
  header: React.ReactNode;
  r: SimulationResult;
  base?: SimulationResult;
  results: SimulationResult[];
  pickedId: string;
  onPick: (id: string) => void;
  compareId: string;
  onCompare: (id: string) => void;
  layer: HeatLayer;
  onLayer: (l: HeatLayer) => void;
}) {
  const project = useProject((s) => s.project);
  const cats = project.context.categories;
  const fp = project.floorPlan;
  const k = kpis(r);
  const d = base ? kpiDelta(k, kpis(base)) : null;
  const stale = staleReasons(r, project);
  const obs = useMemo(() => observations(r, cats, fp), [r, cats, fp]);
  const ws = weightShares(r);
  const dShare = base ? shareDeltas(r, base) : null;
  const matched = base ? matchedDemand(r, base) : false;
  const color = (id: string) => cats.find((c) => c.id === id)?.color ?? '#8a93a1';

  const tile = (labelText: string, key: keyof Kpis, value: string, unit?: string, digits = 1) => (
    <Stat label={labelText} value={value} unit={unit} hint={d ? `${signed(d[key], digits)} vs compared run` : undefined} />
  );

  return (
    <PageBody wide>
      {header}

      {/* One row of controls above everything it scopes. */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="min-w-[280px] flex-1 text-[11px] font-semibold uppercase tracking-wider text-faint">
          Result
          <Select className="mt-1 normal-case tracking-normal" value={pickedId} onChange={(e) => onPick(e.target.value)}>
            {results.map((x) => (
              <option key={x.id} value={x.id}>{label(x)}{staleReasons(x, project).length ? ' (out of date)' : ''}</option>
            ))}
          </Select>
        </label>
        <label className="min-w-[280px] flex-1 text-[11px] font-semibold uppercase tracking-wider text-faint">
          Compare with
          <Select className="mt-1 normal-case tracking-normal" value={compareId} onChange={(e) => onCompare(e.target.value)} disabled={results.length < 2}>
            <option value="">No comparison</option>
            {results.filter((x) => x.id !== r.id).map((x) => (
              <option key={x.id} value={x.id}>{label(x)}</option>
            ))}
          </Select>
        </label>
      </div>

      {stale.length > 0 && (
        <div className="mb-4">
          <Notice tone="warn" title="This result is out of date">{stale.join(' ')} Re-run the simulation to update it.</Notice>
        </div>
      )}
      {base && (
        <div className="mb-4">
          <Notice tone={matched ? 'neutral' : 'warn'} title={matched ? 'Matched demand' : 'Different demand'}>
            {matched
              ? 'Both runs had the same shoppers come through the door (same seed, arrivals, duration and mission mix), so differences come from the layout or settings, not from who showed up.'
              : 'The runs differ in seed, arrivals, duration or mission mix, so part of every difference is just who showed up. For a fair layout comparison, use the same scenario and seed.'}
          </Notice>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tile('Visitors', 'visitors', k.visitors.toLocaleString(), undefined, 0)}
        {tile('Time in store', 'avgTimeInStoreMin', k.avgTimeInStoreMin.toFixed(1), 'min avg')}
        {tile('Categories visited', 'avgCategories', k.avgCategories.toFixed(2), 'avg', 2)}
        {tile('Path walked', 'avgPathM', k.avgPathM.toFixed(0), 'm avg', 0)}
        {tile('Peak in store', 'peakConcurrent', String(k.peakConcurrent), 'shoppers', 0)}
        {tile('Unplanned stops', 'unplannedPerVisitor', k.unplannedPerVisitor.toFixed(2), 'per visitor', 2)}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <HeatmapCard result={r} fp={fp} cats={cats} layer={layer} onLayer={onLayer} />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <Card title="Observations" subtitle="What stands out in this run. Facts from the model output, not recommendations.">
            {obs.length ? (
              <ul className="space-y-3">
                {obs.map((o) => (
                  <li key={o.id} className="flex items-start gap-2 text-[12px]">
                    <span className="mt-0.5 shrink-0">{o.tone === 'warn' ? <AlertTriangle size={14} className="text-warn" aria-label="Warning" /> : <Info size={14} className="text-mute" aria-label="Note" />}</span>
                    <span className="min-w-0">
                      <span className="block font-medium text-ink-2">{o.title}</span>
                      <span className="block text-[11px] leading-relaxed text-mute">{o.evidence}</span>
                      {o.layer && (
                        <button className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-accent hover:underline" onClick={() => onLayer(o.layer!)}>
                          <MapIcon size={11} /> Show {o.layer} map
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-[12px] text-mute">Nothing unusual: visits follow demand closely and nobody got stuck or turned away.</p>
            )}
          </Card>
        </div>

        <div className="min-w-0 lg:col-span-7">
          <Card title="Demand vs visits" subtitle="Each category's demand weight next to the share of visits it actually got">
            <DemandVsVisits result={r} cats={cats} />
          </Card>
        </div>
        <div className="min-w-0 lg:col-span-5">
          <Card title="By mission">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                  <th className="py-1 font-semibold">Mission</th>
                  <th className="text-right font-semibold">Visitors</th>
                  <th className="text-right font-semibold">Time</th>
                  <th className="text-right font-semibold" title="Categories visited per shopper">Categories</th>
                  <th className="text-right font-semibold" title="Unplanned stops per shopper">Unplanned</th>
                </tr>
              </thead>
              <tbody className="tnum">
                {MISSION_ORDER.map((m) => {
                  const mr = r.missions[m];
                  return (
                    <tr key={m} className="border-t border-line">
                      <td className="py-1.5 font-sans"><Swatch color={MISSIONS[m].color} /> <span className="ml-1">{MISSIONS[m].label}</span></td>
                      <td className="text-right">{mr.entered}</td>
                      <td className="text-right">{(mr.avgTimeInStoreSec / 60).toFixed(1)} min</td>
                      <td className="text-right">{mr.avgCategoriesVisited.toFixed(2)}</td>
                      <td className="text-right">{(mr.avgImpulseStops ?? 0).toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {(r.counts.balked > 0 || r.counts.timeouts > 0) && (
              <p className="mt-2 text-[11px] text-mute">
                Balked: {MISSION_ORDER.map((m) => `${MISSIONS[m].label} ${r.missions[m].balked}`).join(', ')}. Timeouts: {MISSION_ORDER.map((m) => `${MISSIONS[m].label} ${r.missions[m].timeouts}`).join(', ')}.
              </p>
            )}
          </Card>
        </div>

        <div className="min-w-0 lg:col-span-12">
          <Card title="Categories" subtitle="Planned and unplanned behaviour per category">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-[12px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                    <th className="py-1 font-semibold">Category</th>
                    <th className="text-right font-semibold">Demand</th>
                    <th className="text-right font-semibold" title="Full visits, of which converted from unplanned stops">Visits</th>
                    <th className="text-right font-semibold">Share</th>
                    {dShare && <th className="text-right font-semibold" title="Change in share of visits vs the compared run">Δ share</th>}
                    <th className="text-right font-semibold" title="% of visitors who browsed it">Reach</th>
                    <th className="text-right font-semibold" title="Mean browsing time per visit">Dwell</th>
                    <th className="text-right font-semibold" title="Shoppers who saw it while walking">Seen by</th>
                    <th className="text-right font-semibold">Unplanned</th>
                    <th className="text-right font-semibold" title="Unplanned stops / shoppers who saw it">Stop rate</th>
                    <th className="text-right font-semibold" title="Unplanned stops that became full visits">Converted</th>
                  </tr>
                </thead>
                <tbody className="tnum">
                  {r.categories.map((c) => (
                    <tr key={c.categoryId} className="border-t border-line">
                      <td className="py-1.5 font-sans">
                        <Swatch color={color(c.categoryId)} /> <span className="ml-1">{categoryName(r, c.categoryId, cats)}</span>
                        {c.routeFailures > 0 && <Badge tone="warn" className="ml-1.5">unreachable ×{c.routeFailures}</Badge>}
                      </td>
                      <td className="text-right">{(ws.get(c.categoryId) ?? 0).toFixed(1)}%</td>
                      <td className="text-right">{c.visits}{(c.conversions ?? 0) > 0 && <span className="text-faint"> ({c.conversions})</span>}</td>
                      <td className="text-right">{c.trafficSharePct.toFixed(1)}%</td>
                      {dShare && <td className="text-right">{dShare.has(c.categoryId) ? signed(dShare.get(c.categoryId)!, 1, ' pts') : '—'}</td>}
                      <td className="text-right">{c.reachPct.toFixed(0)}%</td>
                      <td className="text-right">{Math.round(c.avgDwellSec)} s</td>
                      <td className="text-right">{r.counts.entered ? `${Math.round(((c.exposedShoppers ?? 0) / r.counts.entered) * 100)}%` : '—'}</td>
                      <td className="text-right">{c.impulseStops ?? 0}</td>
                      <td className="text-right">{(c.stopRatePct ?? 0).toFixed(1)}%</td>
                      <td className="text-right">{(c.conversionRatePct ?? 0).toFixed(0)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Notice tone="neutral" title="Simulated, not observed">
          Everything on this page is model output from assumed parameters (see docs/MODEL.md), not observation of real customers. Treat differences between runs as directions to explore, not forecasts.
        </Notice>
        <p className="text-[11px] leading-relaxed text-faint">
          Seed {r.meta.seed} · engine {r.meta.engineVersion} · layout v{r.meta.layoutVersion} · {r.counts.arrived.toLocaleString()} arrivals over {(r.config.durationSec / 3600).toFixed(1)} h{r.meta.params.demand ? ` (${r.meta.params.demand.window}, ${r.meta.params.demand.area} area, base ${r.config.arrivalsPerHour}/h)` : ` at ${r.config.arrivalsPerHour}/h`} · {r.counts.balked} balked · {r.counts.routeFailures} route failures · {r.counts.timeouts} timeouts.
          Recommendations (proposed changes with trade-offs and confidence) are not built yet.
        </p>
      </div>
    </PageBody>
  );
}
