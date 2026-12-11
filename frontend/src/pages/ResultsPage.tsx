import { BarChart3, ChevronDown, ChevronRight, Download, FileSpreadsheet, Lightbulb } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { goto } from '../components/AppShell';
import { Badge, Button, Card, EmptyState, Notice, PageBody, PageHeader, Select, Stat, Swatch } from '../components/ui';
import { formatMix } from '../domain/missions';
import { AREA_PROFILES } from '../domain/demand';
import { SITE_PROFILES } from '../domain/site';
import { staleReasons } from '../domain/results';
import type { SimulationResult, Stat as StatT, Zone } from '../domain/types';
import {
  categoryName, categoryStats, designNotes, fixtureStats, fmtStat, replications, resultCsv, weightShares,
} from '../analysis/analysis';
import { DemandVsVisits } from '../analysis/DemandVsVisits';
import { CategoryExposure } from '../analysis/CategoryExposure';
import { ZonePanel } from '../analysis/ZonePanel';
import { categoryRows, fixtureRows, hasExposure, headline, planOf, typical, type ShopperFilter } from '../analysis/insight';
import { layerHeat, ShopperMap, type MapLayer, type ZoneFocus } from '../analysis/ShopperMap';
import { ShopperPicker } from '../analysis/ShopperPicker';
import { TrustBadge } from '../analysis/TrustBadge';
import { WhatToChange } from '../analysis/WhatToChange';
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

/** How a run reads in the run picker: when, which scenario and layout, and what kind of run. */
function label(r: SimulationResult, latest: boolean) {
  const d = r.createdAt ? new Date(r.createdAt) : null;
  const today = d && d.toDateString() === new Date().toDateString();
  const when = !d ? 'Not saved' : today ? `Today, ${d.toLocaleTimeString(undefined, { timeStyle: 'short' })}` : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const n = replications(r);
  const kind = n > 1 ? `full run (${n} repeats)` : 'sample run';
  return `${latest ? 'Latest: ' : ''}${when} · ${r.meta.scenarioName} · layout version ${r.meta.layoutVersion} · ${kind}`;
}

/** Spontaneous stops as "1 for every N shoppers" (easier to read than 0.25 per shopper); 1 or more stays per shopper. */
const s2 = (v: number) => v.toFixed(2);

function perShoppers(v: number): { value: string; unit: string } {
  if (!(v > 0)) return { value: '0', unit: 'per shopper' };
  if (v >= 1) return { value: v.toFixed(1), unit: 'per shopper' };
  return { value: '1', unit: `for every ${Math.round(1 / v)} shoppers` };
}

/** What the spontaneous stops tile counts, and why the number is low. */
const SPONTANEOUS_INFO = (
  <>
    <p>Stops at a fixture the shopper did not come for: they walk past, notice it and stop. Stops at the categories they came for are not counted here.</p>
    <p className="mt-1.5">"1 for every 4 shoppers" is an average: most shoppers make none, a few make one or more.</p>
    <p className="mt-1.5"><b>Why so few?</b> Each time a shopper walks past a fixture there is only a small chance they stop. Shoppers on a mission (quick trip, considered) stop about 5–8 times in 100 passes and take a short way to what they came for. Browsers (exploratory, social) stop about 23–24 times in 100 and walk further. Most shoppers are on a mission, so the average is low.</p>
    <p className="mt-1.5">The layout sets how many fixtures shoppers walk past, so it moves this number. The chances per pass are assumptions in the model (Advanced settings).</p>
  </>
);


export function ResultsPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const cats = project.context.categories;
  const results = project.results;
  const newestFirst = useMemo(() => [...results].reverse(), [results]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [layer, setLayer] = useState<MapLayer>('exposure');

  const r = newestFirst.find((x) => x.id === pickedId) ?? newestFirst[0];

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

  return <ResultView key={r.id} header={header} r={r} results={newestFirst} pickedId={r.id} onPick={setPickedId} onExportAssumptions={exportAssumptions} layer={layer} onLayer={setLayer} />;
}

