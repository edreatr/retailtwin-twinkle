import { ArrowLeft, ArrowRight, Bot, ChevronDown, Copy, Loader2, Minus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { suggestMix } from '../api/contextApi';
import { goto } from '../components/AppShell';
import { InfoTip } from '../components/InfoTip';
import { MissionInfo } from '../components/MissionInfo';
import { ParamHeader, ParamRow, StatusBadge } from '../components/ParamTable';
import { Badge, Button, Card, Field, Notice, NumberInput, PageBody, PageHeader, Segmented, Select, Swatch, Toggle, cx } from '../components/ui';
import { RETAIL_TYPES, weightsTotal } from '../domain/categories';
import { AREA_ORDER, AREA_PROFILES, areaForStation, areaOf, buildDemand, DAY_PROFILES, DEFAULT_OPENING, openingOf } from '../domain/demand';
import { DEFAULT_REPLICATIONS, MISSIONS, MISSION_ORDER, SCENARIO_PRESETS, mixTotal } from '../domain/missions';
import { DEFAULT_DWELL_BASELINE, DEFAULT_GLOBAL, DEFAULT_MISSION_MODEL, GLOBAL_SPECS, MISSION_SPECS, deriveMission, type GlobalKey, type MissionKey, type ParamValue } from '../domain/model';
import type { AreaType, DayType, MissionType, MixSuggestion, RetailType, Scenario, ScenarioPreset } from '../domain/types';
import { dwellBaselineSec, hasRanges } from '../sim/inputs';
import { selectActiveScenario, useProject } from '../store/projectStore';
import { CategoryEditor, StationPicker } from './ContextPage';

const GLOBAL_ORDER: GlobalKey[] = ['baseSpeed', 'speedIntercept', 'speedSlope', 'speedSpread', 'groupSlowdown', 'stopBase', 'stopGoalSlope', 'dwellMultBase', 'dwellMultSlope', 'dwellMinSec', 'dwellSpread', 'browsingLegsMax', 'offPathCost'];
const MISSION_KEYS: MissionKey[] = ['goal', 'engagement', 'decay', 'tolerance', 'targets', 'groupShare'];
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Range given to a built-in scenario's mix: ± this many points around each share (an assumption, shown as such). */
const PRESET_RANGE_PTS = 10;

/** The scenario cards in column 1: a built-in mix (lookup table) and the day it stands for. */
const CONTEXT_CARDS: { key: string; label: string; sub: string; preset: ScenarioPreset; dayType?: DayType; startHour?: number }[] = [
  { key: 'weekday', label: 'Typical weekday', sub: 'Errands and lunch-hour trips', preset: 'normal', dayType: 'weekday' },
  { key: 'weekend', label: 'Weekend afternoon', sub: 'More time, more groups', preset: 'normal', dayType: 'weekend', startHour: 14 },
  { key: 'festive', label: 'Pre-Chinese New Year weekend', sub: 'Gift buying, family groups', preset: 'festive', dayType: 'weekend' },
  { key: 'collab', label: 'Nearby K-pop event', sub: 'Fan crowd before and after the show', preset: 'collab', dayType: 'weekend', startHour: 17 },
  { key: 'promo', label: '11.11 sale day', sub: 'Deal hunters and list shoppers', preset: 'promo', dayType: 'weekday' },
  { key: 'custom', label: 'Custom scenario', sub: 'Describe it; the AI suggests a mix', preset: 'custom' },
];
const cardOf = (sc: Scenario) =>
  CONTEXT_CARDS.find((c) => c.preset === sc.preset && (!c.dayType || c.dayType === sc.dayType)) ?? CONTEXT_CARDS.find((c) => c.preset === sc.preset)!;

/** Short plain-language picture of each mission, for the behaviour quadrant. */
const MISSION_PICTURE: Record<MissionType, string> = {
  quick: 'In, grab, out',
  considered: 'Goes to a few categories, stays to compare and test',
  exploratory: 'Covers the store, many short stops',
  social: 'Drifts between nearby zones, lingers',
};

export function ScenarioPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const preset = SCENARIO_PRESETS.find((p) => p.id === sc.preset)!;
  const card = cardOf(sc);
  const stale = sc.layoutVersion !== project.floorPlan.layoutVersion;

  const chooseCard = (c: (typeof CONTEXT_CARDS)[number]) => {
    const def = SCENARIO_PRESETS.find((p) => p.id === c.preset)!;
    const range = Object.fromEntries(
      MISSION_ORDER.map((m) => [m, { low: Math.max(0, def.mix[m] - PRESET_RANGE_PTS), high: Math.min(100, def.mix[m] + PRESET_RANGE_PTS) }]),
    ) as Scenario['missionMixRange'];
    patch({
      preset: c.preset, name: c.label, missionMix: { ...def.mix }, missionMixSource: def.mixSource, missionMixRange: c.preset === 'custom' ? undefined : range,
      dayType: c.dayType ?? sc.dayType, ...(c.startHour !== undefined && { startHour: c.startHour }),
      notes: c.preset === 'custom' ? '' : def.rationale, aiSuggestion: null, inputVariant: 'base',
    });
  };

  return (
    <PageBody wide>
      <PageHeader
        title="Scenario"
        description="Set the store, pick a context, the time frame and the crowd. TwinKle suggests a mission mix with its reasoning; you approve or edit it before running."
        actions={
          <div className="flex gap-2">
            <Button onClick={() => goto('editor')}><ArrowLeft size={14} /> Floorplan</Button>
            <Button variant="primary" onClick={() => goto('simulation')}>Start simulation <ArrowRight size={14} /></Button>
          </div>
        }
      />

      <ScenarioBar />
      <ContextStrip />
      {stale && (
        <div className="mb-4">
          <Notice tone="warn" title="Layout changed since this scenario was configured">
            Set up against layout v{sc.layoutVersion}; the current layout is v{project.floorPlan.layoutVersion}. Results should be re-run.
            <button className="ml-2 font-medium text-accent-ink underline" onClick={() => patch({ layoutVersion: project.floorPlan.layoutVersion })}>Mark as reviewed</button>
          </Notice>
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 1 — context */}
        <Card className="min-w-0 lg:col-span-3" title={<Step n={1} label="Context" />}>
          <div className="space-y-2">
            {CONTEXT_CARDS.map((c) => {
              const on = c.key === card.key;
              return (
                <button
                  key={c.key}
                  onClick={() => !on && chooseCard(c)}
                  aria-pressed={on}
                  className={cx('block w-full rounded-xl px-3.5 py-2.5 text-left transition-colors', on ? 'bg-ink text-white' : 'soft-panel-low hover:bg-sunken')}
                >
                  <span className="block text-[13px] font-semibold">{c.label}</span>
                  <span className={cx('block text-[11.5px] leading-snug', on ? 'text-white/75' : 'text-mute')}>{c.sub}</span>
                </button>
              );
            })}
          </div>
        </Card>

        {/* 2 — time frame and crowd */}
        <TimeFrame />

        {/* 3 — mission mix */}
        <MissionMix cardLabel={card.label} presetWhy={preset.why} presetRationale={preset.rationale} />
      </div>

      <HowMissionsBehave />

      <details className="mt-4">
        <summary className="soft-panel-low cursor-pointer rounded-xl px-3 py-2.5 text-[12px] font-semibold text-ink-2">Model and run settings <span className="font-normal text-mute">Every behaviour parameter with its source, run inputs, capacity and seeds</span></summary>
        <ModelSettings />
      </details>
      <div className="h-6" />
    </PageBody>
  );
}

function Step({ n, label }: { n: number; label: string }) {
  return <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-2">{n} · {label}</span>;
}

/* ------------------------------------------------------------------ */
/* Scenario selector and store context strip                           */
/* ------------------------------------------------------------------ */

function ScenarioBar() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
      <span className="text-mute">Scenario</span>
      <div className="w-[260px] max-w-full">
        <Select aria-label="Active scenario" value={sc.id} onChange={(e) => store.setActiveScenario(e.target.value)}>
          {project.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </div>
      <Button size="sm" variant="ghost" title="Duplicate this scenario to test a variation" onClick={() => store.duplicateScenario(sc.id)}><Copy size={13} /> Duplicate</Button>
      <Button size="sm" variant="ghost" title="New scenario" onClick={() => store.addScenario('normal')}><Plus size={13} /> New</Button>
      <Button size="sm" variant="ghost" disabled={project.scenarios.length <= 1} onClick={() => window.confirm(`Delete “${sc.name}”?`) && store.removeScenario(sc.id)}><Trash2 size={13} /> Delete</Button>
    </div>
  );
}

