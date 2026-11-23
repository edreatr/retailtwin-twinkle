import { ArrowLeft, ArrowRight, Bot, Loader2, Minus, Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { suggestContext, suggestMix } from '../api/contextApi';
import { goto } from '../components/AppShell';
import { InfoTip } from '../components/InfoTip';
import { MissionInfo } from '../components/MissionInfo';
import { ParamHeader, ParamRow, StatusBadge } from '../components/ParamTable';
import { Badge, Button, Card, Field, Notice, NumberInput, PageBody, PageHeader, Segmented, Select, Swatch, Toggle, cx } from '../components/ui';
import { RETAIL_TYPES } from '../domain/categories';
import { AREA_PROFILES, areaForStation, areaOf, arrivalChart, buildDemand, type ArrivalChart, DAY_PROFILES, DEFAULT_OPENING, openingOf } from '../domain/demand';
import { SITE_ORDER, SITE_PROFILES, type SiteType } from '../domain/site';
import { CROWD_ARRIVALS, DEFAULT_REPLICATIONS, DURATION_HOURS, MISSIONS, MISSION_ORDER, SCENARIO_PRESETS, formatMix, mixTotal } from '../domain/missions';
import { DEFAULT_DWELL_BASELINE, DEFAULT_GLOBAL, DEFAULT_MISSION_MODEL, GLOBAL_SPECS, MISSION_SPECS, deriveMission, type GlobalKey, type MissionKey, type ParamValue } from '../domain/model';
import type { ContextSuggestion, DurationKind, MissionType, MixSource, MixSuggestion, Scenario, ScenarioPreset } from '../domain/types';
import { dwellBaselineSec } from '../sim/inputs';
import { selectActiveScenario, useProject } from '../store/projectStore';
import { StationPicker } from './ContextPage';

const GLOBAL_ORDER: GlobalKey[] = ['baseSpeed', 'speedIntercept', 'speedSlope', 'speedSpread', 'groupSlowdown', 'stopBase', 'stopGoalSlope', 'dwellMultBase', 'dwellMultSlope', 'dwellMinSec', 'dwellSpread', 'browsingLegsMax', 'offPathCost'];
const MISSION_KEYS: MissionKey[] = ['goal', 'engagement', 'decay', 'tolerance', 'targets', 'groupShare'];
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

const MIX_SOURCE: Record<MixSource, string> = {
  'survey-proxy': 'Survey-weight proxy (weak)',
  'illustrative-preset': 'Event preset (hypothesis)',
  manual: 'Manually edited',
  uploaded: 'Uploaded data',
  'ai-suggested': 'AI-suggested hypothesis',
  'default-fallback': 'Defaults (AI unavailable)',
};

/** One line per mission, used in the behaviour quadrant. */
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
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const preset = SCENARIO_PRESETS.find((p) => p.id === sc.preset)!;
  const stale = sc.layoutVersion !== project.floorPlan.layoutVersion;

  /** Pick a built-in scenario (lookup-table mix) or Custom (AI mix). A name the user typed is kept. */
  const choosePreset = (id: ScenarioPreset) => {
    const def = SCENARIO_PRESETS.find((p) => p.id === id)!;
    const renamed = !SCENARIO_PRESETS.some((p) => p.label === sc.name);
    patch({
      preset: id, ...(!renamed && { name: def.label }), missionMix: { ...def.mix }, missionMixSource: def.mixSource, missionMixRange: undefined,
      notes: id === 'custom' ? '' : def.rationale, aiSuggestion: null, inputVariant: 'base',
      // Each preset brings its crowd level too (e.g. a promotion is busier than a normal day).
      crowd: { level: def.crowd, arrivalsPerHour: def.crowd === 'custom' ? sc.crowd.arrivalsPerHour : CROWD_ARRIVALS[def.crowd as 'low' | 'moderate' | 'high'] },
    });
  };

  return (
    <PageBody wide>
      <PageHeader
        title="Scenario"
        description="Set where the store is, the shopper mix and run conditions (categories and weights are set in Design). Presets are illustrative until validated with your data."
        actions={
          <div className="flex gap-2">
            <Button onClick={() => goto('editor')}><ArrowLeft size={14} /> Design</Button>
            <Button variant="primary" onClick={() => goto('simulation')}>Continue to simulation <ArrowRight size={14} /></Button>
          </div>
        }
      />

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
            {SCENARIO_PRESETS.map((p) => {
              const on = p.id === sc.preset;
              return (
                <button
                  key={p.id}
                  onClick={() => !on && choosePreset(p.id)}
                  aria-pressed={on}
                  className={cx('block w-full rounded-xl px-3.5 py-2.5 text-left transition-colors', on ? 'bg-ink text-white' : 'soft-panel-low hover:bg-sunken')}
                >
                  <span className="block text-[13px] font-semibold">{p.label}</span>
                  <span className={cx('line-clamp-2 block text-[11.5px] leading-snug', on ? 'text-white/75' : 'text-mute')}>{p.rationale}</span>
                </button>
              );
            })}
          </div>
        </Card>

        {/* 2 — time frame and crowd */}
        <TimeFrame />

        {/* 3 — mission mix */}
        <MissionMix presetWhy={preset.why} presetRationale={preset.rationale} />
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

/** The store's context in a few lines: location, setting and opening hours (categories are set in Design). */
function ContextStrip() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const store = useProject.getState();
  const area = areaOf(ctx);
  const site: SiteType = ctx.siteType ?? 'other';
  const opening = openingOf(ctx);
  const on = selectActiveScenario(project).adjustForContext === true;
  const hours = Array.from({ length: 25 }, (_, h) => h);

  return (
    <Card className="mb-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1.2fr_1.2fr_1fr]">
        <Field label="Location (nearest MRT)">
          <StationPicker />
        </Field>
        <Field label="Store setting">
          <Select value={site} onChange={(e) => store.patchContext({ siteType: e.target.value as SiteType })}>
            {SITE_ORDER.map((id) => <option key={id} value={id}>{SITE_PROFILES[id].label}</option>)}
          </Select>
        </Field>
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
      </div>
      <div className="soft-inset mt-3 rounded-xl px-3 py-2 text-[12px] leading-relaxed">
        <span className="font-medium text-ink">{SITE_PROFILES[site].label}.</span> <span className="text-ink-2">{SITE_PROFILES[site].description}</span>
        <span className="block text-ink-2"><span className="text-mute">Mix:</span> {SITE_PROFILES[site].effect} <Badge tone="warn">Assumption</Badge>{!on && <span className="text-mute"> Only applies when “Adjust for location, day and time” is on.</span>}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11.5px] text-mute">
          District: {AREA_PROFILES[area].label}
          {ctx.areaType ? (
            <> (set manually{ctx.mrtStation ? `; ${ctx.mrtStation} would be ${AREA_PROFILES[areaForStation(ctx.mrtStation)].label}` : ''}) <button className="text-accent-ink underline" onClick={() => store.patchContext({ areaType: null })}>Use detected</button></>
          ) : ctx.mrtStation ? ` (from ${ctx.mrtStation} MRT)` : ' (no station picked)'}
          . {on ? 'Sets how many shoppers come and when, and also tilts the mix.' : 'Would set how many shoppers come and when, and tilt the mix, with adjustments on.'}
          <InfoTip label="Why this district" width={320}><span className="block text-[12px] leading-snug text-ink-2">{AREA_PROFILES[area].justification}</span></InfoTip>
        </span>
      </div>
      <div className="mt-3 flex justify-end border-t border-line pt-3">
        <ContextSuggestButton />
      </div>
      {(ctx.openingHours?.open ?? DEFAULT_OPENING.open) >= (ctx.openingHours?.close ?? DEFAULT_OPENING.close) && <p className="mt-2 text-[11px] text-bad">Opening hours must close after they open.</p>}
    </Card>
  );
}

