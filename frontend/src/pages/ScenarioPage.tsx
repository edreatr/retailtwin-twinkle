import { ArrowRight, Copy, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { goto } from '../components/AppShell';
import { ParamHeader, ParamRow, StatusBadge } from '../components/ParamTable';
import { Badge, Button, Card, Field, Input, Notice, NumberInput, PageBody, PageHeader, Segmented, Select, Toggle, cx } from '../components/ui';
import {
  CROWD_ARRIVALS, DEFAULT_REPLICATIONS, DURATION_HOURS, MISSIONS, MISSION_ORDER, SCENARIO_PRESETS, expectedVisitors, mixTotal,
} from '../domain/missions';
import { DEFAULT_DWELL_BASELINE, DEFAULT_GLOBAL, DEFAULT_MISSION_MODEL, GLOBAL_SPECS, MISSION_SPECS, deriveMission, type GlobalKey, type MissionKey, type ParamValue } from '../domain/model';
import type { CrowdLevel, DayType, DurationKind, MissionType, MixSource, ScenarioPreset } from '../domain/types';
import { dwellBaselineSec, hasRanges } from '../sim/inputs';
import { selectActiveScenario, useProject } from '../store/projectStore';

const MIX_SOURCE: Record<MixSource, { label: string; tone: 'ok' | 'warn' | 'accent' | 'neutral' }> = {
  'survey-proxy': { label: 'Survey-weight proxy (weak)', tone: 'warn' },
  'illustrative-preset': { label: 'Event preset (hypothesis)', tone: 'warn' },
  manual: { label: 'Manually edited', tone: 'accent' },
  uploaded: { label: 'Uploaded data', tone: 'ok' },
  'ai-suggested': { label: 'AI-suggested hypothesis', tone: 'accent' },
  'default-fallback': { label: 'Defaults (AI unavailable)', tone: 'warn' },
};
const GLOBAL_ORDER: GlobalKey[] = ['baseSpeed', 'speedIntercept', 'speedSlope', 'speedSpread', 'groupSlowdown', 'stopBase', 'stopGoalSlope', 'dwellMultBase', 'dwellMultSlope', 'dwellMinSec', 'dwellSpread', 'browsingLegsMax', 'offPathCost'];
const MISSION_KEYS: MissionKey[] = ['goal', 'engagement', 'decay', 'tolerance', 'targets', 'groupShare'];
const MISSION_HINT: Record<MissionType, string> = {
  quick: 'Fast, goal-oriented visit with few stops.',
  considered: 'Compares a small set of relevant categories.',
  exploratory: 'Browses broadly and discovers unfamiliar categories.',
  social: 'Leisure-led browsing with longer pauses.',
};

export function ScenarioPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const [paramMission, setParamMission] = useState<MissionType>('quick');
  const total = mixTotal(sc.missionMix);
  const patch = (p: Partial<typeof sc>) => store.patchScenario(sc.id, p);
  const preset = SCENARIO_PRESETS.find((p) => p.id === sc.preset)!;

  const hours = sc.duration.kind === 'custom' || sc.duration.kind === 'several' ? sc.duration.hours : DURATION_HOURS[sc.duration.kind];
  const visitors = expectedVisitors(sc.crowd.arrivalsPerHour, hours);
  // Rough trip time per mission for the Little's-law estimate: stops × mean dwell + 60 s of walking.
  const meanBaseline = project.context.categories.length ? project.context.categories.reduce((t, c) => t + dwellBaselineSec(c), 0) / project.context.categories.length : DEFAULT_DWELL_BASELINE.value;
  const tripSec = MISSION_ORDER.reduce((t, m) => {
    const d = deriveMission(sc.model, m);
    return t + (sc.missionMix[m] / 100) * ((d.targets + d.stopChance * (d.browsingLegs + 4)) * meanBaseline * d.dwellMultiplier + 60);
  }, 0);
  const concurrentEst = Math.round((sc.crowd.arrivalsPerHour / 3600) * tripSec);
  const stale = sc.layoutVersion !== project.floorPlan.layoutVersion;

  const setMix = (m: MissionType, v: number) => patch({ missionMix: { ...sc.missionMix, [m]: v }, missionMixSource: 'manual' });
  const setGlobal = (k: GlobalKey, v: ParamValue) => patch({ model: { ...sc.model, global: { ...sc.model.global, [k]: v } } });
  const setMissionParam = (k: MissionKey, v: ParamValue) => patch({ model: { ...sc.model, missions: { ...sc.model.missions, [paramMission]: { ...sc.model.missions[paramMission], [k]: v } } } });
  const derived = deriveMission(sc.model, paramMission);
  const ranges = hasRanges(sc, project.context.categories);
  const counts = { sourced: 0, assumption: 0, calibrated: 0 };
  for (const v of Object.values(sc.model.global)) counts[v.status]++;
  for (const m of MISSION_ORDER) for (const v of Object.values(sc.model.missions[m])) counts[v.status]++;

  return (
    <PageBody wide>
      <PageHeader
        title="Scenario builder"
        description="Set the shopper mix and run conditions. Presets are illustrative until validated with your data."
        actions={<Button variant="primary" onClick={() => goto('simulation')}>Continue to simulation <ArrowRight size={14} /></Button>}
      />

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Scenario list */}
        <div className="min-w-0 space-y-3 lg:col-span-3">
          <Card title="Scenarios" pad={false} actions={
            <select
              aria-label="Add scenario from preset"
              className="h-7 rounded-md border border-line-strong bg-panel px-1.5 text-[12px]"
              value=""
              onChange={(e) => { if (e.target.value) store.addScenario(e.target.value as ScenarioPreset); }}
            >
              <option value="">+ New…</option>
              {SCENARIO_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          }>
            <ul>
              {project.scenarios.map((s) => (
                <li key={s.id} className={cx('group flex items-center gap-2 px-2 py-2 last:border-0', s.id === sc.id && 'soft-inset rounded-xl')}>
                  <button className="min-w-0 flex-1 text-left" onClick={() => store.setActiveScenario(s.id)}>
                    <span className={cx('block truncate text-[13px] font-medium', s.id === sc.id && 'text-accent-ink')}>{s.name}</span>
                    <span className="block truncate text-[11px] text-mute">{SCENARIO_PRESETS.find((p) => p.id === s.preset)?.label} · {s.crowd.arrivalsPerHour}/h</span>
                  </button>
                  <button title="Duplicate" className="rounded p-1 text-faint hover:bg-sunken hover:text-ink" onClick={() => store.duplicateScenario(s.id)}><Copy size={13} /></button>
                  <button title="Delete" disabled={project.scenarios.length <= 1} className="rounded p-1 text-faint hover:bg-bad-soft hover:text-bad disabled:opacity-30" onClick={() => window.confirm(`Delete “${s.name}”?`) && store.removeScenario(s.id)}><Trash2 size={13} /></button>
                </li>
              ))}
            </ul>
          </Card>
          <details className="soft-panel-low px-3 py-2.5">
            <summary className="cursor-pointer text-[12px] font-semibold text-ink-2">Scenario comparison</summary>
            <p className="mt-2 text-[11px] leading-relaxed text-mute">Duplicate a scenario to test a variation. Matched-seed comparison will be available with Analysis.</p>
          </details>
        </div>

        <div className="min-w-0 space-y-4 lg:col-span-9">
          {/* A — context */}
          <Card title="Scenario context" subtitle="Store and layout linked to this run">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Field label="Scenario name"><Input value={sc.name} onChange={(e) => patch({ name: e.target.value })} /></Field>
              <Field label="Type">
                <Select value={sc.preset} onChange={(e) => patch({ preset: e.target.value as ScenarioPreset })}>
                  {SCENARIO_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </Select>
              </Field>
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-mute">Location</div>
                <div className="pt-1.5 text-[13px] font-medium">{project.context.mrtStation ? `${project.context.mrtStation} MRT` : <span className="text-faint">Not set</span>}</div>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-mute">Retail type · Layout</div>
                <div className="pt-1.5 text-[13px] font-medium capitalize">{project.context.retailType} · v{project.floorPlan.layoutVersion}</div>
              </div>
            </div>
            {stale && (
              <div className="mt-3">
                <Notice tone="warn" title="Layout changed since this scenario was configured">
                  Scenario was set up against layout v{sc.layoutVersion}; the current layout is v{project.floorPlan.layoutVersion}. Results should be re-run.
                  <button className="ml-2 font-medium text-accent-ink underline" onClick={() => patch({ layoutVersion: project.floorPlan.layoutVersion })}>Mark as reviewed</button>
                </Notice>
              </div>
            )}
          </Card>

          {/* B — mission mix */}
          <Card
            title="Shopper mission mix"
            subtitle="Shoppers differ by mission only: goal orientation and engagement set every behaviour below"
            actions={
              <div className="flex items-center gap-2">
                <Badge tone={MIX_SOURCE[sc.missionMixSource].tone}>{MIX_SOURCE[sc.missionMixSource].label}</Badge>
                <Badge tone={total === 100 ? 'ok' : 'bad'}>Total {total}%</Badge>
                <Button size="sm" disabled={total === 100} onClick={() => store.normaliseScenarioMix(sc.id)}>Normalise</Button>
                <Button size="sm" variant="ghost" onClick={() => patch({ missionMix: { ...preset.mix }, missionMixSource: preset.mixSource, missionMixRange: undefined })}><RotateCcw size={13} /> Reset to preset</Button>
              </div>
            }
          >
            <div className="soft-inset mb-4 flex h-7 w-full overflow-hidden rounded-xl" aria-label="Mission mix distribution">
              {MISSION_ORDER.map((m) => (
                <div key={m} title={`${MISSIONS[m].label} ${sc.missionMix[m]}%`} className="tnum flex items-center justify-center text-[11px] font-semibold text-white transition-all" style={{ width: `${total ? (sc.missionMix[m] / Math.max(total, 100)) * 100 : 0}%`, background: MISSIONS[m].color }}>
                  {sc.missionMix[m] >= 8 ? `${sc.missionMix[m]}%` : ''}
                </div>
              ))}
            </div>
            <div className="space-y-3">
              {MISSION_ORDER.map((m) => (
                <div key={m} className="grid grid-cols-12 items-center gap-3">
                  <div className="col-span-5 flex items-start gap-2.5">
                    <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: MISSIONS[m].color }} />
                    <div>
                      <div className="text-[13px] font-semibold">{MISSIONS[m].label}</div>
                      <div className="text-[11px] leading-snug text-mute">{MISSION_HINT[m]}</div>
                      {sc.missionMixRange && <div className="tnum text-[10.5px] text-faint">Range {sc.missionMixRange[m].low}–{sc.missionMixRange[m].high}%</div>}
                    </div>
                  </div>
                  <input type="range" min={0} max={100} step={1} value={sc.missionMix[m]} onChange={(e) => setMix(m, parseInt(e.target.value, 10))} className="col-span-5" aria-label={`${MISSIONS[m].label} share`} />
                  <NumberInput className="col-span-2" value={sc.missionMix[m]} min={0} max={100} step={1} decimals={0} suffix="%" onChange={(v) => setMix(m, Math.round(v))} />
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Notice tone="warn" title="Hypothesis, not data">
                {sc.missionMixSource === 'ai-suggested' && sc.aiSuggestion ? sc.aiSuggestion.mixRationale : sc.missionMixSource === 'default-fallback' ? 'AI suggestion unavailable; the survey-proxy default (32/43/14/11) is used.' : preset.rationale}{' '}
                Replace with counts of real shoppers (e.g. a short exit survey) when available.
              </Notice>
              <Notice tone="neutral" title="AI suggestion">The Store Context page can ask an AI model for a mix and category weights for your store type and location. It suggests only the mix and weights, never behaviour values, and keeps a low and high range so you can test both.</Notice>
            </div>
          </Card>

          <details>
            <summary className="soft-panel-low cursor-pointer px-3 py-2.5 text-[12px] font-semibold text-ink-2">Model and run settings <span className="font-normal text-mute">Behavioural model with sources, run inputs, timeframe and crowd</span></summary>
            <div className="mt-3 space-y-3">
          {/* C — behavioural model */}
          <Card
            title="Behavioural model"
            subtitle={<span className="flex flex-wrap items-center gap-1.5">Every value has a status and a source (docs/MODEL.md). <StatusBadge status="sourced" />{counts.sourced} <StatusBadge status="assumption" />{counts.assumption} <StatusBadge status="calibrated" />{counts.calibrated}</span>}
            actions={
              <div className="flex items-center gap-2">
                <Segmented size="sm" value={paramMission} onChange={setParamMission} options={MISSION_ORDER.map((m) => ({ value: m, label: <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label.split(' ')[0]}</span> }))} />
                <Button size="sm" variant="ghost" onClick={() => patch({ model: JSON.parse(JSON.stringify({ global: DEFAULT_GLOBAL, missions: DEFAULT_MISSION_MODEL })) })}><RotateCcw size={13} /> Defaults</Button>
              </div>
            }
          >
            <div className="soft-inset mb-3 rounded-xl px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-2">
              stop chance per pass = {sc.model.global.stopBase.value} − {sc.model.global.stopGoalSlope.value}·g · speed = {sc.model.global.baseSpeed.value}·({sc.model.global.speedIntercept.value} + {sc.model.global.speedSlope.value}·g) m/s ±{Math.round(sc.model.global.speedSpread.value * 100)}% · dwell × = {sc.model.global.dwellMultBase.value} + {sc.model.global.dwellMultSlope.value}·e<br />
              target draw ∝ category weight / path distance^λ (Huff 1963, without replacement) · browsing legs = round-half-up({sc.model.global.browsingLegsMax.value}·(1 − g))<br />
              dwell per stop = max({sc.model.global.dwellMinSec.value} s, category baseline × dwell multiplier × R), R log-uniform on [1/{sc.model.global.dwellSpread.value}, {sc.model.global.dwellSpread.value}]
            </div>
            <div className="grid grid-cols-1 gap-x-8 xl:grid-cols-2">
              <div>
                <div className="mb-1 text-[12px] font-semibold">{MISSIONS[paramMission].label}</div>
                <div className="soft-inset mb-2 grid grid-cols-2 gap-x-3 gap-y-0.5 rounded-xl px-3 py-2 text-[11px] text-ink-2 tnum">
                  <span>Stop chance per pass <b>{(derived.stopChance * 100).toFixed(1)}%</b></span>
                  <span>Walking speed <b>{derived.speed.toFixed(2)} m/s</b>{derived.groupShare > 0 && <span className="text-faint"> (group {(derived.speed * (1 - sc.model.global.groupSlowdown.value)).toFixed(2)})</span>}</span>
                  <span>Dwell multiplier <b>{derived.dwellMultiplier.toFixed(2)}×</b></span>
                  <span>Browsing legs <b>{derived.browsingLegs}</b></span>
                </div>
                <ParamHeader />
                {MISSION_KEYS.map((k) => (
                  <ParamRow key={k} spec={MISSION_SPECS[k]} value={sc.model.missions[paramMission][k]} onChange={(v) => setMissionParam(k, v)} />
                ))}
              </div>
              <div>
                <div className="mb-1 text-[12px] font-semibold">All missions</div>
                <ParamHeader />
                {GLOBAL_ORDER.map((k) => (
                  <ParamRow key={k} spec={GLOBAL_SPECS[k]} value={sc.model.global[k]} onChange={(v) => setGlobal(k, v)} />
                ))}
                <p className="mt-2 text-[11px] leading-relaxed text-mute">Category dwell baselines are set per category on the Store Context page.</p>
              </div>
            </div>
          </Card>

          <Card title="Run inputs" subtitle="Which version of the inputs a run uses, and how many replications">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <Field label="Mix and weights" hint={ranges ? 'Low / high use the ends of each range, renormalised to 100%. A range that scales every value alike cancels out after normalising.' : 'No ranges yet: get an AI suggestion or enter ranges to use low / high.'}>
                <Segmented size="sm" value={sc.inputVariant} onChange={(v) => patch({ inputVariant: v })} options={[{ value: 'low', label: 'Low', disabled: !ranges }, { value: 'base', label: 'Base' }, { value: 'high', label: 'High', disabled: !ranges }]} />
              </Field>
              <Field label="Replications (seeds)" hint="Results report the mean and range over these seeds. Differences smaller than the range are not reported.">
                <NumberInput value={sc.replications ?? DEFAULT_REPLICATIONS} min={1} max={100} step={1} decimals={0} onChange={(v) => patch({ replications: Math.max(1, Math.round(v)) })} />
              </Field>
              <div>
                <Toggle checked={sc.useFixtureAttractiveness} onChange={(v) => patch({ useFixtureAttractiveness: v })} label="Use observed fixture attractiveness" />
                <p className="mt-1 text-[11px] leading-relaxed text-mute">Off by default. When on, each fixture's multiplier (set in the Design inspector, default 1) scales its stop chance and its pull among the category's fixtures. Fill multipliers only from observed data.</p>
              </div>
            </div>
          </Card>

          {/* D — timeframe & crowd */}
          <Card title="Timeframe and crowd">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Field label="Day type">
                <Select value={sc.dayType} onChange={(e) => patch({ dayType: e.target.value as DayType })}>
                  <option value="weekday">Weekday</option><option value="weekend">Weekend</option><option value="custom">Custom</option>
                </Select>
              </Field>
              <Field label="Duration">
                <Select value={sc.duration.kind} onChange={(e) => { const k = e.target.value as DurationKind; patch({ duration: { kind: k, hours: k === 'custom' || k === 'several' ? sc.duration.hours : DURATION_HOURS[k] } }); }}>
                  <option value="hour">1 hour</option><option value="several">Several hours</option><option value="day">Full day (12 h)</option><option value="week">One week (84 h open)</option><option value="custom">Custom</option>
                </Select>
              </Field>
              <Field label="Hours" hint={sc.duration.kind === 'custom' || sc.duration.kind === 'several' ? undefined : 'Set by duration'}>
                <NumberInput value={hours} min={0.25} max={168} step={0.5} suffix="h" disabled={!(sc.duration.kind === 'custom' || sc.duration.kind === 'several')} onChange={(v) => patch({ duration: { ...sc.duration, hours: v } })} />
              </Field>
              <Field label="Crowd level">
                <Select value={sc.crowd.level} onChange={(e) => { const l = e.target.value as CrowdLevel; patch({ crowd: { level: l, arrivalsPerHour: l === 'custom' ? sc.crowd.arrivalsPerHour : CROWD_ARRIVALS[l] } }); }}>
                  <option value="low">Low</option><option value="moderate">Moderate</option><option value="high">High</option><option value="custom">Custom arrivals/h</option>
                </Select>
              </Field>
              <Field label="Arrivals per hour" hint="Illustrative: low 30 · moderate 90 · high 180">
                <NumberInput value={sc.crowd.arrivalsPerHour} min={1} max={2000} step={5} decimals={0} disabled={sc.crowd.level !== 'custom'} onChange={(v) => patch({ crowd: { ...sc.crowd, arrivalsPerHour: v } })} />
              </Field>
              <Field label="Max concurrent shoppers" hint="Store capacity cap">
                <NumberInput value={sc.maxConcurrent} min={1} max={1000} step={5} decimals={0} onChange={(v) => patch({ maxConcurrent: Math.round(v) })} />
              </Field>
              <Field label="Random seed">
                <NumberInput value={sc.seed} min={0} step={1} decimals={0} disabled={!sc.deterministic} onChange={(v) => patch({ seed: Math.round(v) })} />
              </Field>
              <div className="flex items-end pb-1.5"><Toggle checked={sc.deterministic} onChange={(v) => patch({ deterministic: v })} label="Deterministic (reproducible)" /></div>
            </div>
            <div className="soft-inset mt-4 grid grid-cols-2 gap-3 rounded-xl p-3 text-[12px] xl:grid-cols-4">
              <Metric label="Arrival rate" value={`${sc.crowd.arrivalsPerHour} / h`} note="Visitors entering per hour" />
              <Metric label="Total expected visitors" value={visitors.toLocaleString()} note={`${sc.crowd.arrivalsPerHour} × ${hours} h`} />
              <Metric label="Simulated agents" value={visitors.toLocaleString()} note="One agent per visitor" />
              <Metric label="Est. concurrent shoppers" value={`≈ ${concurrentEst}`} note={concurrentEst > sc.maxConcurrent ? `Exceeds cap of ${sc.maxConcurrent} — queueing at the door` : `Cap ${sc.maxConcurrent} · Little’s law λ·W`} warn={concurrentEst > sc.maxConcurrent} />
            </div>
          </Card>
            </div>
          </details>
        </div>
      </div>
      <div className="h-6" />
    </PageBody>
  );
}

function Metric({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-wide text-mute">{label}</div>
      <div className="tnum text-[18px] font-semibold">{value}</div>
      <div className={cx('text-[11px]', warn ? 'text-warn' : 'text-faint')}>{note}</div>
    </div>
  );
}
