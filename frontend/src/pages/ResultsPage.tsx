import { AlertTriangle, BarChart3, Download, FileSpreadsheet, Lightbulb, Map as MapIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { goto } from '../components/AppShell';
import { StatusBadge } from '../components/ParamTable';
import { Badge, Button, Card, EmptyState, Notice, PageBody, PageHeader, Select, Stat, Swatch } from '../components/ui';
import { MISSIONS, MISSION_ORDER, formatMix } from '../domain/missions';
import { AREA_PROFILES } from '../domain/demand';
import { SITE_PROFILES } from '../domain/site';
import { staleReasons } from '../domain/results';
import type { SimulationResult, Stat as StatT } from '../domain/types';
import {
  categoryName, categoryStats, designNotes, fixtureDifferences, fixtureStats, fmtStat, kpiDifferences, kpis, matchedDemand, replications, resultCsv, shareDifferences, weightShares,
  type Difference, type HeatLayer, type KpiKey,
} from '../analysis/analysis';
import { DemandVsVisits } from '../analysis/DemandVsVisits';
import { HeatmapCard } from '../analysis/HeatmapCard';
import { SensitivityView } from '../simulation/SensitivityView';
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
  const n = replications(r);
  return `${r.meta.scenarioName} · ${n > 1 ? `${n} seeds` : `seed ${r.meta.seed}`} · layout v${r.meta.layoutVersion} · ${r.meta.params.inputVariant} · ${when}`;
}