/**
 * The Context section's one Suggest action: from store type, location, setting and categories, the AI suggests the
 * mission mix, every category's properties and an arrival rate (each low / base / high). Nothing changes until the
 * designer applies a part; applied values are labelled ai-suggested and stay editable. Never called during a run.
 */
function ContextSuggestButton() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const ctx = project.context;
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<ContextSuggestion | null>(null);
  const [parts, setParts] = useState({ mix: true, categories: true, arrivals: true });
  const storeType = RETAIL_TYPES.find((t) => t.id === ctx.retailType)?.label ?? ctx.retailType;
  const opening = openingOf(ctx);
  const ask = async () => {
    setAsking(true);
    setDraft(null);
    try {
      const sg = await suggestContext({
        location: ctx.mrtStation ? `${ctx.mrtStation} MRT, Singapore` : 'Singapore', storeSetting: SITE_PROFILES[ctx.siteType ?? 'other'].label,
        storeType, categories: ctx.categories.map((c) => c.name), openingHours: `${hh(opening.open)}–${hh(opening.close)}`,
      });
      setDraft(sg);
      setParts({ mix: true, categories: sg.status === 'ai-suggested', arrivals: sg.status === 'ai-suggested' });
    } finally {
      setAsking(false);
    }
  };
  const apply = () => {
    useProject.getState().applyContextSuggestion(sc.id, draft!, parts);
    setDraft(null);
  };
  const check = (k: keyof typeof parts, label: string) => (
    <label className="flex items-center gap-1.5 text-[12px] font-semibold text-ink"><input type="checkbox" checked={parts[k]} onChange={(e) => setParts({ ...parts, [k]: e.target.checked })} /> {label}</label>
  );
  return (
    <>
      <Button size="sm" variant="primary" onClick={ask} disabled={asking || !ctx.categories.length} title="Suggest the mission mix, category properties and arrival rate from this context">
        {asking ? <><Loader2 size={13} className="animate-spin" /> Asking…</> : <><Bot size={13} /> Suggest from context</>}
      </Button>
      {draft && (
        <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/25 p-4 pt-16" onClick={() => setDraft(null)}>
          <div className="soft-panel w-full max-w-3xl rounded-2xl p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Suggestion from context">
            <div className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><Bot size={16} /> Suggestion from context</div>
            {draft.status === 'default-fallback'
              ? <Notice tone="warn" title="AI unavailable: neutral defaults">{draft.error} Applying these changes nothing that matters: weights go equal, dwell stays 30 s, stop multipliers stay 1.</Notice>
              : <Notice tone="neutral" title={`Suggested by ${draft.model}`}>Hypotheses to edit, not data. Sources are as reported by the model and unverified. Tick what to apply.</Notice>}

            <div className="mt-4">{check('mix', `Mission mix → “${sc.name}”`)}</div>
            <p className="ml-5 text-[11.5px] text-mute">{draft.mixRationale}</p>
            <table className="ml-5 mt-1 w-[calc(100%-1.25rem)] text-[12px]"><tbody className="tnum">
              {MISSION_ORDER.map((m) => <tr key={m} className="border-t border-line"><td className="py-1 font-sans"><Swatch color={MISSIONS[m].color} /> {MISSIONS[m].label}</td><td className="text-right">{draft.missionMix[m].base}%</td><td className="text-right text-mute">low {draft.missionMix[m].low}% · high {draft.missionMix[m].high}%</td></tr>)}
            </tbody></table>

            <div className="mt-4">{check('categories', 'Category properties (store-wide: applies to every scenario)')}</div>
            <div className="ml-5 mt-1 overflow-x-auto">
              <table className="w-full min-w-[560px] text-[12px]">
                <thead><tr className="text-left text-[10.5px] uppercase text-faint"><th className="py-1">Category</th><th className="text-right">Weight</th><th className="pl-2">Type</th><th className="text-right">Dwell (s)</th><th className="text-right">Stop ×</th><th className="pl-2">Conf.</th></tr></thead>
                <tbody className="tnum">
                  {draft.categories.map((c) => (
                    <tr key={c.name} className="border-t border-line align-top">
                      <td className="py-1 font-sans"><div className="font-medium">{c.name}</div><div className="text-[10.5px] leading-snug text-mute">{c.rationale}</div>{c.sources.length > 0 && <div className="text-[10.5px] text-faint">Reported sources (unverified): {c.sources.join('; ')}</div>}</td>
                      <td className="text-right">{c.weight.toFixed(1)}%<div className="text-[10.5px] text-mute">{c.low}–{c.high}</div></td>
                      <td className="pl-2 font-sans">{c.type}</td>
                      <td className="text-right">{c.dwellSec.base}<div className="text-[10.5px] text-mute">{c.dwellSec.low}–{c.dwellSec.high}</div></td>
                      <td className="text-right">× {c.stopMultiplier.toFixed(2)}</td>
                      <td className="pl-2 font-sans">{c.confidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4">{check('arrivals', `Arrival rate → “${sc.name}”`)}</div>
            <p className="ml-5 text-[12px] text-ink-2"><b className="tnum">{draft.arrivalsPerHour.base}</b> shoppers per hour <span className="tnum text-mute">(low {draft.arrivalsPerHour.low} · high {draft.arrivalsPerHour.high})</span>. <span className="text-mute">{draft.arrivalsRationale}</span></p>

            <div className="mt-5 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Discard</Button>
              <Button size="sm" variant="primary" disabled={!parts.mix && !parts.categories && !parts.arrivals} onClick={apply}>Apply selected</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** When the layout does not show which category sits where (no categorised zones and no zone names to read),
 *  the user gives each category's floor area and the zones are laid out from it (domain/zoneLayout.ts). */
/* ------------------------------------------------------------------ */
/* 2 — time frame and crowd                                            */
/* ------------------------------------------------------------------ */

/** Arrival bars with clock-hour labels; a week shows seven small days. The run's hours are dark, the rest faded. */
function ArrivalBars({ chart, floor, onPick }: { chart: ArrivalChart; floor: number; onPick: (hour: number) => void }) {
  const week = chart.days.length > 1;
  const height = week ? 96 : 112;
  // A round top for the scale, so a busier scenario shows taller bars against labelled gridlines.
  const peak = Math.max(chart.max, floor);
  const step = peak > 500 ? 100 : peak > 200 ? 50 : peak > 80 ? 20 : 10;
  const top = Math.ceil((peak * 1.05) / step) * step;
  const scaled = { ...chart, max: top };
  return (
    <div className="mt-3 flex gap-1.5">
      <div className="tnum relative w-8 shrink-0 text-right text-[10px] text-faint" style={{ height: height + 8 }} aria-hidden>
        <span className="absolute right-0" style={{ top: 8 - 6 }}>{top}</span>
        <span className="absolute right-0" style={{ top: 8 + height / 2 - 6 }}>{top / 2}</span>
        <span className="absolute right-0" style={{ bottom: -6 }}>0</span>
      </div>
      <ArrivalDays chart={scaled} week={week} height={height} onPick={onPick} />
    </div>
  );
}

function ArrivalDays({ chart, week, height, onPick }: { chart: ArrivalChart; week: boolean; height: number; onPick: (hour: number) => void }) {
  return (
    <div className={cx('relative flex min-w-0 flex-1', week ? 'gap-2' : '')} role="group" aria-label="Expected arrivals per hour">
      <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ top: 8 }} />
      <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ top: 8 + height / 2 }} />
      {chart.days.map((d, di) => (
        <div key={di} className="min-w-0 flex-1">
          <div className={cx('flex items-end border-b border-line', week ? 'gap-px' : 'gap-1.5')} style={{ height: height + 8 }}>
            {d.bars.map((b) => (
              <button
                key={b.hour}
                disabled={!chart.pickStart}
                onClick={() => onPick(b.hour)}
                title={`${week ? `${d.name} ` : ''}${hh(b.hour)}–${hh(b.hour + 1)}: about ${Math.round(b.rate)} arrivals${b.inRun ? '' : ' (not simulated)'}`}
                aria-pressed={b.inRun}
                className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end disabled:cursor-default"
              >
                <span
                  className={cx('w-full rounded-t-[3px] transition-colors', b.inRun ? 'bg-accent-ink' : 'bg-line-strong/50', chart.pickStart && 'group-hover:bg-accent')}
                  style={{ height: `${Math.max(4, (b.rate / chart.max) * height)}px` }}
                />
              </button>
            ))}
          </div>
          {week ? (
            <div className="mt-1 text-center text-[10.5px] font-medium text-mute">{d.name}</div>
          ) : (
            <div className="mt-1 flex gap-1.5">
              {d.bars.map((b) => <span key={b.hour} className={cx('tnum min-w-0 flex-1 text-center text-[10.5px]', b.inRun ? 'font-semibold text-accent-ink' : 'text-faint')}>{b.hour}</span>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function TimeFrame() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const demand = buildDemand(sc, project.context);
  const opening = demand.opening;
  const chart = arrivalChart(sc, project.context);
  // The scale fits at least a "high" crowd in this store, so a normal day shows shorter bars than a promotion.
  const scaleFloor = arrivalChart({ ...sc, crowd: { level: 'high', arrivalsPerHour: CROWD_ARRIVALS.high } }, project.context).max;
  // "Several hours" was folded into Custom; older scenarios that still use it show as Custom.
  const kind = sc.duration.kind === 'several' ? 'custom' : sc.duration.kind;
  const ranged = kind === 'hour' || kind === 'custom';
  const start = Math.min(opening.close - 1, Math.max(opening.open, sc.startHour ?? opening.open));
  const end = Math.min(opening.close, start + Math.max(1, Math.round(sc.duration.hours)));
  const peak = demand.hours.reduce((a, b) => (b.rate > a.rate ? b : a), demand.hours[0]);
  const meanBaseline = project.context.categories.length ? project.context.categories.reduce((t, c) => t + dwellBaselineSec(c), 0) / project.context.categories.length : DEFAULT_DWELL_BASELINE.value;
  const tripSec = MISSION_ORDER.reduce((t, m) => {
    const d = deriveMission(sc.model, m);
    return t + (peak.mix[m] / 100) * ((d.targets + d.stopChance * (d.browsingLegs + 4)) * meanBaseline * d.dwellMultiplier + 60);
  }, 0);
  const inStoreAtPeak = Math.round((peak.rate / 3600) * tripSec);
  const reps = sc.replications ?? DEFAULT_REPLICATIONS;
  const setKind = (k: DurationKind) =>
    patch(k === 'custom'
      ? { startHour: start, duration: { kind: k, hours: Math.min(opening.close - start, Math.max(2, kind === 'hour' ? 4 : sc.duration.hours)) } }
      : { duration: { kind: k, hours: DURATION_HOURS[k as 'hour' | 'day' | 'week'] } });
  /** Custom window: from / to on the clock, inside opening hours. */
  const setWindow = (from: number, to: number) => patch({ startHour: from, duration: { kind: 'custom', hours: Math.max(1, to - from) } });
  /** A click on the chart moves the window to start there, keeping its length where it fits. */
  const pickStart = (h: number) => (kind === 'custom' ? setWindow(h, Math.min(opening.close, h + (end - start))) : patch({ startHour: h }));
  const clock = Array.from({ length: opening.close - opening.open + 1 }, (_, i) => opening.open + i);
  const setRate = (v: number) => patch({ crowd: { level: 'custom', arrivalsPerHour: Math.max(1, Math.round(v)) } }); // a hand-set rate is an assumption

  return (
    <Card className="min-w-0 lg:col-span-5" title={<Step n={2} label="Time frame and crowd" />}>
      <Segmented
        block
        value={kind}
        onChange={(v) => setKind(v)}
        options={[
          { value: 'hour', label: '1 hour' },
          { value: 'day', label: 'Full day' },
          { value: 'week', label: 'One week' },
          { value: 'custom', label: 'Custom' },
        ]}
      />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-ink-2">
        {kind === 'day' && <span>{demand.adjusted ? `Full day (${opening.close - opening.open} h open)` : 'Full day (12 h)'}</span>}
        {kind === 'week' && <span>{demand.adjusted ? `One week (${7 * (opening.close - opening.open)} h open). A week runs Mon–Fri + Sat–Sun.` : 'One week (84 h)'}</span>}
        {kind === 'hour' && (
          <label className="flex items-center gap-1.5">Hour
            <span className="w-32"><Select aria-label="Hour to simulate" value={start} onChange={(e) => patch({ startHour: Number(e.target.value) })}>
              {clock.slice(0, -1).map((h) => <option key={h} value={h}>{hh(h)}–{hh(h + 1)}</option>)}
            </Select></span>
          </label>
        )}
        {kind === 'custom' && (
          <span className="flex flex-wrap items-center gap-1.5">
            From
            <span className="w-24"><Select aria-label="From" value={start} onChange={(e) => { const f = Number(e.target.value); setWindow(f, Math.max(f + 1, end)); }}>
              {clock.slice(0, -1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select></span>
            to
            <span className="w-24"><Select aria-label="To" value={end} onChange={(e) => setWindow(start, Number(e.target.value))}>
              {clock.filter((h) => h > start).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select></span>
            <span className="tnum text-mute">({end - start} h)</span>
          </span>
        )}
        {ranged && <span className="text-[11.5px] text-faint">or click a bar below</span>}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink">
          Arrivals per hour · {kind === 'week' ? 'Mon–Sun' : !demand.adjusted ? 'flat' : sc.dayType === 'weekend' ? 'Weekend' : 'Weekday'}
        </span>
        <span className="flex items-center gap-2 text-[11px] text-mute" title={!demand.adjusted ? 'Weekday and weekend only change arrivals when “Adjust for location, day and time” is on.' : kind === 'week' ? 'A week has both.' : undefined}>
          <Segmented size="sm" value={sc.dayType === 'weekend' ? 'weekend' : 'weekday'} onChange={(v) => patch({ dayType: v })} options={[{ value: 'weekday', label: 'Weekday', disabled: kind === 'week' || !demand.adjusted }, { value: 'weekend', label: 'Weekend', disabled: kind === 'week' || !demand.adjusted }]} />
        </span>
      </div>
      <ArrivalBars chart={chart} floor={scaleFloor} onPick={pickStart} />
      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-mute">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent-ink" /> In this run</span>
        {chart.days.some((d) => d.bars.some((b) => !b.inRun)) && <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-line-strong/50" /> Not simulated</span>}
        {chart.pickStart && !demand.adjusted && <span className="text-faint">Arrivals are flat, so the start time only labels the run.</span>}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-faint">
        <span>{demand.adjusted ? `${AREA_PROFILES[demand.area].label}: illustrative curve` : 'Flat arrivals (location and day adjustments off)'}</span>
        <Toggle checked={demand.adjusted} onChange={(v) => patch({ adjustForContext: v })} label="Adjust for location, day and time" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="soft-inset rounded-xl p-3">
          <div className="flex items-center gap-1.5 text-[12px] text-mute">Base crowd level
            {sc.crowd.source === 'ai-suggested' ? <StatusBadge status="ai-suggested" /> : sc.crowd.source === 'observed' ? <Badge tone="ok">Observed</Badge> : <StatusBadge status="assumption" />}
            {sc.crowd.range && <span className="tnum text-[11px] text-faint">AI range {sc.crowd.range.low}–{sc.crowd.range.high}/h</span>}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Button aria-label="Fewer arrivals" onClick={() => setRate(sc.crowd.arrivalsPerHour - 10)}><Minus size={14} /></Button>
            <NumberInput className="w-24 [&_input]:text-center [&_input]:text-[18px] [&_input]:font-semibold" value={sc.crowd.arrivalsPerHour} min={1} max={2000} step={10} decimals={0} onChange={setRate} />
            <Button aria-label="More arrivals" onClick={() => setRate(sc.crowd.arrivalsPerHour + 10)}><Plus size={14} /></Button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {(['low', 'moderate', 'high'] as const).map((l) => (
              <button key={l} onClick={() => patch({ crowd: { level: l, arrivalsPerHour: CROWD_ARRIVALS[l] } })} className={cx('rounded-md px-2 py-0.5 text-[11px]', sc.crowd.level === l ? 'bg-accent-soft font-medium text-accent-ink' : 'text-mute hover:bg-sunken')}>
                {l[0].toUpperCase() + l.slice(1)} ({CROWD_ARRIVALS[l]}/h)
              </button>
            ))}
          </div>
          <div className="mt-1 text-[11px] text-faint">{demand.adjusted ? 'Average per open hour, before location' : 'Arrivals per hour'}</div>
          {demand.adjusted && (
            <div className="tnum mt-1 text-[11.5px] leading-snug text-ink-2">
              {AREA_PROFILES[demand.area].label}:{' '}
              {(kind === 'week' ? (['weekday', 'weekend'] as const) : [sc.dayType === 'weekend' ? ('weekend' as const) : ('weekday' as const)]).map((k, i) => (
                <span key={k}>{i > 0 && ' · '}{k} ×{demand.volume[k]} → <b>about {Math.round(sc.crowd.arrivalsPerHour * demand.volume[k])}/h</b></span>
              ))}
            </div>
          )}
        </div>
        <div className="soft-inset rounded-xl p-3 text-[12px]">
          <div className="text-mute">This run</div>
          <div className="tnum mt-1 text-[17px] font-semibold text-ink">{demand.window}</div>
          <div className="mt-1 leading-relaxed text-ink-2">
            Expected visitors ≈ {Math.round(demand.expectedVisitors).toLocaleString()} · {reps} replications (seeds)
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

function MissionMix({ presetWhy, presetRationale }: { presetWhy: Record<MissionType, string>; presetRationale: string }) {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const total = mixTotal(sc.missionMix);
  const demand = buildDemand(sc, project.context);
  const setMix = (m: MissionType, v: number) => patch({ missionMix: { ...sc.missionMix, [m]: v }, missionMixSource: 'manual' });
  const meanBaseline = project.context.categories.length ? project.context.categories.reduce((t, c) => t + dwellBaselineSec(c), 0) / project.context.categories.length : DEFAULT_DWELL_BASELINE.value;
  // The mix simulated shoppers actually use: the sliders' mix tilted by district, store setting and day (adjustments on).
  const week = sc.duration.kind === 'week';
  const dk = sc.dayType === 'weekend' ? 'weekend' : 'weekday';
  const finalMixes = !demand.adjusted ? [] : week
    ? [{ label: 'Mon–Fri', mix: demand.mixByDay.weekday! }, { label: 'Sat–Sun', mix: demand.mixByDay.weekend! }]
    : [{ label: dk === 'weekend' ? 'weekend' : 'weekday', mix: demand.mixByDay[dk] ?? Object.values(demand.mixByDay)[0]! }];
  const site = SITE_PROFILES[project.context.siteType ?? 'other'];
  const custom = sc.preset === 'custom';

  return (
    <Card
      className="min-w-0 lg:col-span-4"
      title={<Step n={3} label="Mission mix" />}
      actions={<span className="text-[11.5px] text-mute">{MIX_SOURCE[sc.missionMixSource]}</span>}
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
              {sc.missionMixRange && <span className="tnum">Range {sc.missionMixRange[m].low}–{sc.missionMixRange[m].high}% · </span>}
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

      {sc.missionMixSource === 'manual' && !custom && (
        <div className="mt-3 text-[12px]">
          <Button size="sm" variant="ghost" onClick={() => patch({ missionMix: { ...SCENARIO_PRESETS.find((p) => p.id === sc.preset)!.mix }, missionMixSource: SCENARIO_PRESETS.find((p) => p.id === sc.preset)!.mixSource })}><RotateCcw size={12} /> Reset to the preset mix</Button>
        </div>
      )}

      {demand.adjusted ? (
        <div className="soft-inset mt-3 rounded-xl px-3 py-2 text-[11.5px] leading-snug text-ink-2">
          <span className="flex items-start gap-1">
            <span className="min-w-0">
              <span className="font-semibold text-ink">Adjusted for {AREA_PROFILES[demand.area].label}{site.id !== 'other' ? ` · ${site.label.toLowerCase()}` : ''}{week ? '' : ` · ${finalMixes[0].label}`}:</span>
              {finalMixes.map((f) => <span key={f.label} className="tnum block">{week && <span className="text-mute">{f.label}: </span>}{formatMix(f.mix)}</span>)}
            </span>
          <InfoTip label="How location, setting and day change the mix" width={320}>
            <span className="block text-[12px] leading-snug">
              <span className="mb-1.5 block text-ink-2"><b>District.</b> {AREA_PROFILES[demand.area].justification}</span>
              <span className="mb-1.5 block text-ink-2"><b>Store setting.</b> {site.description} {site.effect}</span>
              <span className="block text-ink-2"><b>Day.</b> {DAY_PROFILES[dk].justification}</span>
              <span className="mt-1.5 block text-[11px] text-faint">Simulated shoppers use this mix; the sliders above are the starting point. All illustrative assumptions, not measured data.</span>
            </span>
          </InfoTip>
          </span>
        </div>
      ) : (
        <div className="soft-inset mt-3 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-[11.5px] leading-snug text-ink-2">
          <span className="min-w-0 flex-1">Simulated shoppers use exactly this mix. Location, store setting and day type do not change it while adjustments are off.</span>
          <Button size="sm" onClick={() => patch({ adjustForContext: true })}>Adjust for location, day and time</Button>
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3">
        <div className="mb-2 text-[13px] font-semibold text-ink">Why this mix</div>
        {custom ? (
          <CustomMixPanel scenarioId={sc.id} />
        ) : (
          <div className="space-y-2.5 text-[12.5px] leading-relaxed text-ink-2">
            <p><Badge tone="warn">Hypothesis, not data</Badge><span className="mt-1 block">{presetRationale}</span></p>
            <p className="text-ink-2">{demand.adjusted ? 'Location, store setting and day type adjust it at run time (see “Adjusted for …” above). ' : ''}Replace with counts of real shoppers when available.</p>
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
  const counts = { sourced: 0, assumption: 0, calibrated: 0, 'ai-suggested': 0 };
  for (const m of MISSION_ORDER) for (const v of Object.values(sc.model.missions[m])) counts[v.status]++;
  for (const v of Object.values(sc.model.global)) counts[v.status]++;
  const quad: [MissionType, MissionType][] = [['quick', 'considered'], ['exploratory', 'social']];

  return (
    <Card
      className="mt-4"
      title={<span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-2">Shopper missions</span>}
      actions={<span className="flex items-center gap-1.5 text-[11px]"><StatusBadge status="sourced" />{counts.sourced} <StatusBadge status="assumption" />{counts.assumption} <StatusBadge status="calibrated" />{counts.calibrated}</span>}
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div className="grid grid-cols-[auto_1fr_1fr] gap-2 text-[12px]">
          <span />
          <span className="pb-1 text-center font-medium text-ink-2">Lower engagement (e)</span>
          <span className="pb-1 text-center font-medium text-ink-2">Higher engagement (e)</span>
          {quad.map(([a, b], row) => (
            <div key={row} className="contents">
              <span className="flex items-center pr-2 font-medium text-ink-2">{row === 0 ? 'High goal (g)' : 'Low goal (g)'}</span>
              {[a, b].map((m) => (
                <div key={m} className="soft-panel-low min-h-[96px] rounded-xl border-t-[3px] p-3" style={{ borderTopColor: MISSIONS[m].color }}>
                  <div className="text-[13px] font-semibold text-ink">{MISSIONS[m].label}</div>
                  <div className="mt-1 text-[12px] leading-snug text-mute">{MISSION_HINT[m]}</div>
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
            Derived from each mission’s goal orientation (g) and engagement (e) with the formulas in docs/MODEL.md. Sources, statuses and editable values are under Model and run settings.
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
  const counts = { sourced: 0, assumption: 0, calibrated: 0, 'ai-suggested': 0 };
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
