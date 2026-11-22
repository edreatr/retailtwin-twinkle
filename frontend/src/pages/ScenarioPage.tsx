import { ArrowRight, Copy, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { goto } from '../components/AppShell';
import { HourlyArrivals } from '../components/HourlyArrivals';
import { InfoTip } from '../components/InfoTip';
import { AREA_PROFILES, areaOf, buildDemand, DAY_PROFILES } from '../domain/demand';
import { MissionInfo } from '../components/MissionInfo';
import { Badge, Button, Card, Field, Input, Notice, NumberInput, PageBody, PageHeader, Segmented, Select, Toggle, cx } from '../components/ui';
import {
  CROWD_ARRIVALS, DEFAULT_MISSION_PARAMS, DURATION_HOURS, MISSIONS, MISSION_ORDER, PARAM_SPECS, SCENARIO_PRESETS, mixTotal,
} from '../domain/missions';
import type { CrowdLevel, DayType, DurationKind, MissionType, ScenarioPreset } from '../domain/types';
import { selectActiveScenario, useProject } from '../store/projectStore';

const MIX_SOURCE = { 'illustrative-preset': 'Illustrative preset (hypothesis)', manual: 'Manually edited', uploaded: 'Uploaded data', 'ai-suggested': 'AI-assisted' } as const;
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
  const demand = buildDemand(sc, project.context);
  const opening = demand.opening;
  const startable = demand.adjusted && (sc.duration.kind === 'hour' || sc.duration.kind === 'several' || sc.duration.kind === 'custom');
  const peak = demand.hours.reduce((a, b) => (b.rate > a.rate ? b : a), demand.hours[0]);
  // Rough time in store per shopper (browsing + ~2 min walking), weighted by the busiest hour's mix; Little's law L = λ·W.
  const tripSec = MISSION_ORDER.reduce((s, m) => s + (peak.mix[m] / 100) * (sc.missionParams[m].categoriesMean * sc.missionParams[m].dwellMeanSec + 120), 0);
  const concurrentEst = Math.round((peak.rate / 3600) * tripSec);
  const stale = sc.layoutVersion !== project.floorPlan.layoutVersion;

  const setMix = (m: MissionType, v: number) => patch({ missionMix: { ...sc.missionMix, [m]: v }, missionMixSource: 'manual' });
  const setParam = (k: keyof typeof sc.missionParams.quick, v: number) => patch({ missionParams: { ...sc.missionParams, [paramMission]: { ...sc.missionParams[paramMission], [k]: v } } });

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
                <div className="pt-1.5 text-[13px] font-medium">
                  {project.context.mrtStation ? `${project.context.mrtStation} MRT` : <span className="text-faint">Not set</span>}
                  <span className="block text-[11px] font-normal text-mute">{AREA_PROFILES[areaOf(project.context)].label}</span>
                </div>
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

          {/* A2 — when, and how busy */}
          <Card
            title="When and how busy"
            subtitle={demand.adjusted ? `${demand.window} · ${AREA_PROFILES[demand.area].label}` : 'Flat arrivals, preset mix (location and day adjustments are off)'}
            actions={<Toggle checked={demand.adjusted} onChange={(v) => patch({ adjustForContext: v })} label="Adjust for location, day and time" />}
          >
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
              <Field label="Day type" hint={sc.duration.kind === 'week' ? 'A week runs Mon–Fri + Sat–Sun' : undefined}>
                <Select value={sc.dayType} disabled={sc.duration.kind === 'week'} onChange={(e) => patch({ dayType: e.target.value as DayType })}>
                  <option value="weekday">Weekday</option><option value="weekend">Weekend</option>
                </Select>
              </Field>
              <Field label="Duration">
                <Select value={sc.duration.kind} onChange={(e) => { const k = e.target.value as DurationKind; patch({ duration: { kind: k, hours: k === 'custom' || k === 'several' ? sc.duration.hours : DURATION_HOURS[k] } }); }}>
                  <option value="hour">1 hour</option><option value="several">Several hours</option>
                  <option value="day">{demand.adjusted ? `Full day (${opening.close - opening.open} h open)` : 'Full day (12 h)'}</option>
                  <option value="week">{demand.adjusted ? `One week (${7 * (opening.close - opening.open)} h open)` : 'One week (84 h)'}</option>
                  <option value="custom">Custom</option>
                </Select>
              </Field>
              <Field label="Starts at" hint={startable ? undefined : sc.duration.kind === 'week' || sc.duration.kind === 'day' ? 'At opening' : 'Adjustments off'}>
                <Select value={startable ? Math.min(opening.close - 1, Math.max(opening.open, sc.startHour ?? opening.open)) : opening.open} disabled={!startable} onChange={(e) => patch({ startHour: Number(e.target.value) })}>
                  {Array.from({ length: opening.close - opening.open }, (_, i) => opening.open + i).map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
                </Select>
              </Field>
              <Field label="Hours" hint={sc.duration.kind === 'custom' || sc.duration.kind === 'several' ? undefined : 'Set by duration'}>
                <NumberInput value={hours} min={1} max={168} step={1} decimals={0} suffix="h" disabled={!(sc.duration.kind === 'custom' || sc.duration.kind === 'several')} onChange={(v) => patch({ duration: { ...sc.duration, hours: Math.max(1, Math.round(v)) } })} />
              </Field>
              <Field label="Base crowd level" hint={demand.adjusted ? 'Average per open hour, before location' : 'Arrivals per hour'}>
                <Select value={sc.crowd.level} onChange={(e) => { const l = e.target.value as CrowdLevel; patch({ crowd: { level: l, arrivalsPerHour: l === 'custom' ? sc.crowd.arrivalsPerHour : CROWD_ARRIVALS[l] } }); }}>
                  <option value="low">Low (30/h)</option><option value="moderate">Moderate (90/h)</option><option value="high">High (180/h)</option><option value="custom">Custom</option>
                </Select>
                {sc.crowd.level === 'custom' && (
                  <NumberInput className="mt-1.5" value={sc.crowd.arrivalsPerHour} min={1} max={2000} step={5} decimals={0} suffix="/h" onChange={(v) => patch({ crowd: { ...sc.crowd, arrivalsPerHour: v } })} />
                )}
              </Field>
            </div>
            {demand.adjusted ? (
              <div className="mt-4">
                <div className="mb-1 text-[12px] font-medium text-ink-2">Expected shoppers arriving per hour</div>
                <HourlyArrivals demand={demand} />
                <p className="mt-1 text-[11px] leading-relaxed text-faint">
                  Base level × {AREA_PROFILES[demand.area].label.toLowerCase()} ({demand.hours.some((h) => h.dayKind === 'weekday') ? `× ${demand.volume.weekday.toFixed(2)} weekdays` : ''}{demand.hours.some((h) => h.dayKind === 'weekday') && demand.hours.some((h) => h.dayKind === 'weekend') ? ', ' : ''}{demand.hours.some((h) => h.dayKind === 'weekend') ? `× ${demand.volume.weekend.toFixed(2)} weekends` : ''}) × a typical {demand.area === 'cbd' ? 'office-district' : demand.area === 'tourist' ? 'leisure' : 'retail'} pattern through the day. Illustrative; location and opening hours are set in Store context.
                  <button className="ml-1 text-accent-ink underline" onClick={() => goto('context')}>Open Store context</button>
                </p>
              </div>
            ) : (
              <p className="mt-3 text-[12px] text-mute">Shoppers arrive at a steady {sc.crowd.arrivalsPerHour} per hour for {hours} h, with the preset mission mix. Switch adjustments on to use the store’s location, opening hours, day type and time of day.</p>
            )}
            <div className="soft-inset mt-4 grid grid-cols-2 gap-3 rounded-xl p-3 text-[12px] xl:grid-cols-4">
              <Metric label="Expected visitors" value={Math.round(demand.expectedVisitors).toLocaleString()} note={demand.adjusted ? `Over ${demand.hours.length} open hours` : `${sc.crowd.arrivalsPerHour} × ${hours} h`} />
              <Metric label="Busiest hour" value={`${Math.round(peak.rate)} / h`} note={demand.adjusted ? `${peak.dayName} ${String(peak.hour).padStart(2, '0')}:00` : 'Flat rate'} />
              <Metric label="Simulated agents" value={Math.round(demand.expectedVisitors).toLocaleString()} note="One agent per visitor" />
              <Metric label="Est. in store at peak" value={`≈ ${concurrentEst}`} note={concurrentEst > sc.maxConcurrent ? `Exceeds cap of ${sc.maxConcurrent}: queueing at the door` : `Cap ${sc.maxConcurrent} · Little’s law λ·W`} warn={concurrentEst > sc.maxConcurrent} />
            </div>
          </Card>

          {/* B — mission mix */}
          <Card
            title="Shopper mission mix"
            subtitle={MIX_SOURCE[sc.missionMixSource]}
            actions={
              <div className="flex items-center gap-2">
                <Badge tone={total === 100 ? 'ok' : 'bad'}>Total {total}%</Badge>
                <Button size="sm" disabled={total === 100} onClick={() => store.normaliseScenarioMix(sc.id)}>Normalise</Button>
                <Button size="sm" variant="ghost" onClick={() => patch({ missionMix: { ...preset.mix }, missionMixSource: 'illustrative-preset' })}><RotateCcw size={13} /> Reset to preset</Button>
              </div>
            }
          >
            {demand.adjusted && (
              <div className="mb-3 text-[12px]">
                {(['weekday', 'weekend'] as const).filter((k) => demand.mixByDay[k]).map((k) => {
                  const mix = demand.mixByDay[k]!;
                  return (
                    <div key={k} className="mb-1.5 flex items-center gap-3">
                      <span className="w-[150px] shrink-0 text-mute">
                        {demand.mixByDay.weekday && demand.mixByDay.weekend ? `${k === 'weekday' ? 'Weekdays' : 'Weekends'} here` : 'In this store, this day'}
                      </span>
                      <span className="flex h-2 min-w-0 flex-1 gap-[2px] overflow-hidden rounded-full" aria-label={`Adjusted mix: ${MISSION_ORDER.map((m) => `${MISSIONS[m].label} ${mix[m]}%`).join(', ')}`}>
                        {MISSION_ORDER.map((m) => <span key={m} style={{ width: `${mix[m]}%`, background: MISSIONS[m].color }} />)}
                      </span>
                      <span className="tnum shrink-0 text-ink-2">{MISSION_ORDER.map((m) => mix[m]).join(' / ')}</span>
                      <InfoTip label="How location and day change the mix" width={320}>
                        <span className="block text-[12px] leading-snug">
                          <span className="mb-1 block font-semibold text-ink">Adjusted for {AREA_PROFILES[demand.area].label.toLowerCase()} on {k === 'weekday' ? 'a weekday' : 'a weekend day'}</span>
                          <span className="mb-1.5 block text-mute">Simulated shoppers use this mix; the sliders below set the starting mix it is adjusted from.</span>
                          <span className="mb-1.5 block text-ink-2">{AREA_PROFILES[demand.area].justification}</span>
                          <span className="block text-ink-2">{DAY_PROFILES[k].justification}</span>
                          <span className="mt-1.5 block text-[11px] text-faint">Illustrative assumptions. Switch off “Adjust for location, day and time” above to use the mix exactly as set.</span>
                        </span>
                      </InfoTip>
                    </div>
                  );
                })}
                <div className="text-[11px] text-faint">Order: Quick / Considered / Exploratory / Social. The bar and sliders below are the starting mix.</div>
              </div>
            )}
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
                      <div className="flex items-center gap-1 text-[13px] font-semibold">
                        {MISSIONS[m].label}
                        <InfoTip label={`About ${MISSIONS[m].label} shoppers`}>
                          <MissionInfo mission={m} params={sc.missionParams[m]} />
                        </InfoTip>
                      </div>
                      <div className="text-[11px] leading-snug text-mute">{MISSION_HINT[m]}</div>
                    </div>
                  </div>
                  <input type="range" min={0} max={100} step={1} value={sc.missionMix[m]} onChange={(e) => setMix(m, parseInt(e.target.value, 10))} className="col-span-5" aria-label={`${MISSIONS[m].label} share`} />
                  <NumberInput className="col-span-2" value={sc.missionMix[m]} min={0} max={100} step={1} decimals={0} suffix="%" onChange={(v) => setMix(m, Math.round(v))} />
                </div>
              ))}
            </div>
            <div className="mt-4">
              <Notice tone="warn" title="Hypothesis, not data">{preset.rationale} Replace with survey, footfall or historical shopper data when available.</Notice>
            </div>
          </Card>

          <details>
            <summary className="soft-panel-low cursor-pointer px-3 py-2.5 text-[12px] font-semibold text-ink-2">Advanced settings <span className="font-normal text-mute">Behavior, timeframe and crowd</span></summary>
            <div className="mt-3 space-y-3">
          {/* C — behavioural parameters */}
          <Card
            title="Behavioural parameters"
            subtitle="Initial model — illustrative starting values to be calibrated with real data"
            actions={
              <div className="flex items-center gap-2">
                <Segmented size="sm" value={paramMission} onChange={setParamMission} options={MISSION_ORDER.map((m) => ({ value: m, label: <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label.split(' ')[0]}</span> }))} />
                <Button size="sm" variant="ghost" onClick={() => patch({ missionParams: { ...sc.missionParams, [paramMission]: { ...DEFAULT_MISSION_PARAMS[paramMission] } } })}><RotateCcw size={13} /> Defaults</Button>
              </div>
            }
          >
            <div className="soft-inset mb-3 rounded-xl px-3 py-2 font-mono text-[11.5px] leading-relaxed text-ink-2">
              U(i,c) = α·Attractiveness(c) + β·Preference(i,c) − γ·TravelCost(i,c) + δ·Discovery(i,c) − η·Congestion(i,c)<br />
              P(c) = softmax over accessible categories · parameters below are per mission (m = {MISSIONS[paramMission].label})
            </div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-3">
              {PARAM_SPECS.map((p) => (
                <div key={p.key} title={p.help}>
                  <div className="mb-1 flex items-center justify-between text-[12px]">
                    <span className="font-medium text-ink-2">{p.label}</span>
                    <span className="tnum text-mute">{sc.missionParams[paramMission][p.key]}{p.unit ? ` ${p.unit}` : ''}</span>
                  </div>
                  <input type="range" className="w-full" min={p.min} max={p.max} step={p.step} value={sc.missionParams[paramMission][p.key]} onChange={(e) => setParam(p.key, parseFloat(e.target.value))} />
                  <div className="text-[10.5px] text-faint">{p.help}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* D — capacity and reproducibility */}
          <Card title="Capacity and reproducibility">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Field label="Max concurrent shoppers" hint="Store capacity cap; more arrivals wait at the door">
                <NumberInput value={sc.maxConcurrent} min={1} max={1000} step={5} decimals={0} onChange={(v) => patch({ maxConcurrent: Math.round(v) })} />
              </Field>
              <Field label="Random seed">
                <NumberInput value={sc.seed} min={0} step={1} decimals={0} disabled={!sc.deterministic} onChange={(v) => patch({ seed: Math.round(v) })} />
              </Field>
              <div className="col-span-2 flex items-end pb-1.5"><Toggle checked={sc.deterministic} onChange={(v) => patch({ deterministic: v })} label="Deterministic (reproducible)" /></div>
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
