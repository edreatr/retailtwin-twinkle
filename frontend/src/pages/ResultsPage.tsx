import { AlertTriangle, ArrowLeftRight, BarChart3, ChevronRight, Download, FileSpreadsheet, Lightbulb, Map as MapIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { goto } from '../components/AppShell';
import { StatusBadge } from '../components/ParamTable';
import { Badge, Button, Card, EmptyState, Notice, PageBody, PageHeader, Segmented, Select, Stat, Swatch, cx } from '../components/ui';
import { MISSIONS, MISSION_ORDER, formatMix } from '../domain/missions';
import { AREA_PROFILES } from '../domain/demand';
import { SITE_PROFILES } from '../domain/site';
import { staleReasons } from '../domain/results';
import type { SimulationResult, Stat as StatT } from '../domain/types';
import {
  categoryName, categoryStats, designNotes, fixtureDifferences, fixtureStats, fmtStat, kpiDifferences, matchedDemand, replications, resultCsv, shareDifferences, weightShares,
  type Difference, type KpiKey,
} from '../analysis/analysis';
import { DemandVsVisits } from '../analysis/DemandVsVisits';
import { CategoryExposure } from '../analysis/CategoryExposure';
import { comparableResults, planOf } from '../analysis/compare';
import { CompareView } from '../analysis/CompareView';
import { FixturePanel } from '../analysis/FixturePanel';
import { categoryRows, fixtureRows, hasExposure, headline, typical, type ShopperFilter } from '../analysis/insight';
import { ShopperMap, type MapLayer } from '../analysis/ShopperMap';
import { TrustBadge } from '../analysis/TrustBadge';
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
  return `${r.meta.scenarioName} · ${n > 1 ? `${n} seeds` : `seed ${r.meta.seed}`} · layout v${r.meta.layoutVersion} · ${when}`;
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
  const [layer, setLayer] = useState<MapLayer>('exposure');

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
  layer: MapLayer;
  onLayer: (l: MapLayer) => void;
}) {
  const project = useProject((s) => s.project);
  const cats = project.context.categories;
  const fp = project.floorPlan;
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

  const [filter, setFilter] = useState<ShopperFilter>('all');
  const candidates = useMemo(() => comparableResults(r, results), [r, results]);
  const plan = planOf(r, fp) ?? fp;
  const rows = useMemo(() => fixtureRows(r, filter), [r, filter]);
  const typ = useMemo(() => typical(rows), [rows]);
  const catRows = useMemo(() => categoryRows(r, filter), [r, filter]);
  const h = headline(r, filter);
  const firstNoteFixture = notes.map((o) => /^(crowd|cold)-(.+)$/.exec(o.id)?.[2]).find(Boolean);
  const busiest = [...rows].sort((a, b) => b.passes - a.passes)[0]?.id ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(firstNoteFixture ?? busiest);
  const selected = rows.find((x) => x.id === selectedId) ?? null;
  const peers = selected ? rows.filter((x) => x.categoryId === selected.categoryId) : [];
  const names = new Map(r.categories.map((c) => [c.categoryId, categoryName(r, c.categoryId, cats, fp.zones)]));
  const colors = new Map(cats.map((c) => [c.id, c.color]));

  const status = { sourced: 0, assumption: 0, calibrated: 0, 'ai-suggested': 0 };
  const m = r.meta.params.model;
  for (const v of Object.values(m.global)) status[v.status]++;
  for (const ms of MISSION_ORDER) for (const v of Object.values(m.missions[ms])) status[v.status]++;

  const tile = (labelText: string, s: StatT, unit: string | undefined, digits: number, key?: KpiKey, extra?: string) => (
    <Stat
      label={labelText}
      value={s.mean.toFixed(digits)}
      unit={unit}
      hint={[extra, n > 1 ? `range ${s.min.toFixed(digits)}–${s.max.toFixed(digits)}` : 'single seed', filter === 'all' && key ? diffText(d?.[key], digits) : undefined].filter(Boolean).join(' · ')}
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

      <div className="mb-4 space-y-3">
        {stale.length > 0 && <Notice tone="warn" title="This result is out of date">{stale.join(' ')} Re-run the simulation to update it.</Notice>}
        {n === 1 && <Notice tone="warn" title="Single replication">This result comes from one seed (playback), so it has no range. Run the full simulation for the mean and range over {project.scenarios.find((s) => s.id === r.meta.scenarioId)?.replications ?? 20} seeds.</Notice>}
        {!hasExposure(r) && <Notice tone="warn" title="Re-run for the full analysis">This result is from an older engine ({r.meta.engineVersion}): it did not record how many shoppers walk past each fixture, or the split by shopper type.</Notice>}
        {base && (
          <Notice tone={matched ? 'neutral' : 'warn'} title={matched ? 'Matched demand' : 'Different demand'}>
            {matched
              ? 'Both runs used the same seeds, arrivals, duration and mission mix, so the same shoppers came through the door. Differences are shown only when they are at least as large as the range over replications.'
              : 'The runs differ in seeds, arrivals, duration or mission mix, so part of every difference is who showed up. For a fair layout comparison, use the same scenario and seed.'}
          </Notice>
        )}
      </div>

      {/* Comparison: obvious when another layout of this scenario was run on the same shoppers */}
      {!base && candidates.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[18px] border border-accent/40 bg-accent-soft px-4 py-3">
          <ArrowLeftRight size={16} className="text-accent-ink" aria-hidden />
          <div className="min-w-0 flex-1 text-[13px] text-ink-2">
            <b className="text-ink">Compare layouts?</b> This scenario was also run on <b>layout v{candidates[0].meta.layoutVersion}</b> with the same shoppers, so the two can be compared day by day.
          </div>
          <Button variant="primary" size="sm" onClick={() => onCompare(candidates[0].id)}>Compare with v{candidates[0].meta.layoutVersion}</Button>
        </div>
      )}
      {base && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Segmented
            size="sm"
            value="compare"
            onChange={(v) => v === 'single' && onCompare('')}
            options={[{ value: 'compare', label: `Compare v${base.meta.layoutVersion} → v${r.meta.layoutVersion}` }, { value: 'single', label: 'This layout only' }]}
          />
        </div>
      )}

      {/* Shopper filter: every number below follows it */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Show</span>
        <Segmented
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[{ value: 'all' as ShopperFilter, label: 'All shoppers' }, ...MISSION_ORDER.map((ms) => ({ value: ms as ShopperFilter, label: MISSIONS[ms].label }))]}
        />
        {filter !== 'all' && <span className="text-[12px] text-mute">{Math.round(h.visitors.mean).toLocaleString()} {MISSIONS[filter].label.toLowerCase()} shoppers per run</span>}
      </div>

      {base ? (
        <CompareView a={r} b={base} fp={fp} cats={cats} filter={filter} layer={layer} onLayer={onLayer} />
      ) : (
        <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tile(filter === 'all' ? 'Visitors' : 'Shoppers', h.visitors, 'per run', 0, 'visitors')}
        {tile('Time in store', h.timeInStoreMin, 'min avg', 1, 'avgTimeInStoreMin')}
        {tile('Stops', h.stops, 'per shopper', 1, 'avgStops')}
        {tile('Spontaneous stops', h.unplannedStops, 'per shopper', 2, 'avgUnplannedStops', 'layout-driven')}
        {tile('Path walked', h.pathM, 'm avg', 0, 'avgPathM')}
        {tile('Quick-trip time', h.quickTripMin, 'min', 1, undefined, 'friction for goal-directed shoppers')}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <ShopperMap result={r} fp={plan} cats={cats} rows={rows} filter={filter} layer={layer} onLayer={onLayer} selectedId={selectedId} onSelect={setSelectedId} />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <FixturePanel
            row={selected}
            peers={peers}
            typical={typ}
            filter={filter}
            categoryName={selected ? categoryName(r, selected.categoryId, cats, fp.zones) : ''}
            categoryColor={color(selected?.categoryId ?? null)}
            attractivenessOn={!!r.meta.params.useFixtureAttractiveness}
            onSelect={setSelectedId}
          />
        </div>

        <div className="min-w-0 lg:col-span-5">
          <Card title={<span className="flex items-center gap-2"><Lightbulb size={14} /> What to change</span>} subtitle="Hypotheses to test with a re-run. Effects inside the range across days are left out.">
            {notes.length ? (
              <ul className="space-y-3">
                {notes.map((o) => {
                  const fid = /^(crowd|cold)-(.+)$/.exec(o.id)?.[2];
                  return (
                    <li key={o.id} className="flex items-start gap-2 text-[12px]">
                      <span className="mt-0.5 shrink-0">{o.tone === 'warn' ? <AlertTriangle size={14} className="text-warn" aria-label="Warning" /> : <Lightbulb size={14} className="text-mute" aria-label="Note" />}</span>
                      <span className="min-w-0">
                        <span className="block font-medium text-ink-2">{o.finding}</span>
                        <span className="block text-[11px] leading-relaxed text-mute">{o.evidence}</span>
                        {o.change && <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-2"><b>Try:</b> {o.change}</span>}
                        {(fid || o.layer) && (
                          <button
                            className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                            onClick={() => {
                              if (fid) {
                                setSelectedId(fid);
                                onLayer('exposure');
                              } else if (o.layer) onLayer(o.layer);
                            }}
                          >
                            <MapIcon size={11} /> {fid ? 'Show on map' : `Show ${o.layer} map`}
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-4 text-center text-[12px] text-mute">Nothing stands out beyond the range across days: no crowding, no hidden fixtures, and stops follow demand.</p>
            )}
            <p className="mt-3 border-t border-line pt-2 text-[10.5px] leading-relaxed text-faint">
              With fixture attractiveness {r.meta.params.useFixtureAttractiveness ? 'on (observed multipliers)' : 'off'}, the model represents routes, distance and crowding only{r.meta.params.useFixtureAttractiveness ? '' : ', so it makes no claim about displays or products'}.
            </p>
          </Card>
        </div>
        <div className="min-w-0 lg:col-span-7">
          <CategoryExposure rows={catRows} names={names} colors={colors} demand={ws} filter={filter} />
        </div>

        <div className="min-w-0 lg:col-span-12">
          <Card title="Trade-off by shopper type" subtitle="A layout that makes people browse longer can also slow down quick trips. Compare the quick-trip row across layouts as a friction check.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[12px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                    <th className="py-1 font-semibold">Shopper type</th>
                    <th className="text-right font-semibold">Shoppers</th>
                    <th className="text-right font-semibold">Time in store</th>
                    <th className="text-right font-semibold">Stops</th>
                    <th className="text-right font-semibold">Spontaneous</th>
                    <th className="text-right font-semibold">Path</th>
                  </tr>
                </thead>
                <tbody className="tnum">
                  {MISSION_ORDER.map((ms) => {
                    const hm = headline(r, ms);
                    return (
                      <tr key={ms} className={cx('cursor-pointer border-t border-line hover:bg-sunken/40', filter === ms && 'bg-sunken/60')} onClick={() => setFilter(filter === ms ? 'all' : ms)}>
                        <td className="py-1.5 font-sans"><Swatch color={MISSIONS[ms].color} /> <span className="ml-1">{MISSIONS[ms].label}</span></td>
                        <td className="text-right">{Math.round(hm.visitors.mean)}</td>
                        <td className="text-right">{fmtStat(hm.timeInStoreMin)} min</td>
                        <td className="text-right">{fmtStat(hm.stops)}</td>
                        <td className="text-right">{fmtStat(hm.unplannedStops, 2)}</td>
                        <td className="text-right">{fmtStat(hm.pathM, 0)} m</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-mute">Click a row to show only that shopper type. Mix used: {MISSION_ORDER.map((ms) => `${MISSIONS[ms].label} ${r.meta.params.missionMix[ms].toFixed(0)}%`).join(', ')}.</p>
          </Card>
        </div>
      </div>

        </>
      )}

      <details className="group mt-5">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-faint hover:text-ink-2 [&::-webkit-details-marker]:hidden">
          <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden /> More detail: all fixtures, categories, demand vs stops{project.sensitivity ? ', sensitivity' : ''}
        </summary>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-12">
            <Card title="Fixtures" subtitle={`All shoppers. Per fixture: mean${n > 1 ? ` (range) over ${n} replications` : ''}. Sorted by stops.`}>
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
                      <tr key={f.fixtureId} className="cursor-pointer border-t border-line hover:bg-sunken/40" onClick={() => setSelectedId(f.fixtureId)}>
                        <td className="py-1.5 font-sans">
                          <Swatch color={color(f.categoryId)} /> <span className="ml-1">{f.name}</span> <span className="text-faint">· {categoryName(r, f.categoryId, cats, fp.zones)}</span>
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
          <div className="min-w-0 lg:col-span-6">
            <Card title={<span className="flex items-center gap-2">Demand vs stops <TrustBadge kind="demand" /></span>} subtitle="Each category's demand weight next to its share of all stops. Mostly mirrors the weights; a gap points at a placement effect.">
              <DemandVsVisits result={r} cats={cats} />
            </Card>
          </div>
          <div className="min-w-0 lg:col-span-6">
            <Card title="Categories" subtitle={`All shoppers${n > 1 ? `, mean (range) over ${n} replications` : ''}`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-[12px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                      <th className="py-1 font-semibold">Category</th>
                      <th className="text-right font-semibold" title="Demand weight as used by this run">Demand</th>
                      <th className="text-right font-semibold" title="Share of all stops">Share of stops</th>
                      {dShare && <th className="text-right font-semibold" title="Change in share vs the compared run (only if at least the seed range)">Δ share</th>}
                      <th className="text-right font-semibold" title="Planned stops (target visits)">Planned</th>
                      <th className="text-right font-semibold">Unplanned</th>
                      <th className="text-right font-semibold">Passes</th>
                    </tr>
                  </thead>
                  <tbody className="tnum">
                    {categoryStats(r).map((c) => (
                      <tr key={c.categoryId} className="border-t border-line">
                        <td className="py-1.5 font-sans">
                          <Swatch color={color(c.categoryId)} /> <span className="ml-1">{categoryName(r, c.categoryId, cats, fp.zones)}</span>
                          {r.categories.find((x) => x.categoryId === c.categoryId)?.unreachable && <Badge tone="warn" className="ml-1.5">unreachable</Badge>}
                        </td>
                        <td className="text-right">{(ws.get(c.categoryId) ?? 0).toFixed(1)}%</td>
                        <td className="text-right">{fmtStat(c.trafficSharePct)}%</td>
                        {dShare && <td className="text-right"><DiffCell d={dShare.get(c.categoryId)} digits={1} unit=" pts" /></td>}
                        <td className="text-right">{c.visits.mean.toFixed(0)}</td>
                        <td className="text-right">{c.unplannedStops.mean.toFixed(0)}</td>
                        <td className="text-right">{c.passes.mean.toFixed(0)}</td>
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
      </details>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Notice tone="neutral" title="Simulated, not observed">
          Everything on this page is model output (docs/MODEL.md), not observation of real customers. This run used <StatusBadge status="sourced" /> {status.sourced} sourced, <StatusBadge status="assumption" /> {status.assumption} assumed and <StatusBadge status="calibrated" /> {status.calibrated} calibrated behaviour parameters. Numbers marked <TrustBadge kind="layout" /> come from the layout; <TrustBadge kind="demand" /> mostly mirror your category weights.
        </Notice>
        <p className="text-[11px] leading-relaxed text-faint">
          Seeds {r.ensemble ? r.ensemble.seeds.join(', ') : r.meta.seed} · engine {r.meta.engineVersion} · layout v{r.meta.layoutVersion} · {(r.config.durationSec / 3600).toFixed(1)} h{r.meta.params.demand ? ` (${r.meta.params.demand.window}, ${r.meta.params.demand.area} area, base ${Math.round(r.config.arrivalsPerHour)}/h)` : ` at ${r.config.arrivalsPerHour}/h`}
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