/** The store's context in a few lines: location, area, opening hours, store type and categories. */
function ContextStrip() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const store = useProject.getState();
  const [editing, setEditing] = useState(false);
  const area = areaOf(ctx);
  const opening = openingOf(ctx);
  const total = weightsTotal(ctx.categories);
  const balanced = Math.abs(total - 100) < 0.05;
  const hours = Array.from({ length: 25 }, (_, h) => h);

  return (
    <Card className="mb-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1.2fr_1.2fr_1fr_1.2fr]">
        <Field label="Location (nearest MRT)">
          <StationPicker />
        </Field>
        <div>
          {/* Not a <label>: the info tip is its own control. */}
          <span className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-mute">
            Area type
            <InfoTip label="Why this area type" width={320}><span className="block text-[12px] normal-case leading-snug tracking-normal text-ink-2">{AREA_PROFILES[area].justification}<span className="mt-1.5 block text-[11px] text-faint">Illustrative assumption. It sets how many shoppers come, when, and tilts the mix.</span></span></InfoTip>
          </span>
          <Select aria-label="Area type" value={ctx.areaType ?? ''} onChange={(e) => store.patchContext({ areaType: (e.target.value || null) as AreaType | null })}>
            <option value="">Detected: {AREA_PROFILES[areaForStation(ctx.mrtStation)].label}</option>
            {AREA_ORDER.map((a) => <option key={a} value={a}>{AREA_PROFILES[a].label}</option>)}
          </Select>
        </div>
        <Field label="Opening hours">
          <div className="flex items-center gap-1.5">
            <Select aria-label="Opens" value={opening.open} onChange={(e) => store.patchContext({ openingHours: { open: Number(e.target.value), close: Math.max(Number(e.target.value) + 1, opening.close) } })}>
              {hours.slice(0, 24).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select>
            <span className="text-mute">–</span>
            <Select aria-label="Closes" value={opening.close} onChange={(e) => store.patchContext({ openingHours: { open: Math.min(opening.open, Number(e.target.value) - 1), close: Number(e.target.value) } })}>
              {hours.slice(1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select>
          </div>
        </Field>
        <Field label="Store type">
          <Select
            value={ctx.retailType}
            onChange={(e) => {
              const t = e.target.value as RetailType;
              if (ctx.weightSource !== 'illustrative-default' && !window.confirm('Replace your current categories and weights with the built-in ones for this store type?')) return;
              store.setRetailType(t);
            }}
          >
            {RETAIL_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-3 text-[12px]">
        <span className="text-mute">Categories</span>
        {ctx.categories.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5 text-ink-2"><Swatch color={c.color} /> {c.name} <span className="tnum text-mute">{c.weight}%</span></span>
        ))}
        {!balanced && <Badge tone="bad">Total {total}%</Badge>}
        <button className="ml-auto flex items-center gap-1 font-medium text-accent-ink hover:underline" onClick={() => setEditing(!editing)} aria-expanded={editing}>
          {editing ? 'Hide category editor' : 'Edit categories and weights'} <ChevronDown size={13} className={cx('transition-transform', editing && 'rotate-180')} />
        </button>
      </div>
      {(ctx.openingHours?.open ?? DEFAULT_OPENING.open) >= (ctx.openingHours?.close ?? DEFAULT_OPENING.close) && <p className="mt-2 text-[11px] text-bad">Opening hours must close after they open.</p>}
      {editing && (
        <div className="mt-4">
          <CategoryEditor />
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* 2 — time frame and crowd                                            */
/* ------------------------------------------------------------------ */

function TimeFrame() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const demand = buildDemand(sc, project.context);
  const opening = demand.opening;
  // The day's curve (for the chart), whatever the run window is.
  const day = buildDemand({ ...sc, duration: { kind: 'day', hours: 12 } }, project.context);
  const kind = sc.duration.kind === 'week' ? 'week' : sc.duration.kind === 'day' ? 'day' : sc.duration.kind === 'hour' ? 'hour' : 'custom';
  const start = Math.min(opening.close - 1, Math.max(opening.open, sc.startHour ?? opening.open));
  const runHours = new Set(kind === 'hour' ? [start] : kind === 'custom' ? Array.from({ length: Math.round(sc.duration.hours) }, (_, i) => start + i) : day.hours.map((h) => h.hour));
  const max = Math.max(1, ...day.hours.map((h) => h.rate));
  const peak = demand.hours.reduce((a, b) => (b.rate > a.rate ? b : a), demand.hours[0]);
  const meanBaseline = project.context.categories.length ? project.context.categories.reduce((t, c) => t + dwellBaselineSec(c), 0) / project.context.categories.length : DEFAULT_DWELL_BASELINE.value;
  const tripSec = MISSION_ORDER.reduce((t, m) => {
    const d = deriveMission(sc.model, m);
    return t + (peak.mix[m] / 100) * ((d.targets + d.stopChance * (d.browsingLegs + 4)) * meanBaseline * d.dwellMultiplier + 60);
  }, 0);
  const inStoreAtPeak = Math.round((peak.rate / 3600) * tripSec);
  const reps = sc.replications ?? DEFAULT_REPLICATIONS;
  const setKind = (k: 'week' | 'day' | 'hour') => patch({ duration: { kind: k, hours: k === 'week' ? 84 : k === 'day' ? 12 : 1 } });
  const setRate = (v: number) => patch({ crowd: { level: 'custom', arrivalsPerHour: Math.max(1, Math.round(v)) } });

  const explain = {
    week: 'Every open hour from Monday to Sunday: weekdays and the weekend follow their own arrival curves.',
    day: `One full ${sc.dayType === 'weekend' ? 'weekend day' : 'weekday'}, from opening to closing.`,
    hour: 'The selected hour only. Pick the hour in the arrival curve below.',
    custom: `${sc.duration.hours} hours starting at ${hh(start)}.`,
  }[kind];

  return (
    <Card className="min-w-0 lg:col-span-5" title={<Step n={2} label="Time frame and crowd" />}>
      <Segmented
        block
        value={kind === 'custom' ? 'hour' : kind}
        onChange={(v) => setKind(v)}
        options={[{ value: 'week', label: 'Typical week' }, { value: 'day', label: 'One day' }, { value: 'hour', label: 'Peak window' }]}
      />
      <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">{explain}</p>

      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink">Arrival curve · {sc.dayType === 'weekend' ? 'Weekend' : 'Weekday'}</span>
        <span className="flex items-center gap-2 text-[11px] text-mute">
          {kind === 'hour' ? 'Select the hour to simulate' : null}
          <Segmented size="sm" value={sc.dayType === 'weekend' ? 'weekend' : 'weekday'} onChange={(v) => patch({ dayType: v })} options={[{ value: 'weekday', label: 'Weekday', disabled: kind === 'week' }, { value: 'weekend', label: 'Weekend', disabled: kind === 'week' }]} />
        </span>
      </div>
      <div className="mt-3 flex h-[132px] items-end gap-1.5 border-b border-line pb-0" role="group" aria-label="Expected arrivals per hour">
        {day.hours.map((h) => {
          const on = runHours.has(h.hour);
          const pick = kind === 'hour' || kind === 'custom';
          return (
            <button
              key={h.hour}
              disabled={!pick}
              onClick={() => patch({ startHour: h.hour, ...(kind === 'custom' ? {} : { duration: { kind: 'hour', hours: 1 } }) })}
              title={`${hh(h.hour)}–${hh(h.hour + 1)}: about ${Math.round(h.rate)} arrivals`}
              aria-pressed={on}
              className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end disabled:cursor-default"
            >
              <span
                className={cx('w-full rounded-t-[4px] transition-colors', on && kind !== 'day' && kind !== 'week' ? 'bg-accent-ink' : on ? 'bg-accent/70' : 'bg-line-strong/70', pick && 'group-hover:bg-accent')}
                style={{ height: `${Math.max(4, (h.rate / max) * 112)}px` }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1.5">
        {day.hours.map((h) => (
          <span key={h.hour} className={cx('tnum min-w-0 flex-1 text-center text-[10.5px]', runHours.has(h.hour) && kind === 'hour' ? 'font-semibold text-accent-ink' : 'text-mute')}>{h.hour}</span>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-faint">
        <span>{demand.adjusted ? `${AREA_PROFILES[demand.area].label}: illustrative curve` : 'Flat arrivals (location and day adjustments off)'}</span>
        <Toggle checked={demand.adjusted} onChange={(v) => patch({ adjustForContext: v })} label="Adjust for location, day and time" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="soft-inset rounded-xl p-3">
          <div className="text-[12px] text-mute">{demand.adjusted ? 'Average arrivals per open hour' : 'Arrivals per hour'}</div>
          <div className="mt-2 flex items-center gap-2">
            <Button aria-label="Fewer arrivals" onClick={() => setRate(sc.crowd.arrivalsPerHour - 10)}><Minus size={14} /></Button>
            <NumberInput className="w-24 [&_input]:text-center [&_input]:text-[18px] [&_input]:font-semibold" value={sc.crowd.arrivalsPerHour} min={1} max={2000} step={10} decimals={0} onChange={setRate} />
            <Button aria-label="More arrivals" onClick={() => setRate(sc.crowd.arrivalsPerHour + 10)}><Plus size={14} /></Button>
          </div>
          <div className="mt-2"><Badge tone="accent">Scenario input, not a forecast</Badge></div>
        </div>
        <div className="soft-inset rounded-xl p-3 text-[12px]">
          <div className="text-mute">This run</div>
          <div className="tnum mt-1 text-[17px] font-semibold text-ink">{kind === 'hour' ? `${hh(start)}–${hh(start + 1)}` : demand.window}</div>
          <div className="mt-1 leading-relaxed text-ink-2">
            ≈ {Math.round(demand.expectedVisitors).toLocaleString()} arrivals · {reps} seeds · same seeds for every layout
          </div>
          <div className={cx('mt-1 text-[11px]', inStoreAtPeak > sc.maxConcurrent ? 'text-warn' : 'text-faint')}>
            ≈ {inStoreAtPeak} in store at the busiest hour{inStoreAtPeak > sc.maxConcurrent ? ` (over the cap of ${sc.maxConcurrent}: queues at the door)` : ` · cap ${sc.maxConcurrent}`}
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* 3 — mission mix                                                     */
/* ------------------------------------------------------------------ */

function MissionMix({ cardLabel, presetWhy, presetRationale }: { cardLabel: string; presetWhy: Record<MissionType, string>; presetRationale: string }) {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const total = mixTotal(sc.missionMix);
  const demand = buildDemand(sc, project.context);
  const ranges = hasRanges(sc, project.context.categories);
  const setMix = (m: MissionType, v: number) => patch({ missionMix: { ...sc.missionMix, [m]: v }, missionMixSource: 'manual' });
  const meanBaseline = project.context.categories.length ? project.context.categories.reduce((t, c) => t + dwellBaselineSec(c), 0) / project.context.categories.length : DEFAULT_DWELL_BASELINE.value;
  const adjusted = demand.adjusted ? (demand.mixByDay[sc.dayType === 'weekend' ? 'weekend' : 'weekday'] ?? Object.values(demand.mixByDay)[0]) : null;
  const custom = sc.preset === 'custom';

  return (
    <Card
      className="min-w-0 lg:col-span-4"
      title={<Step n={3} label="Mission mix" />}
      actions={<span className="text-[11.5px] text-mute">{sc.missionMixSource === 'ai-suggested' ? 'AI-suggested' : sc.missionMixSource === 'manual' ? 'Edited by you' : `Suggested for ${cardLabel}`}</span>}
    >
      <div className="space-y-3.5">
        {MISSION_ORDER.map((m) => (
          <div key={m}>
            <div className="flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-2 font-semibold text-ink">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />
                {MISSIONS[m].label}
                <InfoTip label={`About ${MISSIONS[m].label} shoppers`}><MissionInfo mission={m} model={sc.model} baselineSec={meanBaseline} /></InfoTip>
              </span>
              <span className="tnum font-semibold">{sc.missionMix[m]}%</span>
            </div>
            <input type="range" min={0} max={100} step={1} value={sc.missionMix[m]} onChange={(e) => setMix(m, parseInt(e.target.value, 10))} className="mt-1.5 w-full" style={{ accentColor: MISSIONS[m].color }} aria-label={`${MISSIONS[m].label} share`} />
            <div className="text-[11px] leading-snug text-mute">
              {sc.missionMixRange && <span className="tnum">Suggested range {sc.missionMixRange[m].low}–{sc.missionMixRange[m].high}% · </span>}
              {sc.missionMixSource === 'ai-suggested' ? 'AI-suggested for this scenario' : sc.missionMixSource === 'manual' ? 'Edited by you' : presetWhy[m]}
            </div>
          </div>
        ))}
      </div>
      {total !== 100 && (
        <div className="mt-3 flex items-center gap-2 text-[12px]">
          <Badge tone="bad">Total {total}%</Badge>
          <Button size="sm" onClick={() => store.normaliseScenarioMix(sc.id)}>Normalise to 100%</Button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
        <span className="text-mute">Test the mix at</span>
        <Segmented size="sm" value={sc.inputVariant} onChange={(v) => patch({ inputVariant: v })} options={[{ value: 'low', label: 'Low end', disabled: !ranges }, { value: 'base', label: 'Suggested' }, { value: 'high', label: 'High end', disabled: !ranges }]} />
        {sc.missionMixSource === 'manual' && !custom && (
          <Button size="sm" variant="ghost" onClick={() => patch({ missionMix: { ...SCENARIO_PRESETS.find((p) => p.id === sc.preset)!.mix }, missionMixSource: SCENARIO_PRESETS.find((p) => p.id === sc.preset)!.mixSource })}><RotateCcw size={12} /> Reset</Button>
        )}
      </div>

      {adjusted && (
        <div className="mt-3 text-[11.5px] text-mute">
          <span className="flex items-center gap-1">
            In this store on a {sc.dayType === 'weekend' ? 'weekend day' : 'weekday'}: <span className="tnum text-ink-2">{MISSION_ORDER.map((m) => `${adjusted[m]}%`).join(' / ')}</span>
            <InfoTip label="How location and day change the mix" width={320}>
              <span className="block text-[12px] leading-snug">
                <span className="mb-1.5 block text-ink-2">{AREA_PROFILES[demand.area].justification}</span>
                <span className="block text-ink-2">{DAY_PROFILES[sc.dayType === 'weekend' ? 'weekend' : 'weekday'].justification}</span>
                <span className="mt-1.5 block text-[11px] text-faint">Order: Quick / Considered / Exploratory / Social. Simulated shoppers use this mix; the sliders set the starting mix.</span>
              </span>
            </InfoTip>
          </span>
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3">
        <div className="mb-2 text-[13px] font-semibold text-ink">Why this mix</div>
        {custom ? (
          <CustomMixPanel scenarioId={sc.id} />
        ) : (
          <div className="space-y-2.5 text-[12.5px] leading-relaxed text-ink-2">
            <p><Badge tone="warn">Assumption</Badge><span className="mt-1 block">{presetRationale}</span></p>
            {sc.missionMixRange && <p><Badge tone="warn">Assumption</Badge><span className="mt-1 block">Suggested ranges are ± {PRESET_RANGE_PTS} points around each share.</span></p>}
            <p><Badge tone="warn">Assumption</Badge><span className="mt-1 block">Starting mix only. Replace with an intercept survey asking what shoppers came in for.</span></p>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Custom scenario: describe it, and the AI suggests a mix (location is applied separately by the area table). */
function CustomMixPanel({ scenarioId }: { scenarioId: string }) {
  const project = useProject((s) => s.project);
  const sc = project.scenarios.find((x) => x.id === scenarioId)!;
  const store = useProject.getState();
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<MixSuggestion | null>(null);
  const storeType = RETAIL_TYPES.find((t) => t.id === project.context.retailType)?.label ?? project.context.retailType;
  const description = sc.notes ?? '';
  const ask = async () => {
    setAsking(true);
    setDraft(null);
    try {
      setDraft(await suggestMix({ storeType, scenarioName: sc.name, description, dayType: sc.dayType }));
    } finally {
      setAsking(false);
    }
  };
  return (
    <div className="space-y-3">
      <Field label="Describe this scenario" hint="What is happening, and who is likely to come? The AI suggests a mix from this. Location is applied separately, so it is counted once.">
        <textarea
          className="soft-inset w-full rounded-lg px-2 py-1.5 text-[12px] leading-relaxed"
          rows={3}
          value={description}
          placeholder="e.g. Weekend pop-up with a K-pop idol signing; long queue expected at the entrance."
          onChange={(e) => store.patchScenario(sc.id, { notes: e.target.value })}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" onClick={ask} disabled={asking || description.trim().length < 3}>
          {asking ? <><Loader2 size={13} className="animate-spin" /> Asking…</> : <><Bot size={13} /> Suggest mix</>}
        </Button>
      </div>
      {sc.aiSuggestion && !draft && (
        <p className="text-[12px] leading-relaxed text-ink-2">
          <Badge tone={sc.aiSuggestion.status === 'ai-suggested' ? 'accent' : 'warn'}>{sc.aiSuggestion.status === 'ai-suggested' ? 'AI-suggested' : 'Default mix'}</Badge>
          <span className="mt-1 block">{sc.aiSuggestion.rationale}</span>
        </p>
      )}
      {draft && (
        <div className="space-y-2">
          {draft.status === 'default-fallback' ? (
            <Notice tone="warn" title="AI unavailable — default mix">{draft.error}</Notice>
          ) : (
            <Notice tone="neutral" title={`Suggested by ${draft.model}`}>{draft.rationale} An editable hypothesis, not data.</Notice>
          )}
          <table className="w-full text-[12px]">
            <thead><tr className="text-left text-[10.5px] uppercase text-faint"><th className="py-1">Mission</th><th className="text-right">Share</th><th className="text-right">Range</th></tr></thead>
            <tbody className="tnum">
              {MISSION_ORDER.map((m) => (
                <tr key={m} className="border-t border-line"><td className="py-1 font-sans"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label}</td><td className="text-right">{draft.missionMix[m].base}%</td><td className="text-right text-mute">{draft.missionMix[m].low}–{draft.missionMix[m].high}%</td></tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Discard</Button>
            <Button size="sm" variant="primary" onClick={() => { store.applyMixSuggestion(sc.id, draft); setDraft(null); }}>Apply mix</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* How missions drive behaviour                                        */
/* ------------------------------------------------------------------ */

function HowMissionsBehave() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const counts = { sourced: 0, assumption: 0, calibrated: 0 };
  for (const m of MISSION_ORDER) for (const v of Object.values(sc.model.missions[m])) counts[v.status]++;
  for (const v of Object.values(sc.model.global)) counts[v.status]++;
  const allAssumed = counts.sourced === 0 && counts.calibrated === 0;
  const quad: [MissionType, MissionType][] = [['quick', 'considered'], ['exploratory', 'social']];

  return (
    <Card
      className="mt-4"
      title={<span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-2">How missions drive behaviour</span>}
      actions={allAssumed ? <Badge tone="warn">All values are assumptions</Badge> : <span className="flex items-center gap-1.5 text-[11px]"><StatusBadge status="sourced" />{counts.sourced} <StatusBadge status="assumption" />{counts.assumption} <StatusBadge status="calibrated" />{counts.calibrated}</span>}
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div className="grid grid-cols-[auto_1fr_1fr] gap-2 text-[12px]">
          <span />
          <span className="pb-1 text-center font-medium text-ink-2">Low engagement per stop</span>
          <span className="pb-1 text-center font-medium text-ink-2">High engagement per stop</span>
          {quad.map(([a, b], row) => (
            <div key={row} className="contents">
              <span className="flex items-center pr-2 font-medium text-ink-2">{row === 0 ? 'Goal-directed' : 'Browsing'}</span>
              {[a, b].map((m) => (
                <div key={m} className="soft-panel-low min-h-[96px] rounded-xl border-t-[3px] p-3" style={{ borderTopColor: MISSIONS[m].color }}>
                  <div className="text-[13px] font-semibold text-ink">{MISSIONS[m].label}</div>
                  <div className="mt-1 text-[12px] leading-snug text-mute">{MISSION_PICTURE[m]}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="min-w-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-[12.5px]">
              <thead>
                <tr className="text-left align-bottom text-[11.5px] font-medium text-ink-2">
                  <th className="py-2 font-medium">Mission</th>
                  <th className="font-medium">Goal</th>
                  <th className="font-medium">Engage</th>
                  <th className="font-medium">Stop chance on pass</th>
                  <th className="font-medium">Speed m/s</th>
                  <th className="font-medium">Dwell</th>
                  <th className="font-medium">Browse legs</th>
                  <th className="font-medium">Distance decay</th>
                  <th className="font-medium">Crowd tolerance</th>
                </tr>
              </thead>
              <tbody className="tnum">
                {MISSION_ORDER.map((m) => {
                  const d = deriveMission(sc.model, m);
                  const mp = sc.model.missions[m];
                  return (
                    <tr key={m} className="border-t border-line">
                      <td className="py-2.5 font-sans font-semibold" style={{ color: MISSIONS[m].color }}><Swatch color={MISSIONS[m].color} /> <span className="ml-1 text-ink">{MISSIONS[m].label}</span></td>
                      <td>{mp.goal.value.toFixed(2)}</td>
                      <td>{mp.engagement.value.toFixed(2)}</td>
                      <td>{d.stopChance.toFixed(2)}</td>
                      <td>{d.speed.toFixed(2)}</td>
                      <td>× {d.dwellMultiplier.toFixed(2)}</td>
                      <td>{d.browsingLegs}</td>
                      <td>{d.decay.toFixed(2)}</td>
                      <td>{d.tolerance}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-mute">
            Each mission is two scores. Goal-directedness sets stop chance, speed and browsing legs; engagement sets dwell. Distance decay and crowd tolerance are set per mission. Edit any value, with its source and status, under Model and run settings.
          </p>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Model and run settings (collapsed)                                   */
/* ------------------------------------------------------------------ */

function ModelSettings() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const [paramMission, setParamMission] = useState<MissionType>('quick');
  const setGlobal = (k: GlobalKey, v: ParamValue) => patch({ model: { ...sc.model, global: { ...sc.model.global, [k]: v } } });
  const setMissionParam = (k: MissionKey, v: ParamValue) => patch({ model: { ...sc.model, missions: { ...sc.model.missions, [paramMission]: { ...sc.model.missions[paramMission], [k]: v } } } });
  const derived = deriveMission(sc.model, paramMission);
  const counts = { sourced: 0, assumption: 0, calibrated: 0 };
  for (const v of Object.values(sc.model.global)) counts[v.status]++;
  for (const m of MISSION_ORDER) for (const v of Object.values(sc.model.missions[m])) counts[v.status]++;

  return (
    <div className="mt-3 space-y-3">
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
            <div className="soft-inset tnum mb-2 grid grid-cols-2 gap-x-3 gap-y-0.5 rounded-xl px-3 py-2 text-[11px] text-ink-2">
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
            <p className="mt-2 text-[11px] leading-relaxed text-mute">Category dwell baselines are set per category in the category editor at the top of this page.</p>
          </div>
        </div>
      </Card>

      <Card title="Run inputs, capacity and seeds">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-4">
          <Field label="Replications (seeds)" hint="Results report the mean and range over these seeds. Differences smaller than the range are not reported.">
            <NumberInput value={sc.replications ?? DEFAULT_REPLICATIONS} min={1} max={100} step={1} decimals={0} onChange={(v) => patch({ replications: Math.max(1, Math.round(v)) })} />
          </Field>
          <Field label="Max shoppers in store" hint="Store capacity; more arrivals wait at the door">
            <NumberInput value={sc.maxConcurrent} min={1} max={1000} step={5} decimals={0} onChange={(v) => patch({ maxConcurrent: Math.round(v) })} />
          </Field>
          <div>
            <Field label="Random seed">
              <NumberInput value={sc.seed} min={0} step={1} decimals={0} disabled={!sc.deterministic} onChange={(v) => patch({ seed: Math.round(v) })} />
            </Field>
            <div className="mt-1.5"><Toggle checked={sc.deterministic} onChange={(v) => patch({ deterministic: v })} label="Reproducible" /></div>
          </div>
          <div>
            <Toggle checked={sc.useFixtureAttractiveness} onChange={(v) => patch({ useFixtureAttractiveness: v })} label="Use observed fixture attractiveness" />
            <p className="mt-1 text-[11px] leading-relaxed text-mute">Off by default. When on, each fixture's multiplier (Design inspector, default 1) scales its stop chance. Fill multipliers only from observed data.</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
