import { ArrowLeft, ArrowRight, Bot, Check, ChevronDown, ChevronRight, FileUp, Lock, Moon, Sun, Sunrise, Sunset, Minus, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { capacityIsOwn, fireCodeCapacity, FIRE_CODE_M2_PER_PERSON, storeCapacity, storeFloorArea } from '../domain/capacity';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { applyClientForm, readClientForm, type ApplyResult } from '../api/clientFormActions';
import { SourceChip } from '../components/SourceChip';
import { FormZoneMatch } from '../components/FormZoneMatch';
import { suggestContext } from '../api/contextApi';
import { goto } from '../components/AppShell';
import { InfoTip } from '../components/InfoTip';
import { MissionInfo } from '../components/MissionInfo';
import { WhoWith } from '../components/WhoWith';
import { PersonaReceipt } from './PersonaReceipt';
import { ShopperFaces } from '../components/ShopperFaces';
import { ParamHeader, ParamRow, StatusBadge } from '../components/ParamTable';
import { Badge, Button, Card, Field, Notice, NumberInput, PageBody, PageHeader, Segmented, Select, Swatch, Toggle, cx } from '../components/ui';
import { storeTypeLabel } from '../domain/categories';
import { dayTypePatch, fillPartialMix, formCrowd, formDayNote, isPersonaNote, partialMixGiven, unmatchedText } from '../domain/clientForm';
import { contextChecks, designProgress, scenarioChecks, stageComplete, type DesignStep } from '../domain/progress';
import { LTA_SOURCE } from '../domain/ltaAreaDemand';
import { AVERAGE_UNIT_M2, BUSY_SOURCES, crowdArrivals, SITE_BASE } from '../domain/baseRate';
import { AREA_PROFILES, areaOf, arrivalChart, buildDemand, type ArrivalChart, DAY_PROFILES, DEFAULT_OPENING, crowdIsWhole, demandContext, openingOf, placeVolume } from '../domain/demand';
import { SITE_ORDER, SITE_PROFILES, type SiteType } from '../domain/site';
import { DEFAULT_REPLICATIONS, DURATION_HOURS, MISSIONS, MISSION_ORDER, SCENARIO_PRESETS, mixTotal, presetMix, setShare } from '../domain/missions';
import { DEFAULT_DWELL_BASELINE, DEFAULT_GLOBAL, DEFAULT_MISSION_MODEL, GLOBAL_SPECS, MISSION_SPECS, deriveMission, type GlobalKey, type MissionKey, type ParamValue } from '../domain/model';
import type { ContextSuggestion, DurationKind, MissionType, MixSource, Project, Scenario, ScenarioPreset } from '../domain/types';
import { dwellBaselineSec } from '../sim/inputs';
import { selectActiveScenario, useProject } from '../store/projectStore';
import { StepMark, type FlowStatus } from '../editor/DesignFlow';
import { SourceList } from '../components/SourceList';
import type { RefKey } from '../domain/sources';
import { StationPicker } from './ContextPage';
import { PixelLoader, useActivity } from '../components/Activity';
import { StoreDetailsFlow } from '../components/StoreDetails';
import { requestStep, setSetupReturn } from '../editor/flowState';

const GLOBAL_ORDER: GlobalKey[] = ['baseSpeed', 'speedIntercept', 'speedSlope', 'speedSpread', 'groupSlowdown', 'stopBase', 'stopGoalSlope', 'dwellMultBase', 'dwellMultSlope', 'dwellMinSec', 'dwellSpread', 'unplannedDwellFactor', 'crowdDwellCut', 'browsingLegsMax']; // offPathCost: no walkpaths any more, so it has no effect and is not shown
const MISSION_KEYS: MissionKey[] = ['goal', 'engagement', 'decay', 'tolerance', 'targets']; // groupShare: replaced by party sizes (domain/parties.ts)
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

const MIX_SOURCE: Record<MixSource, string> = {
  'survey-proxy': 'Estimate',
  'illustrative-preset': 'Estimate',
  manual: 'Your numbers',
  uploaded: 'Your data',
  'ai-suggested': 'AI suggestion',
  'default-fallback': 'Estimate (AI unavailable)',
};

/** "Why this mix": worded from where the mix really came from (the client form, the designer's numbers, or an estimate). */
export function mixWhy(sc: Pick<Scenario, 'missionMixSource' | 'from'>): { badge: string; tone: 'accent' | 'neutral' | 'warn'; text?: string } {
  const f = sc.from?.missionMix;
  if (f?.kind === 'client-form') return { badge: 'From client form', tone: 'accent', text: `The client's own visit mix, from ${f.file ?? 'the client form'}${f.raw ? ` (${f.raw}${f.raw.endsWith('%') ? '' : '%'})` : ''}.` };
  if (f?.kind === 'user' || sc.missionMixSource === 'manual') return { badge: 'Your numbers', tone: 'neutral', text: 'The mix you set.' };
  if (sc.missionMixSource === 'uploaded') return { badge: 'Your data', tone: 'neutral' };
  return { badge: 'Estimate', tone: 'warn' };
}

/** The form button reads "Reupload form" once a client form has been applied (a PDF or a Word copy alike). */
export const formButtonLabel = (clientForm?: { file: string } | null) => (clientForm ? 'Reupload form' : 'Upload client form');

const DESIGN_TODO: Record<DesignStep, string> = { storeType: 'answer the store type', layout: 'place a checkout counter on the floor plan', zones: 'name or describe every zone', demand: 'confirm the zone demand' };

/** Why the Simulation tab is still locked (the same rules as its lock), in words for next to Continue. Empty = open. */
export function simulationBlockers(p: Project): string[] {
  const out: string[] = [];
  if (!stageComplete(p).editor) {
    const next = designProgress(p).next;
    out.push(`Finish Design first: ${next ? DESIGN_TODO[next] : 'press Continue to Scenario'}.`);
  }
  for (const c of [...contextChecks(p), ...scenarioChecks(p)]) if (c.status === 'fail') out.push(`${c.label}: ${c.detail}.`);
  return out;
}

/** A compact switch between the project's scenarios (a client form can bring several). Nothing to switch with one. */
export function ScenarioPicker({ scenarios, activeId, onChange }: { scenarios: Pick<Scenario, 'id' | 'name'>[]; activeId: string; onChange: (id: string) => void }) {
  if (scenarios.length < 2) return null;
  return (
    <label className="mb-3 flex items-center gap-2 text-[12px] text-mute">
      Scenario
      <span className="w-56"><Select aria-label="Scenario" value={activeId} onChange={(e) => onChange(e.target.value)}>{scenarios.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></span>
    </label>
  );
}

/**
 * The change of picking an occasion: its name, mix, groups, notes and crowd. What the client form gave is kept: its
 * visit mix, groups and notes for any built-in occasion, and its visitors a day for a normal day (the form's "typical
 * day"). Custom asks the AI for a mix, so it starts from the AI's. Other occasions bring their own (busier) crowd.
 */
export function presetPatch(sc: Scenario, id: ScenarioPreset, ctx: Project['context']): Partial<Scenario> {
  const def = SCENARIO_PRESETS.find((p) => p.id === id)!;
  const fromForm = (k: keyof NonNullable<Scenario['from']>) => id !== 'custom' && sc.from?.[k]?.kind === 'client-form';
  // A mix the client gave only part of keeps those kinds; the rest are shared as in the new occasion's mix.
  const partial = fromForm('missionMix') ? partialMixGiven(sc.from?.missionMix?.raw) : null;
  // A normal day is the form's "typical day", so its crowd comes from the form's visitors a day when it gave one.
  const formDay = id === 'normal' && !fromForm('crowd') ? formCrowd(sc, openingOf(ctx)) : null;
  return {
    preset: id, name: def.label, aiSuggestion: null, inputVariant: 'base',
    ...(partial ? { missionMix: fillPartialMix(partial, presetMix(id, ctx.retailType)) } : !fromForm('missionMix') && { missionMix: presetMix(id, ctx.retailType), missionMixSource: def.mixSource, missionMixRange: undefined }),
    ...(!fromForm('groups') && { groups: null }),
    ...(!fromForm('notes') && { notes: id === 'custom' ? '' : def.rationale }),
    // The client's crowd stays whatever the occasion; otherwise each preset brings its own (a promotion is busier).
    ...(!fromForm('crowd') && {
      crowd: formDay?.crowd ?? { level: def.crowd, arrivalsPerHour: def.crowd === 'custom' ? sc.crowd.arrivalsPerHour : crowdArrivals(def.crowd as 'low' | 'moderate' | 'high', ctx.siteType) },
    }),
    from: {
      ...sc.from,
      // The crowd's chip says where the new number came from: the form's day figure, or (none) the occasion.
      ...(!fromForm('crowd') && { crowd: formDay?.from }),
      // A re-shared partial mix is still the client's (a new chip object, so it is not taken for an edit by hand).
      ...(partial && { missionMix: { ...sc.from!.missionMix! } }),
    },
  };
}

/**
 * The Scenario page's guided panel, like Design's: four steps, one open at a time, then Continue to simulation.
 *
 *   1 Where        location, store setting and opening hours (required while "Adjust for location and time" is on)
 *   2 Occasion     a normal day, a promotion, … or a custom scenario (counts once looked at, or filled by a client form)
 *   3 When         time window and how busy (counts once looked at, or filled by a client form)
 *   4 Who comes    the mix of shoppers, worked out from 1–3 (the result; done once 1–3 are)
 *
 * One step at a time: a step opens once the one before it is done, and the occasion counts only once one is picked
 * (the default alone does not). Each folded step shows a one-line summary.
 */
export function ScenarioPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const preset = SCENARIO_PRESETS.find((p) => p.id === sc.preset)!;
  const clientForm = project.context.clientForm;
  const fileRef = useRef<HTMLInputElement>(null);
  const [formBusy, setFormBusy] = useState(false);
  useActivity(formBusy, 'Reading the client form');
  // In the store, not this page: opening another project (Open JSON, Load sample) clears them.
  const { error: formError, review: formReview, where: formWhere } = useProject((s) => s.formNotice);
  // A form read here lists every note; one read in set-up was checked there, so only where, when and who comes is left.
  const allNotes = formWhere === 'persona';
  const shownUnmatched = allNotes ? (formReview?.unmatched ?? []) : [];
  const shownWarnings = (formReview?.warnings ?? []).filter((w) => allNotes || isPersonaNote(w));
  const setFormError = (error: string) => store.setFormNotice({ error });
  const setFormReview = (review: ApplyResult | null) => store.setFormNotice({ review });
  const fillFromForm = async (file: File) => {
    setFormBusy(true);
    setFormError('');
    try {
      const read = await readClientForm(file);
      if (read.error) setFormError(read.error);
      else store.setFormNotice({ review: applyClientForm(read, file.name), where: 'persona' });
    } catch (e) {
      setFormError((e as Error).message || 'The form could not be read.');
    } finally {
      setFormBusy(false);
    }
  };

  // Set Up Simulation starts with the store and each zone's demand; the personas follow once demand is confirmed.
  // Opening the step always starts at Tell us about the store; demand already estimated is kept, not run again.
  const [showDetails, setShowDetails] = useState(true);
  const [detailsKey, setDetailsKey] = useState(0);
  useEffect(() => {
    const restart = () => { setShowDetails(true); setDetailsKey((k) => k + 1); window.scrollTo({ top: 0 }); };
    window.addEventListener('rt:scenario-start', restart);
    return () => window.removeEventListener('rt:scenario-start', restart);
  }, []);

  /** Pick a built-in scenario (lookup-table mix) or Custom (AI mix). The scenario's name is its type. */
  const choosePreset = (id: ScenarioPreset) => patch(presetPatch(sc, id, project.context));

  const [seen, markSeen] = useSeenSteps(sc.id);
  const ctx = project.context;
  const on = sc.adjustForContext === true;
  const located = !on || ((!!ctx.mrtStation || !!ctx.areaType) && !!ctx.siteType);
  const whereTodo = [!ctx.mrtStation && !ctx.areaType && 'the nearest MRT station', !ctx.siteType && 'where the store is'].filter(Boolean).join(' and ');
  // Why Continue to simulation cannot go yet, shown next to it (never a click that silently does nothing).
  const stillToDo = [...(located ? [] : [`Still to do: pick ${whereTodo} (step 1).`]), ...simulationBlockers(project)];
  const mixOk = mixTotal(sc.missionMix) === 100;
  // A step the client form or sheet filled counts as seen: its values are the client's, not a default to look at.
  const filled = (k: keyof NonNullable<Scenario['from']>) => sc.from?.[k]?.kind === 'client-form';
  const ctxFilled = (k: keyof NonNullable<typeof ctx.from>) => ctx.from?.[k]?.kind === 'client-form';
  const fromForm: Record<ScStep, boolean> = {
    where: ctxFilled('mrtStation') || ctxFilled('siteType') || ctxFilled('openingHours'),
    occasion: filled('preset'),
    when: filled('dayType') || filled('window') || filled('crowd') || filled('perDay'),
    who: filled('missionMix') || filled('groups'),
  };
  const dayDone = seen.day || filled('preset');
  const whenDone = seen.when || filled('crowd') || filled('window');
  const status: Record<ScStep, FlowStatus> = {
    where: located ? 'done' : 'todo',
    occasion: dayDone ? 'done' : 'todo',
    when: whenDone ? 'done' : 'todo',
    who: !mixOk ? 'warn' : located && dayDone && whenDone ? 'done' : 'waiting',
  };
  // One step at a time: a step opens once the one before it is done (the occasion must be picked, not just left on its default).
  const lockedBy: Record<ScStep, string | null> = {
    where: null,
    occasion: located ? null : 'Pick where the store is first (step 1)',
    when: !located ? 'Pick where the store is first (step 1)' : dayDone ? null : 'Choose the occasion first (step 2)',
    who: !located ? 'Pick where the store is first (step 1)' : !dayDone ? 'Choose the occasion first (step 2)' : whenDone ? null : 'Check when and how busy first (step 3)',
  };
  // Step 4 is an output, so it is never "next": it fills in once 1–3 are done.
  const nextTodo = SC_STEPS.slice(0, 3).find((s) => status[s] !== 'done') ?? null;
  const canGo = located && dayDone && whenDone && mixOk && !stillToDo.length;
  const doneCount = SC_STEPS.filter((s) => status[s] === 'done').length;

  // Opening the page opens the first step still to do (none once all are done).
  const [open, setOpenRaw] = useState<ScStep | null>(() => nextTodo);
  /** A locked step does not open. */
  const setOpen = (s: ScStep | null) => { if (!s || !lockedBy[s]) setOpenRaw(s); };
  /** Moving on from "When" counts as having looked at it; the occasion counts only once one is picked. */
  const goNext = (from: ScStep, to: ScStep) => {
    if (from === 'when') markSeen('when');
    setOpenRaw(to);
  };

  const demand = buildDemand(sc, demandContext(project));
  const opening = openingOf(ctx);
  const site = ctx.siteType ? SITE_PROFILES[ctx.siteType].label : null;
  const shownMix = demand.mixByDay[sc.dayType === 'weekend' ? 'weekend' : 'weekday'] ?? Object.values(demand.mixByDay)[0] ?? sc.missionMix;
  const summary: Record<ScStep, string> = {
    where: !located
      ? `Pick ${whereTodo}`
      : [on ? ctx.mrtStation ?? AREA_PROFILES[areaOf(ctx)].label : 'Location and time off', on ? site : null, `${hh(opening.open)}–${hh(opening.close)}`].filter(Boolean).join(' · '),
    occasion: dayDone ? preset.label : 'Choose the occasion',
    when: `${demand.window} · about ${(Math.round(demand.expectedVisitors / 10) * 10).toLocaleString()} visitors`,
    who: !mixOk ? `Mix totals ${mixTotal(sc.missionMix)}%` : status.who === 'waiting' ? 'After steps 1–3' : MIX_SOURCE[sc.missionMixSource] === 'Estimate' ? 'Worked out from steps 1–3' : MIX_SOURCE[sc.missionMixSource],
  };
  const visual: Partial<Record<ScStep, ReactNode>> = {
    who: (
      <span className="flex h-2 w-20 shrink-0 overflow-hidden rounded-full" aria-hidden title="Shopper mix">
        {MISSION_ORDER.map((m) => <span key={m} style={{ width: `${shownMix[m]}%`, background: MISSIONS[m].color, opacity: status.who === 'waiting' ? 0.5 : 1 }} />)}
      </span>
    ),
  };

  // Keep the open step in view (e.g. after "Next" opens the one below).
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-step="${open}"]`);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [open]);

  const content: Record<ScStep, ReactNode> = {
    where: (
      <>
        <ContextStrip />
        <NextStep onClick={() => goNext('where', 'occasion')} done={status.where === 'done'} disabled={!located} title={located ? undefined : `Pick ${whereTodo} first`} label="Next: Occasion" />
      </>
    ),
    occasion: (
      <>
        <p className="mb-3 flex flex-wrap items-center gap-2 text-[12.5px] leading-relaxed text-ink-2">
          <span className="min-w-0 flex-1">Pick the kind of day to simulate. Each brings its own crowd and reasons for coming; you can change both later.</span>
          <SourceChip from={sc.from?.preset} />
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SCENARIO_PRESETS.map((p) => {
            // Nothing shows as picked until the designer picks (the default alone does not count).
            const sel = dayDone && p.id === sc.preset;
            return (
              <button
                key={p.id}
                onClick={() => { if (p.id !== sc.preset) choosePreset(p.id); markSeen('day'); }}
                aria-pressed={sel}
                className={cx('block w-full rounded-xl px-3.5 py-2.5 text-left transition-colors', sel ? 'bg-ink text-white' : 'soft-panel-low hover:bg-sunken')}
              >
                <span className="block text-[13px] font-semibold">{p.label}</span>
                <span className={cx('block text-[11.5px] leading-snug', sel ? 'text-white/75' : 'text-mute')}>{p.blurb}</span>
              </button>
            );
          })}
        </div>
        {/* Describe your own: the description box right under the choice, not two steps on. */}
        {dayDone && sc.preset === 'custom' && (
          <div className="soft-panel-low mt-3 rounded-xl p-3.5">
            <CustomMixPanel scenarioId={sc.id} />
          </div>
        )}
        <NextStep onClick={() => goNext('occasion', 'when')} done={dayDone} disabled={!dayDone} title={dayDone ? undefined : 'Choose an occasion first'} label="Next: When" />
      </>
    ),
    when: (
      <>
        <TimeFrame />
        <NextStep onClick={() => goNext('when', 'who')} done label="Next: Who comes" />
      </>
    ),
    who: (
      <>
        <HowMissionsBehave />
        <MissionMix presetWhy={preset.why} presetRationale={preset.rationale} />
      </>
    ),
  };

  if (showDetails) {
    return (
      <PageBody>
        <div className="sdx sdx-page">
          <StoreDetailsFlow
            key={detailsKey}
            onEdit={(step) => { requestStep(step); goto('editor'); }}
            onBack={() => { setSetupReturn(true, 2); goto('import'); }}
            onDone={() => { setShowDetails(false); window.scrollTo({ top: 0 }); }}
          />
        </div>
      </PageBody>
    );
  }

  return (
    <PageBody>
      <div className="dp sp mx-auto max-w-[1480px]">
      <button type="button" className="sp-back" onClick={() => { setShowDetails(true); window.scrollTo({ top: 0 }); }}>
        <ArrowLeft size={14} /> Back to zone demand
      </button>
      <PageHeader title="Who shops in your simulation?" description="Set where the store is and the day to simulate. We use them to work out the mix of shoppers who come in." />

      {/* The client form is the shortcut past most of the typing, so it comes first; once used it shrinks to one line. */}
      <input ref={fileRef} type="file" hidden accept=".pdf,.docx" aria-label="Choose the client form" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void fillFromForm(f); }} />
      {clientForm ? (
        <div className="sp-formdone" role="status">
          <Check size={14} strokeWidth={3} className="shrink-0 text-ok" />
          <span className="min-w-0 flex-1">
            <b>{clientForm.filled} {clientForm.filled === 1 ? 'value' : 'values'}</b> filled from {clientForm.file}. Steps tagged “From client form” are done; check them or carry on.
          </span>
          <button className="sp-formdone-re" disabled={formBusy} onClick={() => fileRef.current?.click()}>
            {formBusy ? <PixelLoader /> : <FileUp size={12} />} {formButtonLabel(clientForm)}
          </button>
        </div>
      ) : (
        <section className="sp-formcta glass glass-edge" aria-label="Fill in from the client form">
          <span className="sp-formcta-icon" aria-hidden><FileUp size={20} /></span>
          <div className="min-w-0 flex-1">
            <p className="sp-formcta-title">Have the client’s form? Skip most of the typing.</p>
            <p className="sp-formcta-text">Upload it (PDF or Word) and we'll autofill as much as we can. You can check and change everything afterwards.</p>
          </div>
          <div className="sp-formcta-actions">
            <Button variant="primary" disabled={formBusy} className="h-10 px-4" onClick={() => fileRef.current?.click()}>
              {formBusy ? <PixelLoader /> : <FileUp size={15} />} {formBusy ? 'Reading the form…' : formButtonLabel(clientForm)}
            </Button>
          </div>
        </section>
      )}
      {formError && <div className="mb-3"><Notice tone="warn">{formError}</Notice></div>}
      {formReview && (shownUnmatched.some((u) => u.kind !== 'mrt') || shownWarnings.length > 0) && (
        <div className="mb-3">
          <Notice tone="warn" title="Check the client form">
            {/* Entrances are worded as entrances and are not matched to zones; an MRT name is in the warnings below. */}
            {shownUnmatched.filter((u) => u.kind === 'entrance').map((u) => <p key={`entrance-${u.row}`} className="mt-1.5">{unmatchedText(u)}</p>)}
            {shownUnmatched.filter((u) => u.kind === 'zone').map((u) => <FormZoneMatch key={`zone-${u.row}`} u={u} review={formReview} setReview={setFormReview} />)}
            {shownWarnings.length > 0 && <ul className="mt-1.5 list-disc pl-4">{shownWarnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          </Notice>
        </div>
      )}
      <div className="sp-layout">
      <div className="min-w-0">
      <ScenarioPicker scenarios={project.scenarios} activeId={sc.id} onChange={store.setActiveScenario} />

      <section aria-label="Scenario steps" className="sp-card">
        <header className="flex items-center gap-4 border-b border-line px-5 py-3.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-mute">Progress</span>
          <div className="flex flex-1 gap-1.5" aria-hidden>
            {SC_STEPS.map((s) => (
              <span key={s} className="dp-seg h-1 flex-1 overflow-hidden rounded-full bg-line">
                <span className={status[s] === 'warn' ? 'bg-warn/60' : 'bg-accent'} style={{ transform: `scaleX(${status[s] === 'done' || status[s] === 'warn' ? 1 : 0})` }} />
              </span>
            ))}
          </div>
          <span className="tnum text-[12px] text-mute"><b className="font-semibold text-ink">{doneCount}</b> of 4 done</span>
        </header>

        <ol ref={list}>
          {SC_STEPS.map((s, i) => {
            const isOpen = open === s;
            const st = status[s];
            const lock = lockedBy[s];
            return (
              <li key={s} data-step={s} data-open={isOpen} data-locked={!!lock || undefined} className="dp-step relative border-b border-line last:border-b-0">
                <button
                  onClick={() => setOpen(isOpen ? null : s)}
                  aria-expanded={isOpen}
                  disabled={!!lock}
                  title={lock ?? undefined}
                  className={cx('group flex w-full items-center gap-3.5 px-5 py-4 text-left transition-colors', isOpen ? 'bg-panel' : lock ? 'cursor-not-allowed opacity-55' : 'hover:bg-sunken/60')}
                >
                  <StepMark n={i + 1} status={st} next={nextTodo === s} />
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-[14px] font-semibold tracking-[-0.005em]', st === 'waiting' ? 'text-mute' : 'text-ink')}>
                      {SC_TITLES[s]}
                      {s === 'who' && <span className="ml-2 rounded-full border border-accent/30 bg-accent-soft px-1.5 py-px align-[1px] text-[10px] font-semibold uppercase tracking-wider text-accent-ink">Result</span>}
                      {fromForm[s] && <span className="sp-fromform"><Check size={10} strokeWidth={3} /> From client form</span>}
                    </span>
                    {!isOpen && <span className={cx('mt-0.5 block truncate text-[12.5px]', lock ? 'text-mute' : st === 'warn' || (s === 'where' && st === 'todo') ? 'text-warn' : nextTodo === s ? 'font-medium text-accent-ink' : 'text-mute')}>{lock ?? summary[s]}</span>}
                  </span>
                  {!isOpen && !lock && visual[s]}
                  {lock
                    ? <Lock size={14} className="shrink-0 text-mute" aria-hidden />
                    : isOpen
                    ? <ChevronDown size={15} className="shrink-0 text-mute" />
                    : <ChevronRight size={15} className="shrink-0 text-mute transition-transform duration-150 group-hover:translate-x-0.5" />}
                </button>
                {isOpen && (
                  <div
                    className="dp-step-body sp-step-body"
                    onPointerDownCapture={() => (s === 'when' ? markSeen('when') : undefined)}
                  >
                    {content[s]}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <footer className="sp-foot">
          <div className="min-w-0 flex-1 [&>p]:mb-0">
          {!located ? (
            <p className="mb-2 text-[12.5px] leading-snug text-ink-2">
              To continue:{' '}
              <button className="font-semibold text-accent-ink underline-offset-2 hover:underline" onClick={() => setOpen('where')}>pick {whereTodo}</button>
            </p>
          ) : !mixOk ? (
            <p className="mb-2 text-[12.5px] leading-snug text-ink-2">
              To continue:{' '}
              <button className="font-semibold text-accent-ink underline-offset-2 hover:underline" onClick={() => setOpen('who')}>make the shopper mix add up to 100%</button>
            </p>
          ) : nextTodo ? (
            <p className="mb-2 text-[12.5px] leading-snug text-ink-2">
              To continue:{' '}
              <button className="font-semibold text-accent-ink underline-offset-2 hover:underline" onClick={() => setOpen(nextTodo)}>
                {nextTodo === 'occasion' ? 'choose the occasion (step 2)' : 'check when and how busy (step 3)'}
              </button>
            </p>
          ) : stillToDo.length > 0 ? (
            <p role="status" className="mb-2 text-[12.5px] leading-snug text-warn">{stillToDo.join(' ')}</p>
          ) : (
            <p className="dp-fade-up mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-ok"><Check size={13} strokeWidth={3} /> Ready to simulate</p>
          )}
          </div>
          {/* Only where the receipt (with its "Continue to simulate") is hidden: one way forward at a time. */}
          <div className="sp-foot-go flex shrink-0 items-center gap-2">
            <Button
              variant={canGo ? 'primary' : 'secondary'}
              disabled={!canGo}
              title={nextTodo === 'occasion' ? 'Choose the occasion first (step 2)' : nextTodo === 'when' ? 'Check when and how busy first (step 3)' : stillToDo.join(' ') || undefined}
              className="group h-10 px-4 text-[13.5px]"
              onClick={() => goto('simulation')}
            >
              Continue to simulation <ArrowRight size={15} className="transition-transform duration-150 group-hover:translate-x-0.5" />
            </Button>
          </div>
        </footer>
      </section>

      <details className="sp-advanced group">
        <summary>
          <SlidersHorizontal size={14} className="text-mute" />
          <span className="font-semibold text-ink">Advanced settings</span>
          <span className="hidden text-mute sm:inline">For modellers: shopper behaviour, store capacity, repeat runs</span>
          <ChevronRight size={15} className="ml-auto text-mute transition-transform duration-150 group-open:rotate-90" />
        </summary>
        <div className="sp-advanced-body">
          <MissionTable />
          <ModelSettings />
        </div>
      </details>
      </div>
      <PersonaReceipt
        steps={SC_STEPS.map((s) => ({ id: s, title: SC_TITLES[s], status: status[s], open: open === s, locked: !!lockedBy[s] }))}
        onOpen={(s) => setOpen(s as ScStep)}
        mix={shownMix}
        mixWaiting={status.who === 'waiting'}
        canGo={canGo}
        expected={demand.expectedVisitors}
        hours={demand.hours}
        scenarioId={sc.id}
        scenarioName={sc.name}
        facts={[
          ['Location', on ? (ctx.mrtStation ?? AREA_PROFILES[areaOf(ctx)].label) : 'Not adjusted'],
          ['Setting', site ?? '—'],
          ['Hours', `${hh(opening.open)}–${hh(opening.close)}`],
          ['Occasion', dayDone ? preset.label : '—'],
          ['Window', demand.window],
        ]}
      />
      </div>
      <div className="h-8" />
      </div>
    </PageBody>
  );
}

type ScStep = 'where' | 'occasion' | 'when' | 'who';
const SC_STEPS: ScStep[] = ['where', 'occasion', 'when', 'who'];
const SC_TITLES: Record<ScStep, string> = { where: 'Where is the store?', occasion: "What's the occasion?", when: 'When and how busy', who: 'Who comes' };

/** Opens the next step; primary when this step is done, so it is the obvious move. */
function NextStep({ onClick, done, label, disabled, title }: { onClick: () => void; done: boolean; label: string; disabled?: boolean; title?: string }) {
  return (
    <Button variant={done ? 'primary' : 'secondary'} size="sm" className="mt-4 w-full sm:w-auto" onClick={onClick} disabled={disabled} title={title}>
      {label} <ArrowRight size={13} />
    </Button>
  );
}

/** Which of steps 2 and 3 the designer has looked at, per scenario. View state, kept in this browser only. */
function useSeenSteps(scenarioId: string): [{ day: boolean; when: boolean }, (k: 'day' | 'when') => void] {
  const key = `twinkle.scenarioSeen.${scenarioId}`;
  const read = () => {
    try { return { day: false, when: false, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return { day: false, when: false }; }
  };
  const [seen, setSeen] = useState(read);
  const [forId, setForId] = useState(scenarioId);
  if (forId !== scenarioId) { setForId(scenarioId); setSeen(read()); }
  const mark = (k: 'day' | 'when') => {
    if (seen[k]) return;
    const nextSeen = { ...seen, [k]: true };
    setSeen(nextSeen);
    try { localStorage.setItem(key, JSON.stringify(nextSeen)); } catch { /* storage unavailable */ }
  };
  return [seen, mark];
}

/* ------------------------------------------------------------------ */
/* Scenario selector and store context strip                           */
/* ------------------------------------------------------------------ */

/** The store's context in a few lines: location, setting and opening hours (categories are set in Design). */
export function ContextStrip() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const store = useProject.getState();
  const area = areaOf(ctx);
  const site: SiteType = ctx.siteType ?? 'other';
  const opening = openingOf(ctx);
  const sc = selectActiveScenario(project);
  const on = sc.adjustForContext === true;
  const hours = Array.from({ length: 25 }, (_, h) => h);

  return (
    <div>
      <div className={cx('mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3', on ? 'border-accent/30 bg-accent-soft/50' : 'border-line bg-sunken/50')}>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => store.patchScenario(sc.id, { adjustForContext: !on })}
          className="flex items-center gap-2.5 text-left"
        >
          <span className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors', on ? 'bg-accent' : 'bg-line-strong')}>
            <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-panel shadow-panel transition-all', on ? 'left-[18px]' : 'left-0.5')} />
          </span>
          <span className="text-[13.5px] font-semibold text-ink">Adjust for location and time</span>
          <Badge tone={on ? 'accent' : 'neutral'}>{on ? 'On' : 'Off'}</Badge>
        </button>
        <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink-2">
          {on ? 'Location, setting and time of day change how many people come and why.' : 'Same crowd all day; location is ignored.'}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={<>Location (MRT region) <SourceChip from={ctx.from?.mrtStation} /></>}>
          <StationPicker />
          {on && !ctx.mrtStation && !ctx.areaType && <span className="mt-1 block text-[11.5px] text-warn">Pick the nearest MRT station to continue.</span>}
        </Field>
        <Field label={<>Store is in <SourceChip from={ctx.from?.siteType} /></>}>
          <Select value={ctx.siteType ?? ''} onChange={(e) => store.patchContext({ siteType: e.target.value as SiteType })} aria-label="Store is in">
            {!ctx.siteType && <option value="" disabled>Choose where the store is…</option>}
            {SITE_ORDER.map((id) => <option key={id} value={id}>{SITE_PROFILES[id].label}</option>)}
          </Select>
          {on && !ctx.siteType && <span className="mt-1 block text-[11.5px] text-warn">Pick where the store is to continue.</span>}
        </Field>
        <Field label={<>Opening hours <SourceChip from={ctx.from?.openingHours} /></>}>
          <div className="flex items-center gap-1.5">
            <Select aria-label="Opens" value={opening.open} onChange={(e) => store.patchContext({ openingHours: { open: Number(e.target.value), close: Math.max(Number(e.target.value) + 1, opening.close) } })}>
              {hours.slice(0, 24).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select>
            <span className="text-mute">–</span>
            <Select aria-label="Closes" value={opening.close} onChange={(e) => store.patchContext({ openingHours: { open: Math.min(opening.open, Number(e.target.value) - 1), close: Number(e.target.value) } })}>
              {hours.slice(1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select>
          </div>
          <span className="mt-1 block text-[11.5px] text-mute">
            Most Singapore malls open {hh(DEFAULT_OPENING.open)}–{hh(DEFAULT_OPENING.close)}.
            <InfoTip label="About the usual opening hours" width={280}><span className="block text-[12px] leading-snug text-ink-2">The usual mall day, e.g. Causeway Point opens 10am–10.30pm. The shoppers-per-hour figure is worked out over this 12-hour day.</span><SourceList keys={['timeoutCP', 'fctCausewayPoint']} /></InfoTip>
            {(opening.open !== DEFAULT_OPENING.open || opening.close !== DEFAULT_OPENING.close) && (
              <button type="button" className="ml-1 text-accent-ink underline" onClick={(e) => { e.preventDefault(); store.patchContext({ openingHours: { ...DEFAULT_OPENING } }); }}>Use these</button>
            )}
          </span>
        </Field>
      </div>
      <div className={cx('soft-inset mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-3 py-2 text-[12px] leading-relaxed', !on && 'opacity-60')}>
        <span className="flex items-center gap-1">
          {ctx.siteType
            ? <span><b className="text-ink">{SITE_PROFILES[site].label}:</b> <span className="text-ink-2">{SITE_PROFILES[site].effect}</span></span>
            : <span><b className="text-ink">Store setting:</b> <span className="text-mute">not chosen yet</span></span>}
          <InfoTip label="About this store setting" width={320}>
            <span className="block text-[12px] leading-snug text-ink-2">{SITE_PROFILES[site].description} It changes why people come (the mix), and a little how many: the starting number of shoppers is set for each setting (step 3, When and how busy).</span>
            {site !== 'other' && <SourceList keys={SITE_PROFILES[site].sources} note={SITE_PROFILES[site].sources.length ? 'The sources back the direction of the change; the exact amounts are estimates.' : undefined} />}
          </InfoTip>
        </span>
        <span className="flex flex-wrap items-center gap-1">
          <span><b className="text-ink">Area:</b> <span className="text-ink-2">{AREA_PROFILES[area].label}</span> <span className="text-mute">{ctx.areaType ? '(set by hand)' : ctx.mrtStation ? `(from ${ctx.mrtStation})` : '(no MRT picked)'}</span></span>
          {ctx.areaType && <button className="text-accent-ink underline" onClick={() => store.patchContext({ areaType: null })}>Use {ctx.mrtStation ?? 'detected'}</button>}
          <InfoTip label="About this area" width={320}>
            <span className="block text-[12px] leading-snug text-ink-2">{AREA_PROFILES[area].justification} The area changes how many people come, when, and why.</span>
            <SourceList refs={AREA_PROFILES[area].sources.map((s) => ({ short: s.label, url: s.url }))} note="How many come and when is measured from LTA station data; the shift in why they come is an estimate." />
          </InfoTip>
        </span>
        {!on && <span className="text-[11.5px] text-mute">Ignored while “Adjust for location and time” is off.</span>}
      </div>
      {(ctx.openingHours?.open ?? DEFAULT_OPENING.open) >= (ctx.openingHours?.close ?? DEFAULT_OPENING.close) && <p className="mt-2 text-[11px] text-bad">Opening hours must close after they open.</p>}
    </div>
  );
}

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
  // Every bar gets the same whole-pixel width. Sharing the row with flex alone gives fractional widths (e.g. 15.4 px)
  // that the browser rounds to 15 or 16, so bars look uneven.
  const row = useRef<HTMLDivElement>(null);
  const [barW, setBarW] = useState<number | null>(null);
  const perDay = chart.days[0]?.bars.length ?? 1;
  const gap = week ? 1 : 6;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => setBarW(Math.max(2, Math.floor((el.clientWidth - gap * (perDay - 1)) / perDay)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [perDay, gap]);
  return (
    <div className={cx('relative flex min-w-0 flex-1', week ? 'gap-2' : '')} role="group" aria-label="Expected arrivals per hour">
      <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ top: 8 }} />
      <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ top: 8 + height / 2 }} />
      {chart.days.map((d, di) => (
        <div key={di} className="min-w-0 flex-1">
          <div ref={di === 0 ? row : undefined} className={cx('relative z-[1] flex items-end border-b border-line', week ? 'gap-px' : 'gap-1.5')} style={{ height: height + 8 }}>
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
                  className={cx('rounded-t-[3px] transition-colors', barW === null && 'w-full', b.inRun ? 'bg-accent-ink' : 'bg-line-strong/50', chart.pickStart && 'group-hover:bg-accent')}
                  style={{ height: `${Math.max(4, (b.rate / chart.max) * height)}px`, ...(barW !== null && { width: barW }) }}
                />
              </button>
            ))}
          </div>
          {week ? (
            <div className="mt-1 text-center text-[10.5px] font-medium text-mute">{d.name}</div>
          ) : (
            <>
              <div className="mt-1 flex gap-1.5">
                {d.bars.map((b) => <span key={b.hour} className={cx('tnum min-w-0 flex-1 text-center text-[10.5px]', b.inRun ? 'font-semibold text-accent-ink' : 'text-faint')}>{b.hour}</span>)}
              </div>
              <DaylightStrip hours={d.bars.map((b) => b.hour)} />
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Morning to night under the hour axis: an ombré line coloured by daylight in Singapore (sunrise about 07:00,
 * sunset about 19:15 all year), with a sunrise, sun, sunset and moon marker on the hours where they fall.
 */
const SKY = { night: '#7b86a3', twilight: '#e8b98f', day: '#efd98a' } as const;
const skyOf = (h: number) => (h >= 8 && h <= 17 ? 'day' : h === 7 || h === 18 || h === 19 ? 'twilight' : 'night');
function DaylightStrip({ hours }: { hours: number[] }) {
  const night = hours.find((h) => h >= 21) ?? hours.find((h) => h <= 5);
  const marks: Record<number, { Icon: typeof Sun; label: string }> = {
    7: { Icon: Sunrise, label: 'Sunrise' },
    13: { Icon: Sun, label: 'Midday' },
    19: { Icon: Sunset, label: 'Sunset' },
    ...(night !== undefined && { [night]: { Icon: Moon, label: 'Night' } }),
  };
  return (
    <div className="mt-1.5" title="Daylight in Singapore: sunrise about 07:00, sunset about 19:15" aria-hidden>
      {/* One continuous ombré line: a colour stop at the middle of each hour, blended in between. */}
      <div
        className="h-1.5 w-full rounded-full"
        style={{ background: `linear-gradient(to right, ${hours.map((h, i) => `${SKY[skyOf(h)]} ${(((i + 0.5) / hours.length) * 100).toFixed(1)}%`).join(', ')})` }}
      />
      <div className="flex gap-1.5">
        {hours.map((h) => {
          const m = marks[h];
          return <span key={h} className="flex min-w-0 flex-1 justify-center">{m && <m.Icon size={12} className="mt-0.5 text-mute" />}</span>;
        })}
      </div>
    </div>
  );
}

export function TimeFrame() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const store = useProject.getState();
  const patch = (p: Partial<Scenario>) => store.patchScenario(sc.id, p);
  const demand = buildDemand(sc, demandContext(project));
  const opening = demand.opening;
  const chart = arrivalChart(sc, demandContext(project));
  // The scale fits at least a "high" crowd in this store, so a normal day shows shorter bars than a promotion.
  const scaleFloor = arrivalChart({ ...sc, crowd: { level: 'high', arrivalsPerHour: crowdArrivals('high', project.context.siteType) } }, demandContext(project)).max;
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
  const cap = storeCapacity(sc, project.floorPlan);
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
  // The box shows the average per open hour actually simulated for the day shown (weekdays for a week); the stored
  // rate is the district-neutral base, so typing a number divides out the district's factor.
  const shownDay: 'weekday' | 'weekend' = kind !== 'week' && sc.dayType === 'weekend' ? 'weekend' : 'weekday';
  const factor = demand.volume[shownDay];
  // A typed number replaces the crowd with the designer's own (scaled like a built-in one), so divide by that factor.
  const typedFactor = buildDemand({ ...sc, crowd: { level: 'custom', arrivalsPerHour: sc.crowd.arrivalsPerHour } }, demandContext(project)).volume[shownDay];
  const shownRate = Math.round(sc.crowd.arrivalsPerHour * factor);
  // A scenario brings its crowd level; a number typed in (or from AI or counts) is "own" until reset.
  const own = sc.crowd.level === 'custom';
  const presetDef = SCENARIO_PRESETS.find((p) => p.id === sc.preset) ?? SCENARIO_PRESETS[0];
  const presetLevel = presetDef.crowd === 'custom' ? 'moderate' : presetDef.crowd;
  const presetRate = crowdArrivals(presetLevel, project.context.siteType);
  // The starting figure for this store setting: the mall reference, a step up or down, and its sources (baseRate.ts).
  const base = SITE_BASE[project.context.siteType ?? 'other'];
  const siteLabel = project.context.siteType && project.context.siteType !== 'other' ? SITE_PROFILES[project.context.siteType].label.toLowerCase() : null;
  // The area multipliers and hourly pattern come from LTA station data whenever location and time are applied.
  const ltaRef = demand.adjusted ? [{ short: LTA_SOURCE.label, url: LTA_SOURCE.url }] : [];
  // What the number is scaled by: the store's size (against an average mall unit) and, with adjustments on, its station or area.
  const floorArea = demandContext(project).floorAreaM2 ?? 0;
  const place = placeVolume(project.context);
  const placeName = place.place === 'station' && project.context.mrtStation ? `${project.context.mrtStation} station` : AREA_PROFILES[demand.area].label;
  const sizeNote = demand.size !== 1 ? `This store is about ${Math.round(floorArea)} m² against an average unit of ${AVERAGE_UNIT_M2} m², so ×${demand.size.toFixed(2)}. ` : '';
  // With a client form's visitors a day for this day type, the reset goes back to the form's figure (spread over the
  // run's hours, as when the form was applied), not the built-in one.
  const fromForm = formCrowd(sc, openingOf(project.context));
  const resetCrowd = () => fromForm
    ? patch({ crowd: fromForm.crowd, from: { ...sc.from, crowd: fromForm.from } })
    : patch({ crowd: { level: presetLevel, arrivalsPerHour: presetRate } });
  const dayTag = kind === 'week' ? 'Weekdays shown' : shownDay === 'weekend' ? 'Weekend' : 'Weekday';
  const setRate = (v: number) => patch({ crowd: { level: 'custom', arrivalsPerHour: Math.round((Math.max(1, Math.round(v)) / typedFactor) * 100) / 100 } }); // a hand-set rate is an assumption
  // Shown per hour or per day (a view choice, remembered in this browser). A day is the opening hours, or 12 h when
  // shaping is off; the stored rate stays per hour.
  const [unit, setUnitState] = useState<'hour' | 'day'>(() => {
    try { return localStorage.getItem('twinkle.crowdUnit') === 'day' ? 'day' : 'hour'; } catch { return 'hour'; }
  });
  const setUnit = (u: 'hour' | 'day') => {
    setUnitState(u);
    try { localStorage.setItem('twinkle.crowdUnit', u); } catch { /* storage unavailable */ }
  };
  const perDay = unit === 'day';
  const dayHours = demand.adjusted ? opening.close - opening.open : DURATION_HOURS.day;
  const per = perDay ? dayHours : 1;
  // From the unrounded rate, so 20,000 a day (1,666.7 an hour) shows as 20,000, not 1,667 × 12.
  const shownCount = Math.round(sc.crowd.arrivalsPerHour * factor * per);
  const fmt = (n: number) => n.toLocaleString();
  const unitWord = perDay ? 'a day' : 'an hour';
  // The client form's own visitors a day, beside the app's day total (which is the hourly rate over the open hours).
  const dayNote = formDayNote(sc, shownRate, dayHours);

  return (
    <div className="min-w-0">
      <Segmented
        block
        value={kind}
        onChange={(v) => setKind(v)}
        options={[
          { value: 'hour', label: '1 hour' },
          { value: 'day', label: 'Full day' },
          { value: 'week', label: 'One week' },
          { value: 'custom', label: 'Pick hours' },
        ]}
      />
      {/* The run window itself is shown once, in "This run" below; this row is only for choosing hours. */}
      {ranged && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-ink-2">
        {/* From – to, like the opening hours. One hour: either end moves the hour. Pick hours: any window. */}
        {kind === 'hour' && (
          <span className="flex items-center gap-1.5">
            <span className="w-24"><Select aria-label="Hour starts" value={start} onChange={(e) => patch({ startHour: Number(e.target.value) })}>
              {clock.slice(0, -1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select></span>
            <span className="text-mute">–</span>
            <span className="w-24"><Select aria-label="Hour ends" value={start + 1} onChange={(e) => patch({ startHour: Number(e.target.value) - 1 })}>
              {clock.slice(1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select></span>
          </span>
        )}
        {kind === 'custom' && (
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="w-24"><Select aria-label="From" value={start} onChange={(e) => { const f = Number(e.target.value); setWindow(f, Math.max(f + 1, end)); }}>
              {clock.slice(0, -1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select></span>
            <span className="text-mute">–</span>
            <span className="w-24"><Select aria-label="To" value={end} onChange={(e) => setWindow(start, Number(e.target.value))}>
              {clock.filter((h) => h > start).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </Select></span>
            <span className="tnum text-mute">({end - start} h)</span>
          </span>
        )}
        <span className="text-[11.5px] text-faint">or click a bar below</span>
      </div>}

      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink">
          People arriving each hour <SourceChip from={sc.from?.window} />
        </span>
        {/* A week already has both, and with shaping off the day changes nothing, so the choice only shows when it matters. */}
        {demand.adjusted && kind !== 'week' && (
          <Segmented size="sm" value={sc.dayType === 'weekend' ? 'weekend' : 'weekday'} onChange={(v) => patch(dayTypePatch(sc, v, opening))} options={[{ value: 'weekday', label: 'Weekday' }, { value: 'weekend', label: 'Weekend' }]} />
        )}
      </div>
      <ArrivalBars chart={chart} floor={scaleFloor} onPick={pickStart} />
      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-mute">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent-ink" /> Simulated</span>
        {chart.days.some((d) => d.bars.some((b) => !b.inRun)) && <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-line-strong/50" /> Not simulated</span>}
        {chart.pickStart && !demand.adjusted && <span className="text-faint">The crowd is steady, so the time you pick doesn't change the result.</span>}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="soft-inset min-w-0 rounded-xl p-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-mute">
            Shoppers
            <InfoTip label="Where this number comes from" width={330}>
              <span className="block text-[12px] leading-snug text-ink-2">
                {!own && <span className="mb-1 block"><b>Based on:</b> {[presetDef.label, ...(demand.adjusted ? [AREA_PROFILES[demand.area].label, dayTag] : [])].join(' · ')}</span>}
                {own
                  ? 'Your own number, e.g. from door counts. '
                  : `A ${presetLevel === 'high' ? 'busy day (promotion, collaboration or festive period)' : presetLevel === 'low' ? 'quiet day' : 'normal day'} is ${presetRate} shoppers an hour for an average store (${AVERAGE_UNIT_M2} m²)${siteLabel ? ` (${siteLabel})` : ''} in an average district${presetLevel === 'moderate' ? '' : `, ${presetLevel === 'high' ? '1.6 times' : 'a third of'} a normal day's ${base.normal}`}. `}
                {sizeNote}
                {demand.adjusted
                  ? (crowdIsWhole(sc)
                    ? 'It already describes this store, so only the day and hours shape it. '
                    : `${placeName} is ×${place.volume.weekday} on weekdays and ×${place.volume.weekend} at weekends, against the reference malls' stations (softened), averaged over opening hours. ${own ? 'If you change the store, station or day, your number is scaled the same way.' : ''}`)
                  : 'With “Adjust for location and time” off, it is used every hour, whatever the location or day.'}
              </span>
              {!own && <span className="mt-1.5 block text-[11.5px] leading-snug text-mute">{base.why}{base.floor && <span className="mt-1 block"><b className="font-semibold">Check:</b> {base.floor}</span>}</span>}
              {own && sc.crowd.source === 'ai-suggested'
                ? <SourceList refs={[{ short: 'AI estimate for this scenario (not a published source)' }, ...ltaRef]} />
                : own
                  ? <SourceList refs={[{ short: sc.crowd.source === 'observed' ? 'Your observed counts' : 'Your own number' }, ...ltaRef]} />
                  : <SourceList keys={[...base.sources, ...(presetLevel === 'high' ? BUSY_SOURCES : [])]} refs={ltaRef} note={`${demand.adjusted ? 'LTA gives the area multipliers. ' : ''}The mall figures measure the reference; the step for the store setting is a judgement with sources for its direction.${presetLevel === 'high' ? ' A busy day is 1.6 times a normal one: the busiest day of the year was expected 63% above an average one (ShopperTrak), so this is a ceiling.' : presetLevel === 'low' ? ' A quiet day as a third of a normal one is a judgement.' : ''} Count shoppers at the door for an hour to replace it.`} />}
            </InfoTip>
            {own && (sc.crowd.source === 'ai-suggested' ? <StatusBadge status="ai-suggested" /> : sc.crowd.source === 'observed' ? <Badge tone="ok">Observed</Badge> : <Badge tone="accent">Your number</Badge>)}
            <SourceChip from={sc.from?.crowd} showRaw />
          </div>
          <div className="mt-2 flex justify-start">
            <Segmented size="sm" value={unit} onChange={setUnit} options={[{ value: 'hour', label: 'Per hour' }, { value: 'day', label: 'Per day' }]} />
          </div>
          {own ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Button aria-label="Fewer shoppers" onClick={() => setRate(shownRate - 10)}><Minus size={14} /></Button>
              <NumberInput className="w-28 [&_input]:text-center [&_input]:text-[18px] [&_input]:font-semibold" value={shownCount} min={1} max={2000 * per} step={10 * per} decimals={0} onChange={(v) => setRate(v / per)} aria-label={perDay ? 'Shoppers per day' : 'Shoppers per hour'} />
              <Button aria-label="More shoppers" onClick={() => setRate(shownRate + 10)}><Plus size={14} /></Button>
              <span className="text-mute">{unitWord}</span>
            </div>
          ) : (
            <div className="tnum mt-1 text-[17px] font-semibold text-ink">About {fmt(shownCount)} {unitWord}</div>
          )}
          <div className="tnum mt-1 leading-snug text-ink-2">
            {perDay
              ? <>{shownDay === 'weekend' ? 'A weekend day' : 'A weekday'}, {demand.adjusted ? `${hh(opening.open)}–${hh(opening.close)}` : '12 hours'} (about {fmt(shownRate)} an hour).</>
              : !demand.adjusted
                ? 'The same every hour.'
                : <>Average {shownDay === 'weekend' ? 'at weekends' : 'on weekdays'}; busier at peak times (see chart).</>}
            {demand.adjusted && kind === 'week' && <> Weekends about {fmt(Math.round(sc.crowd.arrivalsPerHour * demand.volume.weekend * per))} {unitWord}.</>}
            {own && sc.crowd.range && <span className="text-mute"> AI range {fmt(Math.round(sc.crowd.range.low * factor * per))}–{fmt(Math.round(sc.crowd.range.high * factor * per))}.</span>}
          </div>
          {dayNote && (dayNote.form || (perDay && dayNote.why)) && (
            <div className="mt-1 text-[11.5px] leading-snug text-mute">
              {dayNote.form && <span className="font-semibold text-ink-2">{dayNote.form}</span>}
              {perDay && dayNote.why && <>{dayNote.form ? ' · ' : ''}{dayNote.why}</>}
            </div>
          )}
          {/* Nothing to reset to when the number already is the form's. */}
          {own && (fromForm
            ? !(sc.from?.crowd?.kind === 'client-form' && sc.crowd.arrivalsPerHour === fromForm.crowd.arrivalsPerHour) && (
              <button className="mt-1.5 flex items-center gap-1 text-[11.5px] text-accent-ink underline" onClick={resetCrowd}>
                <RotateCcw size={11} /> Use the client form&apos;s number ({fromForm.perDay.toLocaleString('en-GB')} a typical {fromForm.typical})
              </button>
            )
            : <button className="mt-1.5 flex items-center gap-1 text-[11.5px] text-accent-ink underline" onClick={resetCrowd}><RotateCcw size={11} /> Use the {presetDef.label.toLowerCase()} number</button>
          )}
          {!own && (
            <button className="mt-1.5 text-[11.5px] text-accent-ink underline" onClick={() => patch({ crowd: { level: 'custom', arrivalsPerHour: sc.crowd.arrivalsPerHour } })}>
              Enter my own number
            </button>
          )}
        </div>
        <div className="soft-inset rounded-xl p-3 text-[12px]">
          <div className="flex items-center gap-1 text-mute">
            This run
            <InfoTip label="How this run is counted" width={280}>
              <span className="block text-[12px] leading-snug text-ink-2">
                The simulation is repeated {reps} times with different shoppers and the results are averaged, so one unusual run doesn't skew them.
              </span>
              <SourceList keys={['sargent2013']} />
            </InfoTip>
          </div>
          <div className="tnum mt-1 text-[17px] font-semibold text-ink">{demand.window}</div>
          <div className="tnum mt-1 text-ink-2">About {(Math.round(demand.expectedVisitors / 10) * 10).toLocaleString()} visitors</div>
          <div className={cx('tnum mt-0.5 text-[11.5px]', inStoreAtPeak > cap ? 'text-warn' : 'text-mute')}>
            {inStoreAtPeak > cap
              ? `Up to ${inStoreAtPeak} at once, over the limit of ${cap}: some wait outside`
              : `Up to ${inStoreAtPeak} inside at once (limit ${cap}${capacityIsOwn(sc) ? '' : ', fire code'})`}
          </div>
        </div>
      </div>
    </div>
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
  const demand = buildDemand(sc, demandContext(project));
  // The mix simulated shoppers actually use: the sliders' mix tilted by district, store setting and day (adjustments on).
  const week = sc.duration.kind === 'week';
  const dk = sc.dayType === 'weekend' ? 'weekend' : 'weekday';
  const finalMixes = !demand.adjusted ? [] : week
    ? [{ label: 'Mon–Fri', mix: demand.mixByDay.weekday! }, { label: 'Sat–Sun', mix: demand.mixByDay.weekend! }]
    : [{ label: dk === 'weekend' ? 'weekend' : 'weekday', mix: demand.mixByDay[dk] ?? Object.values(demand.mixByDay)[0]! }];
  const site = SITE_PROFILES[project.context.siteType ?? 'other'];
  const custom = sc.preset === 'custom';
  const manual = sc.missionMixSource === 'manual';
  const preset = SCENARIO_PRESETS.find((p) => p.id === sc.preset)!;
  // The mix is worked out from the day, location and setting, so it is shown read-only. "Set my own mix" unlocks the
  // sliders (starting from what is shown); the others rebalance to 100% and location, setting and day stop changing
  // it until it is reset.
  const shown = finalMixes[0]?.mix ?? sc.missionMix;
  const setMix = (m: MissionType, v: number) => patch({ missionMix: setShare(shown, m, v), missionMixSource: 'manual' });
  const resetMix = () => patch({ missionMix: presetMix(preset.id, project.context.retailType), missionMixSource: preset.mixSource });
  const unlock = () => patch({ missionMix: { ...shown }, missionMixSource: 'manual' });
  const why = mixWhy(sc);

  return (
    <div className="mt-4 min-w-0 rounded-xl border border-dashed border-accent/45 bg-accent-soft/30 p-4">
      {(MIX_SOURCE[sc.missionMixSource] !== 'Estimate' || sc.from?.missionMix) && <p className="mb-2 flex items-center gap-1.5 text-[11.5px] text-mute">{MIX_SOURCE[sc.missionMixSource] !== 'Estimate' && <span>{MIX_SOURCE[sc.missionMixSource]}</span>}<SourceChip from={sc.from?.missionMix} /></p>}
      {!manual && (
        <p className="-mt-1 mb-3 flex items-center gap-1.5 text-[11.5px] text-mute">
          <Lock size={11} /> Worked out from steps 1–3.
        </p>
      )}
      <div className="space-y-3.5">
        {MISSION_ORDER.map((m) => (
          <div key={m}>
            <div className="flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-2 font-semibold text-ink">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />
                {MISSIONS[m].label}
              </span>
              <span className="tnum font-semibold">{shown[m]}%</span>
            </div>
            {manual ? (
              <input type="range" min={0} max={100} step={1} value={shown[m]} onChange={(e) => setMix(m, parseInt(e.target.value, 10))} className="mt-1.5 w-full" style={{ accentColor: MISSIONS[m].color }} aria-label={`${MISSIONS[m].label} share`} />
            ) : (
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${MISSIONS[m].label} ${shown[m]}%`}>
                <div className="h-full rounded-full transition-[width]" style={{ width: `${shown[m]}%`, background: MISSIONS[m].color }} />
              </div>
            )}
            {!manual && (
              <div className="mt-1 text-[11px] leading-snug text-mute">
                {sc.missionMixRange && <span className="tnum">Range {sc.missionMixRange[m].low}–{sc.missionMixRange[m].high}% · </span>}
                {sc.missionMixSource === 'ai-suggested' ? 'AI suggestion for this scenario' : presetWhy[m]}
              </div>
            )}
          </div>
        ))}
      </div>
      {manual && !demand.adjusted && total !== 100 && (
        <div className="mt-3 flex items-center gap-2 text-[12px]">
          <Badge tone="bad">Total {total}%</Badge>
          <Button size="sm" onClick={() => store.normaliseScenarioMix(sc.id)}>Make it add up to 100%</Button>
        </div>
      )}


      <div className="soft-inset mt-3 rounded-xl px-3 py-2 text-[11.5px] leading-snug text-ink-2">
        {manual ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1"><b className="text-ink">Your own mix.</b> Used exactly as shown{demand.adjusted ? '; location, setting and day no longer change it' : ''}.</span>
            {!custom && <Button size="sm" variant="ghost" onClick={resetMix}><RotateCcw size={12} /> Use the worked-out mix</Button>}
          </span>
        ) : demand.adjusted ? (
          <span className="block">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-0.5 text-mute">Based on
                <InfoTip label="How your store changes the mix" width={340}>
                  <span className="block text-[12px] leading-snug">
                    <span className="mb-1.5 block text-ink-2">Before adjusting, the {custom ? 'starting' : preset.label} mix is {MISSION_ORDER.map((m) => `${MISSIONS[m].label} ${sc.missionMix[m]}%`).join(', ')}. It is then changed for:</span>
                    <span className="mb-1.5 block text-ink-2"><b>The district.</b> {AREA_PROFILES[demand.area].justification}</span>
                    <span className="mb-1.5 block text-ink-2"><b>The store setting.</b> {site.description} {site.effect}</span>
                    <span className="block text-ink-2"><b>The day.</b> {DAY_PROFILES[dk].justification}</span>
                  </span>
                  <SourceList
                    keys={[...new Set<RefKey>([...(manual ? [] : preset.sources), ...site.sources, ...DAY_PROFILES[dk].sources])]}
                    refs={AREA_PROFILES[demand.area].sources.map((s) => ({ short: s.label, url: s.url }))}
                    note="The sources back the starting mix and the direction of each change; the size of each change is a judgement."
                  />
                </InfoTip>
              </span>
              <Badge tone="neutral">{preset.label}</Badge>
              <Badge tone="neutral">{AREA_PROFILES[demand.area].label}</Badge>
              {site.id !== 'other' && <Badge tone="neutral">{site.label}</Badge>}
              <Badge tone="neutral">{week ? 'Weekdays shown' : finalMixes[0].label === 'weekend' ? 'Weekend' : 'Weekday'}</Badge>
            </span>
            {week && finalMixes[1] && <span className="tnum mt-1 block">Weekends: {MISSION_ORDER.map((m) => `${MISSIONS[m].label} ${finalMixes[1].mix[m]}%`).join(' · ')}</span>}
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-1.5"><span className="text-mute">Based on:</span><Badge tone="neutral">{preset.label}</Badge><span className="text-mute">(location and time are off)</span></span>
        )}
      </div>
      {!manual && (
        <button className="mt-2 flex items-center gap-1.5 text-[11.5px] text-accent-ink underline" onClick={unlock}>
          <SlidersHorizontal size={12} /> Set my own mix
        </button>
      )}

      <WhoWith sc={sc} />

      <div className="mt-4 border-t border-line pt-3">
        <div className="mb-2 text-[13px] font-semibold text-ink">Why this mix</div>
        {custom ? (
          <p className="text-[12.5px] leading-relaxed text-ink-2">
            {sc.notes?.trim() ? <>From your description: <i>“{sc.notes.trim()}”</i>. </> : 'No description yet. '}
            Describe the occasion and ask the AI under <b>Occasion</b> (step 2).
          </p>
        ) : (
          <div className="space-y-2.5 text-[12.5px] leading-relaxed text-ink-2">
            <p className="flex flex-wrap items-center gap-1.5">
              <Badge tone={why.tone}>{why.badge}</Badge>
              <span>{why.text ?? preset.blurb}</span>
              {why.badge === 'Estimate' && (
                <InfoTip label="Where this mix comes from" width={320}>
                  <span className="block text-[12px] leading-snug text-ink-2">{presetRationale}</span>
                  <SourceList keys={preset.sources} note={`${project.context.retailType === 'grocery' ? 'Grocery: measured supermarket trip goals. ' : 'The split inside each pair (quick and planned; browsing and social) is not measured. '}${sc.preset === 'normal' ? '' : 'The direction of the occasion\x27s shift has sources; its size is a judgement.'}`} />
                </InfoTip>
              )}
            </p>
            {why.badge === 'Estimate' && <p className="text-mute">Replace with counts of real shoppers when you have them.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Custom scenario: the designer describes it and the AI estimates how many shoppers come per hour and why they come (the
 * mix), from the store type, location, setting, opening hours, the categories zoned in Design and the description.
 * Category popularity and behaviour belong to the store and are estimated on the Design page, not here. Built-in scenarios use lookup tables and
 * never call the AI. Nothing changes until the designer applies the estimate; applied values are labelled AI-suggested
 * and stay editable. The AI is never called during a run.
 */
function CustomMixPanel({ scenarioId }: { scenarioId: string }) {
  const project = useProject((s) => s.project);
  const sc = project.scenarios.find((x) => x.id === scenarioId)!;
  const ctx = project.context;
  const store = useProject.getState();
  const [asking, setAsking] = useState(false);
  useActivity(asking, 'Estimating with AI');
  const [draft, setDraft] = useState<ContextSuggestion | null>(null);
  const description = sc.notes ?? '';
  const opening = openingOf(ctx);
  const ask = async () => {
    setAsking(true);
    setDraft(null);
    try {
      setDraft(await suggestContext({
        location: ctx.mrtStation ? `${ctx.mrtStation} MRT, Singapore` : 'Singapore',
        storeSetting: SITE_PROFILES[ctx.siteType ?? 'other'].label,
        storeType: storeTypeLabel(ctx),
        categories: ctx.categories.map((c) => c.name),
        categoryDescriptions: ctx.categories.map((c) => c.description?.trim() || null),
        openingHours: `${hh(opening.open)}–${hh(opening.close)}`,
        scenarioDescription: description.trim(),
        dayType: sc.dayType,
        // What the client told us about the store (set-up Store details), so the mix and arrivals fit this store.
        storeNotes: ctx.categoryNotes?.trim() || null,
      }));
    } finally {
      setAsking(false);
    }
  };
  const apply = () => {
    const sg = draft!;
    // The AI's rate already counts the location and the store, so it is used as it is (only shaped across the day).
    // A fallback default is a built-in figure: divide out the size and location factors it will get.
    const demand = buildDemand({ ...sc, crowd: { level: 'custom', arrivalsPerHour: 1 } }, demandContext(project));
    const factor = sg.status === 'ai-suggested' ? 1 : demand.volume[sc.dayType === 'weekend' ? 'weekend' : 'weekday'];
    const scale = (v: number) => Math.round((v / factor) * 100) / 100;
    const a = sg.arrivalsPerHour;
    store.applyContextSuggestion(sc.id, { ...sg, arrivalsPerHour: { base: scale(a.base), low: scale(a.low), high: scale(a.high) } }, { mix: true, categories: false, arrivals: true });
    // Who they come with: the AI's estimate, used as given (no weekend change). Without one, the built-in values stay.
    const g = sg.status === 'ai-suggested' ? sg.groups : null;
    store.patchScenario(sc.id, {
      groups: g ? { byMission: Object.fromEntries(MISSION_ORDER.map((m) => [m, { inGroups: g[m].inGroupsPct / 100, avgSize: g[m].avgSize }])) as Record<MissionType, { inGroups: number; avgSize: number }>, source: 'ai-suggested', rationale: sg.groupsRationale || undefined } : null,
    });
    setDraft(null);
  };
  const last = ctx.contextSuggestion?.inputs.scenarioDescription ? ctx.contextSuggestion : null;
  const noCats = !ctx.categories.length;
  return (
    <div className="space-y-3">
      <Field label="Describe this scenario" hint="What is happening, and who is likely to come? The AI estimates how many shoppers come and why, from this, your store type, location and categories.">
        <textarea
          className="soft-inset w-full rounded-lg px-2 py-1.5 text-[12px] leading-relaxed"
          rows={3}
          value={description}
          placeholder="e.g. Weekend pop-up with a K-pop idol signing; long queue expected at the entrance."
          onChange={(e) => store.patchScenario(sc.id, { notes: e.target.value })}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" onClick={ask} disabled={asking || noCats || description.trim().length < 3}>
          {asking ? <><PixelLoader /> Estimating…</> : <><Bot size={13} /> Estimate with AI</>}
        </Button>
        {noCats && <span className="text-[11.5px] text-warn">Zone at least one category in Design first.</span>}
        {asking && <span className="text-[11.5px] text-mute">This can take up to a minute.</span>}
      </div>
      {last && !draft && (
        <p className="text-[12px] leading-relaxed text-ink-2">
          <Badge tone={last.status === 'ai-suggested' ? 'accent' : 'warn'}>{last.status === 'ai-suggested' ? 'AI estimate in use' : 'Defaults in use (AI unavailable)'}</Badge>
          <span className="mt-1 block">{last.arrivalsRationale}</span>
        </p>
      )}
      {draft && (
        <div className="space-y-3">
          {draft.status === 'default-fallback' ? (
            <Notice tone="warn" title="AI unavailable: neutral defaults">{draft.error}</Notice>
          ) : null}
          <div>
            <div className="text-[11px] font-semibold uppercase text-faint">Shoppers per hour</div>
            <p className="text-[12px] text-ink-2"><b className="tnum text-ink">{draft.arrivalsPerHour.base}</b> <span className="tnum text-mute">(range {draft.arrivalsPerHour.low}–{draft.arrivalsPerHour.high})</span>. {draft.arrivalsRationale}</p>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase text-faint">Why they come</div>
            <table className="w-full text-[12px]"><tbody className="tnum">
              {MISSION_ORDER.map((m) => (
                <tr key={m} className="border-t border-line"><td className="py-1 font-sans"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label}</td><td className="text-right">{draft.missionMix[m].base}%</td></tr>
              ))}
            </tbody></table>
            <p className="mt-1 text-[11.5px] text-mute">{draft.mixRationale}</p>
          </div>
          {draft.groups && (
            <div>
              <div className="text-[11px] font-semibold uppercase text-faint">Who they come with</div>
              <table className="w-full text-[12px]"><tbody className="tnum">
                {MISSION_ORDER.map((m) => (
                  <tr key={m} className="border-t border-line"><td className="py-1 font-sans"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label}</td><td className="text-right">{Math.round(draft.groups![m].inGroupsPct)}% with someone</td><td className="pl-3 text-right text-mute">groups of {draft.groups![m].avgSize.toFixed(1)}</td></tr>
                ))}
              </tbody></table>
              {draft.groupsRationale && <p className="mt-1 text-[11.5px] text-mute">{draft.groupsRationale}</p>}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Discard</Button>
            <Button size="sm" variant="primary" onClick={apply}>Use this estimate</Button>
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
  const cats = project.context.categories;
  const meanBaseline = cats.length ? cats.reduce((t, c) => t + dwellBaselineSec(c), 0) / cats.length : DEFAULT_DWELL_BASELINE.value;
  return (
    <Card
      className="mb-4"
      title={<span className="text-[15px] font-semibold text-ink">Who comes to your store, and why</span>}
      subtitle="Every visitor in the simulation is one of these four kinds of shopper. Your choices below decide how many people come, and how many of each kind."
    >
      <ShopperFaces info={(m) => <InfoTip label={`About ${MISSIONS[m].label} shoppers`}><MissionInfo mission={m} model={sc.model} baselineSec={meanBaseline} /></InfoTip>} />
    </Card>
  );
}

/** How each kind of shopper behaves in numbers, derived from goal (g) and engagement (e). For modellers. */
function MissionTable() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  return (
    <Card className="mt-3" title="Shopper behaviour by mission">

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
        Derived from each mission’s goal orientation (g) and engagement (e). Sources and editable values are below.
      </p>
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
        subtitle={<span className="flex flex-wrap items-center gap-1.5">Every value has a status and a source. <StatusBadge status="sourced" />{counts.sourced} <StatusBadge status="assumption" />{counts.assumption} <StatusBadge status="calibrated" />{counts.calibrated}</span>}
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
          dwell per stop = max({sc.model.global.dwellMinSec.value} s, category baseline × dwell multiplier × (unplanned ? {sc.model.global.unplannedDwellFactor?.value ?? 0.5} : 1) × R), R log-uniform on [1/{sc.model.global.dwellSpread.value}, {sc.model.global.dwellSpread.value}]; up to {Math.round((sc.model.global.crowdDwellCut?.value ?? 0.3) * 100)}% shorter at a crowded fixture
        </div>
        <div className="grid grid-cols-1 gap-x-8 xl:grid-cols-2">
          <div>
            <div className="mb-1 text-[12px] font-semibold">{MISSIONS[paramMission].label}</div>
            <div className="soft-inset tnum mb-2 grid grid-cols-2 gap-x-3 gap-y-0.5 rounded-xl px-3 py-2 text-[11px] text-ink-2">
              <span>Stop chance per pass <b>{(derived.stopChance * 100).toFixed(1)}%</b></span>
              <span>Walking speed <b>{derived.speed.toFixed(2)} m/s</b><span className="text-faint"> (in a group {(derived.speed * (1 - sc.model.global.groupSlowdown.value)).toFixed(2)})</span></span>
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
          <Field label={<>Replications (seeds) <InfoTip label="Why repeat runs" width={260}><span className="block text-[12px] leading-snug text-ink-2">A simulation with random arrivals is run several times and reported as a mean and range, not from one run.</span><SourceList keys={['sargent2013']} /></InfoTip></>} hint="Results report the mean and range over these seeds. Differences smaller than the range are not reported.">
            <NumberInput value={sc.replications ?? DEFAULT_REPLICATIONS} min={1} max={100} step={1} decimals={0} onChange={(v) => patch({ replications: Math.max(1, Math.round(v)) })} />
          </Field>
          <Field
            label={<>Max shoppers in store <InfoTip label="About the fire-code limit" width={280}><span className="block text-[12px] leading-snug text-ink-2">Singapore's Fire Code counts shop floors at 5 m² per person, so the floor area ÷ 5 is the most people allowed inside.</span><SourceList keys={['scdfOccupancy']} /></InfoTip> <SourceChip from={sc.from?.maxConcurrent} /></>}
            hint={capacityIsOwn(sc)
              ? 'Your own number. More arrivals wait at the door.'
              : `Fire-code limit: ${Math.round(storeFloorArea(project.floorPlan))} m² ÷ ${FIRE_CODE_M2_PER_PERSON} m² per person (SCDF Fire Code, shops). More arrivals wait at the door.`}
          >
            <NumberInput value={storeCapacity(sc, project.floorPlan)} min={1} max={2000} step={5} decimals={0} onChange={(v) => patch({ maxConcurrent: Math.round(v), capacitySource: 'manual' })} />
            {capacityIsOwn(sc) && (
              <button className="mt-1 text-[11px] text-accent-ink underline" onClick={() => patch({ capacitySource: 'fire-code' })}>Use the fire-code limit ({fireCodeCapacity(project.floorPlan)})</button>
            )}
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