const signed = (v: number, digits: number, unit = '') => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}${unit}`;

/** A difference to the compared run: shown only when it is at least the seed range; otherwise said to be within it. */
function diffText(d: Difference | undefined, digits: number, unit = '') {
  if (!d) return undefined;
  return d.reportable ? `${signed(d.delta, digits, unit)} vs compared run` : 'Within seed range of the compared run';
}

function DiffCell({ d, digits, unit = '' }: { d?: Difference; digits: number; unit?: string }) {
  if (!d) return <span className="text-faint">—</span>;
  return d.reportable ? <span className="font-medium">{signed(d.delta, digits, unit)}</span> : <span className="text-faint" title="Smaller than the range over replications: not reported">in range</span>;
}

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
      note: 'Scenario assumptions, model parameters (value, status, citation, note) and category inputs. See docs/MODEL.md for sources.',
      project: project.name,
      layoutVersion: project.floorPlan.layoutVersion,
      location: project.context.mrtStation,
      retailType: project.context.retailType,
      categories: cats.map(({ name, weight, range, role, rationale, sources, confidence, dwellBaseline }) => ({ name, weightPct: weight, range, role, rationale, sources, confidence, dwellBaseline })),
      weightSource: project.context.weightSource,
      aiSuggestion: project.context.aiSuggestion ?? null,
      scenario: sc,
    };
    download(`${safe(sc.name)}_assumptions.json`, 'application/json', JSON.stringify(payload, null, 2));
  };

  const header = (
    <PageHeader
      title="Results & insights"
      description="What the simulated shoppers did per fixture, how sure we can be across seeds, and what a designer could change."
      actions={
        <div className="flex flex-wrap gap-2">
          {r && <Button onClick={() => download(`${safe(r.meta.scenarioName)}_seed${r.meta.seed}_metrics.csv`, 'text/csv', resultCsv(r, cats))}><FileSpreadsheet size={14} /> Export metrics (CSV)</Button>}
          <Button onClick={exportAssumptions}><Download size={14} /> Export assumptions</Button>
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
  const n = replications(r);
  const d = base ? kpiDifferences(r, base) : null;
  const stale = staleReasons(r, project);
  const notes = useMemo(() => designNotes(r, cats, fp), [r, cats, fp]);
  const ws = weightShares(r);
  const dShare = base ? shareDifferences(r, base) : null;
  const dFix = base ? fixtureDifferences(r, base) : null;
  const matched = base ? matchedDemand(r, base) : false;
  const color = (id: string | null) => cats.find((c) => c.id === id)?.color ?? '#8a93a1';
  const fixtures = [...fixtureStats(r)].sort((a, b) => b.stops.mean - a.stops.mean);
  const unreachable = new Set(r.fixtures.filter((f) => f.unreachable).map((f) => f.fixtureId));

  const status = { sourced: 0, assumption: 0, calibrated: 0, 'ai-suggested': 0 };
  const m = r.meta.params.model;
  for (const v of Object.values(m.global)) status[v.status]++;
  for (const ms of MISSION_ORDER) for (const v of Object.values(m.missions[ms])) status[v.status]++;

  const tile = (labelText: string, key: KpiKey, s: StatT, unit: string | undefined, digits: number) => (
    <Stat
      label={labelText}
      value={s.mean.toFixed(digits)}
      unit={unit}
      hint={[n > 1 ? `range ${s.min.toFixed(digits)}–${s.max.toFixed(digits)}` : 'single seed', diffText(d?.[key], digits)].filter(Boolean).join(' · ')}
    />
  );

  return (
    <PageBody wide>
      {header}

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
      {n === 1 && (
        <div className="mb-4">
          <Notice tone="warn" title="Single replication">This result comes from one seed (playback), so it has no range. Run the full simulation for the mean and range over {project.scenarios.find((s) => s.id === r.meta.scenarioId)?.replications ?? 20} seeds; comparisons only report differences larger than that range.</Notice>
        </div>
      )}
      {base && (
        <div className="mb-4">
          <Notice tone={matched ? 'neutral' : 'warn'} title={matched ? 'Matched demand' : 'Different demand'}>
            {matched
              ? 'Both runs used the same seeds, arrivals, duration and mission mix, so the same shoppers came through the door. Differences are shown only when they are at least as large as the range over replications; smaller ones are marked “in range”.'
              : 'The runs differ in seeds, arrivals, duration or mission mix, so part of every difference is who showed up. For a fair layout comparison, use the same scenario and seed.'}
          </Notice>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tile('Visitors', 'visitors', k.visitors, undefined, 0)}
        {tile('Time in store', 'avgTimeInStoreMin', k.avgTimeInStoreMin, 'min avg', 1)}
        {tile('Stops', 'avgStops', k.avgStops, 'per visitor', 2)}
        {tile('Unplanned stops', 'avgUnplannedStops', k.avgUnplannedStops, 'per visitor', 2)}
        {tile('Path walked', 'avgPathM', k.avgPathM, 'm avg', 0)}
        {tile('Congestion skips', 'congestionSkips', k.congestionSkips, 'per run', 0)}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <HeatmapCard result={r} fp={fp} cats={cats} layer={layer} onLayer={onLayer} />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <Card title={<span className="flex items-center gap-2"><Lightbulb size={14} /> What to change</span>} subtitle="Model-based hypotheses for the layout, each with its evidence. Effects inside the seed range are left out.">
            {notes.length ? (
              <ul className="space-y-3">
                {notes.map((o) => (
                  <li key={o.id} className="flex items-start gap-2 text-[12px]">
                    <span className="mt-0.5 shrink-0">{o.tone === 'warn' ? <AlertTriangle size={14} className="text-warn" aria-label="Warning" /> : <Lightbulb size={14} className="text-mute" aria-label="Note" />}</span>
                    <span className="min-w-0">
                      <span className="block font-medium text-ink-2">{o.finding}</span>
                      <span className="block text-[11px] leading-relaxed text-mute">{o.evidence}</span>
                      {o.change && <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-2"><b>Try:</b> {o.change}</span>}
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
              <p className="py-4 text-center text-[12px] text-mute">Nothing stands out beyond the seed range: no crowding skips, no cold fixtures, and stops follow demand.</p>
            )}
            <p className="mt-3 border-t border-line pt-2 text-[10.5px] leading-relaxed text-faint">
              With fixture attractiveness {r.meta.params.useFixtureAttractiveness ? 'on (observed multipliers)' : 'off'}, the model represents routes, distance and crowding only{r.meta.params.useFixtureAttractiveness ? '' : ', so it makes no claim about displays or products'}.
            </p>
          </Card>
        </div>

        <div className="min-w-0 lg:col-span-12">
          <Card title="Fixtures" subtitle={`Per fixture: mean${n > 1 ? ` (range) over ${n} replications` : ''}. Sorted by stops.`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-[12px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                    <th className="py-1 font-semibold">Fixture</th>
                    <th className="text-right font-semibold" title="Times a shopper walked into the fixture's front">Passes</th>
                    <th className="text-right font-semibold" title="Planned + unplanned stops">Stops</th>
                    {dFix && <th className="text-right font-semibold" title="Change in stops vs the compared run (only if at least the seed range)">Δ stops</th>}
                    <th className="text-right font-semibold" title="Stops triggered by a pass">Unplanned</th>
                    <th className="text-right font-semibold" title="Stops not made because the fixture held the shopper's crowd tolerance">Congestion skips</th>
                    <th className="text-right font-semibold" title="Mean seconds per stop">Avg dwell</th>
                    <th className="text-right font-semibold" title="Most shoppers stopped there at once (max over replications)">Peak</th>
                  </tr>
                </thead>
                <tbody className="tnum">
                  {fixtures.map((f) => (
                    <tr key={f.fixtureId} className="border-t border-line">
                      <td className="py-1.5 font-sans">
                        <Swatch color={color(f.categoryId)} /> <span className="ml-1">{f.name}</span> <span className="text-faint">· {categoryName(r, f.categoryId, cats)}</span>
                        {unreachable.has(f.fixtureId) && <Badge tone="warn" className="ml-1.5">unreachable</Badge>}
                      </td>
                      <td className="text-right">{fmtStat(f.passes, 0)}</td>
                      <td className="text-right">{fmtStat(f.stops, 0)}</td>
                      {dFix && <td className="text-right"><DiffCell d={dFix.get(f.fixtureId)} digits={0} /></td>}
                      <td className="text-right">{f.unplannedStops.mean.toFixed(0)}</td>
                      <td className={f.congestionSkips.min > 0 ? 'text-right font-medium text-warn' : 'text-right'}>{fmtStat(f.congestionSkips, 0)}</td>
                      <td className="text-right">{Math.round(f.avgDwellSec.mean)} s</td>
                      <td className="text-right">{f.peakOccupancy.max}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        <div className="min-w-0 lg:col-span-7">
          <Card title="Demand vs stops" subtitle="Each category's demand weight next to its share of all stops (mean over replications)">
            <DemandVsVisits result={r} cats={cats} />
          </Card>
        </div>
        <div className="min-w-0 lg:col-span-5">
          <Card title="By mission" subtitle="First replication">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                  <th className="py-1 font-semibold">Mission</th>
                  <th className="text-right font-semibold">Visitors</th>
                  <th className="text-right font-semibold">Time</th>
                  <th className="text-right font-semibold" title="Stops per shopper">Stops</th>
                  <th className="text-right font-semibold" title="Unplanned stops per shopper">Unplanned</th>
                  <th className="text-right font-semibold" title="Metres walked per shopper">Path</th>
                </tr>
              </thead>
              <tbody className="tnum">
                {MISSION_ORDER.map((ms) => {
                  const mr = r.missions[ms];
                  return (
                    <tr key={ms} className="border-t border-line">
                      <td className="py-1.5 font-sans"><Swatch color={MISSIONS[ms].color} /> <span className="ml-1">{MISSIONS[ms].label}</span></td>
                      <td className="text-right">{mr.entered}</td>
                      <td className="text-right">{(mr.avgTimeInStoreSec / 60).toFixed(1)} min</td>
                      <td className="text-right">{mr.avgStops.toFixed(2)}</td>
                      <td className="text-right">{mr.avgUnplannedStops.toFixed(2)}</td>
                      <td className="text-right">{mr.avgPathMetres.toFixed(0)} m</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-mute">Mix used ({r.meta.params.inputVariant}): {MISSION_ORDER.map((ms) => `${MISSIONS[ms].label} ${r.meta.params.missionMix[ms].toFixed(0)}%`).join(', ')}.</p>
          </Card>
        </div>

        <div className="min-w-0 lg:col-span-12">
          <Card title="Categories" subtitle={`Planned and unplanned stops per category${n > 1 ? `, mean (range) over ${n} replications` : ''}`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-[12px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                    <th className="py-1 font-semibold">Category</th>
                    <th className="text-right font-semibold" title="Demand weight as used by this run">Demand</th>
                    <th className="text-right font-semibold" title="Share of all stops">Share of stops</th>
                    {dShare && <th className="text-right font-semibold" title="Change in share vs the compared run (only if at least the seed range)">Δ share</th>}
                    <th className="text-right font-semibold" title="Planned stops (target visits)">Planned</th>
                    <th className="text-right font-semibold">Unplanned</th>
                    <th className="text-right font-semibold">Passes</th>
                    <th className="text-right font-semibold">Congestion skips</th>
                  </tr>
                </thead>
                <tbody className="tnum">
                  {categoryStats(r).map((c) => (
                    <tr key={c.categoryId} className="border-t border-line">
                      <td className="py-1.5 font-sans">
                        <Swatch color={color(c.categoryId)} /> <span className="ml-1">{categoryName(r, c.categoryId, cats)}</span>
                        {r.categories.find((x) => x.categoryId === c.categoryId)?.unreachable && <Badge tone="warn" className="ml-1.5">unreachable</Badge>}
                      </td>
                      <td className="text-right">{(ws.get(c.categoryId) ?? 0).toFixed(1)}%</td>
                      <td className="text-right">{fmtStat(c.trafficSharePct)}%</td>
                      {dShare && <td className="text-right"><DiffCell d={dShare.get(c.categoryId)} digits={1} unit=" pts" /></td>}
                      <td className="text-right">{c.visits.mean.toFixed(0)}</td>
                      <td className="text-right">{c.unplannedStops.mean.toFixed(0)}</td>
                      <td className="text-right">{c.passes.mean.toFixed(0)}</td>
                      <td className="text-right">{c.congestionSkips.mean.toFixed(0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {project.sensitivity && (
          <div className="min-w-0 lg:col-span-12">
            <Card title="Sensitivity of the rankings" subtitle="From the Simulation page">
              <SensitivityView
                report={project.sensitivity}
                stale={project.sensitivity.layoutVersion !== r.meta.layoutVersion || project.sensitivity.scenarioId !== r.meta.scenarioId ? 'Made for a different layout version or scenario than this result.' : null}
              />
            </Card>
          </div>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Notice tone="neutral" title="Simulated, not observed">
          Everything on this page is model output (docs/MODEL.md), not observation of real customers. This run used <StatusBadge status="sourced" /> {status.sourced} sourced, <StatusBadge status="assumption" /> {status.assumption} assumed and <StatusBadge status="calibrated" /> {status.calibrated} calibrated behaviour parameters. Treat differences as directions to test, not forecasts.
        </Notice>
        <p className="text-[11px] leading-relaxed text-faint">
          Seeds {r.ensemble ? r.ensemble.seeds.join(', ') : r.meta.seed} · engine {r.meta.engineVersion} · layout v{r.meta.layoutVersion} · {(r.config.durationSec / 3600).toFixed(1)} h{r.meta.params.demand ? ` (${r.meta.params.demand.window}, ${r.meta.params.demand.area} area, base ${r.config.arrivalsPerHour}/h)` : ` at ${r.config.arrivalsPerHour}/h`} · inputs {r.meta.params.inputVariant}
          {r.counts.routeFailures > 0 && ` · ${r.counts.routeFailures} route failures`}{r.counts.timeouts > 0 && ` · ${r.counts.timeouts} timeouts`}.
          <MixUsed r={r} />
        </p>
      </div>
    </PageBody>
  );
}

/** The mission mix the run actually used: as set, or adjusted for location, store setting and day. */
function MixUsed({ r }: { r: SimulationResult }) {
  const d = r.meta.params.demand;
  const byDay = d ? Object.entries(d.mixByDay) : [];
  if (!d || !byDay.length) return <span className="block">Mission mix used (as set): {formatMix(r.meta.params.missionMix)}.</span>;
  const where = `${AREA_PROFILES[d.area].label}${d.site && d.site !== 'other' ? `, ${SITE_PROFILES[d.site].label.toLowerCase()}` : ''}`;
  return (
    <span className="block">
      Mission mix used, adjusted for {where}:{' '}
      {byDay.map(([k, mix], i) => <span key={k}>{i > 0 && '; '}{byDay.length > 1 && `${k} `}{formatMix(mix!)}</span>)}.
    </span>
  );
}