function ResultView({ header, r, results, pickedId, onPick, onExportAssumptions, layer, onLayer }: {
  header: React.ReactNode;
  r: SimulationResult;
  results: SimulationResult[];
  pickedId: string;
  onPick: (id: string) => void;
  onExportAssumptions: () => void;
  layer: MapLayer;
  onLayer: (l: MapLayer) => void;
}) {
  const project = useProject((s) => s.project);
  const cats = project.context.categories;
  const fp = project.floorPlan;
  const n = replications(r);
  const stale = staleReasons(r, project);
  const notes = useMemo(() => designNotes(r, cats, fp), [r, cats, fp]);
  // Each category against what its popularity predicts: the same rule as What to change ("quieter / busier than expected").
  const expected = useMemo(() => new Map(notes.filter((n) => n.id.startsWith('gap-')).map((n) => [n.id.slice(4), n.finding.includes('busier') ? 'busier' as const : 'quieter' as const])), [notes]);
  const ws = weightShares(r);
  const color = (id: string | null) => cats.find((c) => c.id === id)?.color ?? '#8a93a1';
  const fixtures = [...fixtureStats(r)].sort((a, b) => b.stops.mean - a.stops.mean);
  const unreachable = new Set(r.fixtures.filter((f) => f.unreachable).map((f) => f.fixtureId));

  const [filter, setFilter] = useState<ShopperFilter>('all');
  const plan = planOf(r, fp) ?? fp;
  const rows = useMemo(() => fixtureRows(r, filter), [r, filter]);
  const typ = useMemo(() => typical(rows), [rows]);
  const catRows = useMemo(() => categoryRows(r, filter), [r, filter]);
  const h = headline(r, filter);
  const firstNoteFixture = notes.map((o) => /^(crowd|cold)-(.+)$/.exec(o.id)?.[2]).find(Boolean);
  const busiest = [...rows].sort((a, b) => b.passes - a.passes)[0]?.id ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(firstNoteFixture ?? busiest);
  // The same smooth heat as the big map, for the zone picture beside it.
  const zoneHeat = useMemo(() => {
    if (layer === 'exposure') return null;
    const h = layerHeat(r, layer);
    if (!h) return null;
    return { url: h.url, width: r.grids.cols * r.grids.cell, depth: r.grids.rows * r.grids.cell };
  }, [r, layer]);
  const names = new Map(r.categories.map((c) => [c.categoryId, categoryName(r, c.categoryId, cats, fp.zones)]));
  const colors = new Map(cats.map((c) => [c.id, c.color]));
  const catName = (id: string | null) => (id ? names.get(id) ?? categoryName(r, id, cats, fp.zones) : 'No category');

  // What the store map lights up: the zone open in the Zones panel, or every zone of a category picked from a
  // category card or a "placement vs demand" note.
  const [panelZone, setPanelZone] = useState<Zone | undefined>();
  const [catFocus, setCatFocus] = useState<string | null>(null);
  const [zoneRequest, setZoneRequest] = useState<{ id: string } | null>(null);
  const zonesOfCat = (id: string) => plan.zones.filter((z) => z.categoryId === id);
  const catZones = catFocus ? zonesOfCat(catFocus) : [];
  const focus: ZoneFocus | null = catZones.length
    ? { zones: catZones, label: catName(catFocus) }
    : panelZone
      ? { zones: [panelZone], label: panelZone.name.trim() || catName(panelZone.categoryId ?? null) }
      : null;
  const selectFixture = (id: string | null) => {
    setSelectedId(id);
    setCatFocus(null);
  };
  const showCategory = (id: string) => {
    const zs = zonesOfCat(id);
    if (!zs.length) return;
    setCatFocus(id);
    setZoneRequest({ id: zs[0].id });
  };
  const toMap = () => document.getElementById('store-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });


  const tile = (labelText: string, s: StatT, unit: string | undefined, digits: number, extra?: string, info?: ReactNode, show?: { value: string; unit: string }) => (
    <Stat
      label={labelText}
      info={info}
      value={show?.value ?? s.mean.toFixed(digits)}
      unit={show?.unit ?? unit}
      hint={[extra, n > 1 ? `${s.min.toFixed(digits)}–${s.max.toFixed(digits)} across repeats` : 'one sample run'].filter(Boolean).join(' · ')}
    />
  );

  return (
    <PageBody wide>
      {header}

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="min-w-[280px] flex-1 text-[11px] font-semibold uppercase tracking-wider text-faint">
          Which run to show
          <Select className="mt-1 normal-case tracking-normal" value={pickedId} onChange={(e) => onPick(e.target.value)}>
            {results.map((x, i) => (
              <option key={x.id} value={x.id}>{label(x, i === 0)}{staleReasons(x, project).length ? ' (out of date)' : ''}</option>
            ))}
          </Select>
        </label>
      </div>

      <div className="mb-4 space-y-3">
        {stale.length > 0 && <Notice tone="warn" title="This result is out of date">{stale.join(' ')} Re-run the simulation to update it.</Notice>}
        {n === 1 && <Notice tone="warn" title="Single replication">This result comes from one seed (playback), so it has no range. Run the full simulation for the mean and range over {project.scenarios.find((s) => s.id === r.meta.scenarioId)?.replications ?? 20} seeds.</Notice>}
        {!hasExposure(r) && <Notice tone="warn" title="Re-run for the full analysis">This result is from an older engine ({r.meta.engineVersion}): it did not record how many shoppers walk past each fixture, or the split by shopper type.</Notice>}
      </div>


      {/* Shopper picker: every number below follows it */}
      <ShopperPicker result={r} filter={filter} onFilter={setFilter} />

      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {tile('Time in store', h.timeInStoreMin, 'min avg', 1)}
        {tile('Stops', h.stops, 'per shopper', 1)}
        {tile('Spontaneous stops', h.unplannedStops, 'per shopper', 2, `${h.unplannedStops.mean < 1 ? `${s2(h.unplannedStops.mean)} per shopper · ` : ''}mostly from your layout`, SPONTANEOUS_INFO, perShoppers(h.unplannedStops.mean))}
        {tile('Path walked', h.pathM, 'm avg', 0)}
      </div>

      {notes.length > 0 && (
        <button type="button" className="wtc-callout mb-4" onClick={() => document.getElementById('what-to-change-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <span className="wtc-callout-icon" aria-hidden><Lightbulb size={16} /></span>
          <span className="min-w-0 flex-1 text-left">
            <b className="font-semibold text-ink">{notes.length} change{notes.length === 1 ? '' : 's'} to try</b>
            <span className="text-ink-2">
              {(() => { const hi = notes.filter((o) => o.priority === 'high').length; return hi ? ` · ${hi} high priority` : ''; })()}
              {' · '}{notes[0].finding}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent-ink">See what to change <ChevronDown size={14} /></span>
        </button>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div id="store-map" className="flex min-w-0 scroll-mt-4 flex-col lg:col-span-8">
          <ShopperMap result={r} fp={plan} cats={cats} rows={rows} filter={filter} layer={layer} onLayer={onLayer} selectedId={selectedId} onSelect={selectFixture} focus={focus}
            onZone={(id) => {
              selectFixture(null);
              // Clicking the zone already in focus again lets go of it.
              if (!catFocus && panelZone?.id === id) return setPanelZone(undefined);
              setZoneRequest({ id });
              setPanelZone(plan.zones.find((z) => z.id === id));
            }}
            onClear={() => { selectFixture(null); setPanelZone(undefined); }}
          />
        </div>
        {/* The panel takes the map's height and scrolls inside, so a long fixture list never stretches the map. */}
        <div className="relative min-w-0 lg:col-span-4">
          <div className="lg:absolute lg:inset-0">
          <ZonePanel
            rows={rows}
            plan={plan}
            catRows={catRows}
            catName={catName}
            catColor={color}
            typical={typ}
            filter={filter}
            attractivenessOn={!!r.meta.params.useFixtureAttractiveness}
            selectedId={selectedId}
            onSelect={selectFixture}
            zoneRequest={zoneRequest}
            onZone={(z, picked) => {
              setPanelZone(z);
              if (picked) setCatFocus(null);
            }}
            maxPct={Math.max(1, ...rows.map((x) => (Number.isFinite(x.passedPct) ? x.passedPct : 0)))}
            visitors={h.visitors.mean}
            durationSec={r.config.durationSec}
            layer={layer}
            heat={zoneHeat}
            expected={expected}
          />
          </div>
        </div>

        <div className="min-w-0 lg:col-span-12">
          <WhatToChange
            notes={notes}
            r={r}
            plan={plan}
            cats={cats}
            attractivenessOn={!!r.meta.params.useFixtureAttractiveness}
            onShow={(o) => {
              const fid = /^(crowd|cold)-(.+)$/.exec(o.id)?.[2];
              const gap = /^gap-(.+)$/.exec(o.id)?.[1];
              if (fid) {
                selectFixture(fid);
                onLayer('exposure');
              } else {
                if (gap) showCategory(gap);
                if (o.layer) onLayer(o.layer);
              }
              toMap();
            }}
          />
        </div>
        <div className="min-w-0 lg:col-span-12">
          <CategoryExposure
            rows={catRows}
            names={names}
            colors={colors}
            filter={filter}
            active={catFocus}
            expected={expected}
            canShow={(id) => zonesOfCat(id).length > 0}
            onShow={(id) => {
              if (catFocus === id) return setCatFocus(null);
              showCategory(id);
              toMap();
            }}
          />
        </div>
      </div>


      <details className="group mt-5">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-wider text-faint hover:text-ink-2 [&::-webkit-details-marker]:hidden">
          <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden /> More detail: all fixtures, categories, demand vs stops{project.sensitivity ? ', sensitivity' : ''}, downloads
        </summary>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-mute">
          <span className="mr-1">For a report or your own analysis:</span>
          <Button size="sm" onClick={() => download(`${safe(r.meta.scenarioName)}_seed${r.meta.seed}_metrics.csv`, 'text/csv', resultCsv(r, cats))}><FileSpreadsheet size={13} /> All numbers (CSV, opens in Excel)</Button>
          <Button size="sm" onClick={onExportAssumptions}><Download size={13} /> Inputs this run used (JSON)</Button>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-12">
            <Card title="Fixtures" subtitle={`All shoppers. Per fixture: mean${n > 1 ? ` (range) over ${n} replications` : ''}. Sorted by stops.`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-[12.5px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                      <th className="py-1 font-semibold">Fixture</th>
                      <th className="text-right font-semibold" title="Times a shopper walked into the fixture's front">Passes</th>
                      <th className="text-right font-semibold" title="Planned + unplanned stops">Stops</th>
                      <th className="text-right font-semibold" title="Stops triggered by a pass">Unplanned</th>
                      <th className="text-right font-semibold" title="Stops not made because the fixture held the shopper's crowd tolerance">Congestion skips</th>
                      <th className="text-right font-semibold" title="Mean seconds per stop">Avg dwell</th>
                      <th className="text-right font-semibold" title="Most shoppers stopped there at once (max over replications)">Peak</th>
                    </tr>
                  </thead>
                  <tbody className="tnum">
                    {fixtures.map((f) => (
                      <tr key={f.fixtureId} className="cursor-pointer border-t border-line hover:bg-sunken/40" onClick={() => selectFixture(f.fixtureId)}>
                        <td className="py-1.5 font-sans">
                          <Swatch color={color(f.categoryId)} /> <span className="ml-1">{f.name}</span> <span className="text-faint">· {categoryName(r, f.categoryId, cats, fp.zones)}</span>
                          {unreachable.has(f.fixtureId) && <Badge tone="warn" className="ml-1.5">unreachable</Badge>}
                        </td>
                        <td className="text-right">{fmtStat(f.passes, 0)}</td>
                        <td className="text-right">{fmtStat(f.stops, 0)}</td>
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
                <table className="w-full min-w-[520px] text-[12.5px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-faint">
                      <th className="py-1 font-semibold">Category</th>
                      <th className="text-right font-semibold" title="Demand weight as used by this run">Demand</th>
                      <th className="text-right font-semibold" title="Share of all stops">Share of stops</th>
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

      <div className="mt-5">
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
