/**
 * The Design page's guided panel: four steps, one open at a time, then Continue to Scenario.
 *
 *   1 Store type    what kind of store (required: the AI reads it)
 *   2 Floor plan    walls, entrance, fixtures (checked, not required: imported plans arrive here drawn)
 *   3 Zones         draw a zone over each sales area and say what is sold there (required)
 *   4 Zone demand   review the AI's pull for each zone and confirm it (required)
 *
 * Each step holds the tools and fields for that step only, says what it needs in one line, and ends with the way on.
 * Readiness follows domain/progress.ts designProgress, the same rule Continue to Scenario always had.
 */
import { CashierCheckout } from './CashierCheckout';
import { isCheckoutZone } from '../domain/checkoutArea';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, Circle, Crosshair, Pentagon, Square, SquareDashed } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { goto } from '../components/AppShell';
import { STORE_TYPE_QUESTION, StoreTypeFields, StoreTypeHelp } from '../components/StoreTypePicker';
import { Button, cx } from '../components/ui';
import { SourceChip } from '../components/SourceChip';
import { ZoningReview } from '../components/ZoningReview';
import { storeTypeLabel } from '../domain/categories';
import { bareZones, fixturesOutsideZones, fixtureZone } from '../domain/geometry';
import { FIXTURE_KINDS } from '../domain/catalogue';
import { ZONE_SHAPES } from '../domain/zoneShape';
import { doorType, isDoorKind } from '../domain/doorTypes';
import { DoorTypePicker } from './DoorTypePicker';
import { designProgress, layoutChecks, type DesignProgress } from '../domain/progress';
import { zoneUntold } from '../domain/zoneCategories';
import { useEditor, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { patchZone } from './actions';
import { FLOW_STEPS, openStep, takeRequestedStep, takeZoningFile, useFlow, useSetupReturn, useZoningFile, type FlowStep } from './flowState';
import { ZoningDropCard, ZoningLink } from './ZoningUpload';
import { ZoneExample } from '../components/ZoneExample';
import { GondolaOptions } from './GondolaOptions';
import { LayoutCheckList, PlanSize } from './Inspector';
import { DemandStep, DemandValue, formShare, ZoneFormFacts } from './StoreCategories';
import { Catalogue, entryTool, isEntryActive, TOOLS, type ToolGroup } from './ToolPanel';
import { stepText, useCategoryEstimate, useEstimateSteps } from './useCategoryEstimate';
import { PixelLoader } from '../components/Activity';

export type FlowStatus = 'done' | 'todo' | 'warn' | 'waiting';
type Status = FlowStatus;

const TITLES: Record<FlowStep, string> = { storeType: 'Store type', layout: 'Floor plan', zones: 'Zones', demand: 'Zone demand' };

/** The floor plan is "done" with a boundary and an entrance / exit; with objects but no entrance it is a warning. */
function layoutStatus(p: ReturnType<typeof useProject.getState>['project']): Status {
  const checks = layoutChecks(p).filter((c) => c.id === 'entrance' || c.id === 'walls' || c.id === 'checkout');
  if (checks.every((c) => c.status === 'pass')) return 'done';
  return p.floorPlan.objects.length ? 'warn' : 'todo';
}

/** The step to open when the page opens: the first one still to do (the floor plan only while it is empty). */
export function firstStep(p: DesignProgress, layout: Status): FlowStep | null {
  if (!p.storeType) return 'storeType';
  if ((layout === 'todo' && !p.zoneCount) || !p.checkout) return 'layout';
  if (!p.zones) return 'zones';
  if (!p.demand) return 'demand';
  return null;
}

export function DesignFlow({ className }: { className?: string }) {
  const project = useProject((s) => s.project);
  const p = designProgress(project);
  const layout = layoutStatus(project);
  const est = useCategoryEstimate();
  const estimating = est.estimating || est.stale;
  const open = useFlow((s) => s.open);

  // Opening the page opens the step asked for (the floor plan right after an import), else the first still to do.
  useEffect(() => openStep(takeRequestedStep() ?? firstStep(p, layout)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const status: Record<FlowStep, Status> = {
    storeType: p.storeType ? 'done' : 'todo',
    layout,
    zones: p.zones ? 'done' : 'todo',
    demand: p.demand ? 'done' : !p.storeType || !p.zones ? 'waiting' : 'todo',
  };
  const entrances = project.floorPlan.objects.filter((o) => o.kind === 'entrance').length;
  const walls = project.floorPlan.objects.filter((o) => o.kind === 'wall').length;
  const summary: Record<FlowStep, string> = {
    storeType: p.storeType ? storeTypeLabel(project.context) : 'Not chosen',
    layout: !project.floorPlan.objects.length ? 'Empty' : !entrances ? 'No entrance yet' : !p.checkout ? 'No checkout counter yet' : `${walls} walls · entrance and checkout set`,
    zones: !p.zoneCount ? 'None yet' : p.untoldZones.length ? `${p.untoldZones.length} need${p.untoldZones.length === 1 ? 's' : ''} a name` : `${p.zoneCount} named`,
    demand: p.demand ? 'Reviewed' : status.demand === 'waiting' ? 'After zones' : estimating ? 'Estimating…' : 'Not reviewed',
  };
  // Continue to Scenario glows once when it becomes available (not when the page opens ready).
  const wasReady = useRef(p.ready);
  const [justReady, setJustReady] = useState(false);
  useEffect(() => {
    if (p.ready && !wasReady.current) setJustReady(true);
    if (!p.ready) setJustReady(false);
    wasReady.current = p.ready;
  }, [p.ready]);
  const nextTodo = p.next;
  const fromOverview = useSetupReturn((s) => s.active);
  const editStep = useSetupReturn((s) => s.step);
  const backTo = useSetupReturn((s) => (s.page === 4 ? 'zone demand' : s.page === 3 ? 'store details' : 'overview'));

  // Editing from the start-up overview, Design is only the floor plan and the zones: store type and zone demand are set-up pages.
  // One step at a time: the open one (or, if none, the first still to do).
  const wanted: FlowStep = open ?? nextTodo ?? 'layout';
  // From the overview's Edit floor plan / Edit zones: that one step alone, then Done back to the set-up.
  const steps: readonly FlowStep[] = fromOverview ? [open && SETUP_EDIT_STEPS.includes(open) ? open : editStep] : FLOW_STEPS;
  const current: FlowStep = steps.includes(wanted) ? wanted : steps[0];
  const index = steps.indexOf(current);
  const prev = index > 0 ? steps[index - 1] : null;
  const next = index < steps.length - 1 ? steps[index + 1] : null;
  const body = useRef<HTMLDivElement>(null);
  // A new step starts at its top.
  useEffect(() => { body.current?.scrollTo?.({ top: 0 }); }, [current]);

  const content: Record<FlowStep, ReactNode> = {
    storeType: <StoreTypeStep />,
    layout: <LayoutStep />,
    zones: <ZonesStep p={p} />,
    demand: <DemandStep />,
  };

  return (
    <aside aria-label="Design steps" className={cx('dp-flow flex min-h-0 flex-col overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel', className)}>
      <header className="border-b border-line px-4 pb-3 pt-3">
        {/* Editing from the start-up overview: the way back to it. */}
        {fromOverview && (
          <button type="button" className="mb-2 inline-flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline" onClick={() => goto('import')}>
            <ArrowLeft size={13} /> Back to {backTo}
          </button>
        )}
        <div className="flex items-center gap-3">
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-tight tracking-tight text-ink">Design your store</h1>
          {!fromOverview && <span className="tnum shrink-0 text-[11.5px] text-mute">Step {index + 1} of {steps.length}</span>}
        </div>
        {/* The steps as a bar: each segment fills when its step is done, the current one is outlined; any can be opened. */}
        {!fromOverview && <nav className="mt-2.5 flex gap-1" aria-label="Design steps">
          {steps.map((step, i) => (
            <button
              key={step}
              type="button"
              onClick={() => openStep(step)}
              aria-current={step === current ? 'step' : undefined}
              title={`${i + 1}. ${TITLES[step]}: ${summary[step]}`}
              className={cx('dp-seg h-1.5 flex-1 overflow-hidden rounded-full bg-line', step === current && 'ring-2 ring-accent/35 ring-offset-1 ring-offset-panel')}
            >
              <span className={status[step] === 'warn' ? 'bg-warn/60' : 'bg-accent'} style={{ transform: `scaleX(${status[step] === 'done' || status[step] === 'warn' ? 1 : 0})` }} />
              <span className="sr-only">{TITLES[step]}</span>
            </button>
          ))}
        </nav>}
      </header>

      <div ref={body} className="min-h-0 flex-1 overflow-y-auto" data-step={current}>
        <div className="flex items-center gap-3 px-4 pb-1 pt-4">
          <StepMark n={index + 1} status={status[current]} next={false} />
          <h2 className="text-[16px] font-semibold tracking-tight text-ink">{TITLES[current]}</h2>
        </div>
        <div className="dp-step-body px-4 pb-4">{content[current]}</div>
      </div>

      {/* Back and on; the last step continues to Scenario once Design is ready, else names what is left. */}
      <footer className="flex gap-2 border-t border-line bg-sunken/60 px-4 py-3">
        {prev && (
          <Button className="h-10 shrink-0 px-3 text-[13px]" onClick={() => openStep(prev)} aria-label={`Back to ${TITLES[prev]}`}>
            <ArrowLeft size={15} /> Back
          </Button>
        )}
        {next ? (
          <Button variant={status[current] === 'done' ? 'primary' : 'secondary'} className="group h-10 min-w-0 flex-1 text-[13px]" onClick={() => openStep(next)}>
            Next: {TITLES[next]} <ArrowRight size={15} className="transition-transform duration-150 group-hover:translate-x-0.5" />
          </Button>
        ) : fromOverview ? (
          <Button variant="primary" className="group h-10 min-w-0 flex-1 text-[13px]" onClick={() => goto('import')}>
            <Check size={15} strokeWidth={2.5} /> Done
          </Button>
        ) : !p.ready && nextTodo ? (
          <Button className="group h-10 min-w-0 flex-1 text-[13px]" onClick={() => openStep(nextTodo)} title="Open the step that is still to do">
            <span className="text-mute">Still to do:</span> {nextTodo === 'storeType' ? 'choose the store type' : nextTodo === 'layout' ? 'add a checkout counter' : nextTodo === 'zones' ? (p.zoneCount ? 'name every zone' : 'add your zones') : estimating ? 'wait for the demand estimate' : 'review zone demand'}
          </Button>
        ) : (
          <Button
            variant={p.ready ? 'primary' : 'secondary'}
            disabled={!p.ready}
            className={cx('group h-10 min-w-0 flex-1 text-[13.5px]', justReady && 'dp-ready')}
            onClick={() => { useProject.getState().markDesignDone(); goto('scenario'); }}
          >
            Continue to Scenario <ArrowRight size={15} className="transition-transform duration-150 group-hover:translate-x-0.5" />
          </Button>
        )}
      </footer>
    </aside>
  );
}

/** The steps Design shows when opened from the start-up overview to edit. */
const SETUP_EDIT_STEPS: readonly FlowStep[] = ['layout', 'zones'];

export function StepMark({ n, status, next }: { n: number; status: Status; next: boolean }) {
  // A step finished while the page is open gets a small pop and its tick drawn in; one already done does not.
  const was = useRef(status);
  const [pop, setPop] = useState(false);
  useEffect(() => {
    if (status === 'done' && was.current !== 'done') setPop(true);
    was.current = status;
  }, [status]);
  if (status === 'done') {
    return (
      <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-white', pop && 'dp-pop')} onAnimationEnd={(e) => e.target === e.currentTarget && e.animationName === 'dp-ring' && setPop(false)}>
        <Check size={13} strokeWidth={3} /><span className="sr-only">Done:</span>
      </span>
    );
  }
  return (
    <span className={cx(
      'tnum flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold',
      next ? 'border-2 border-accent text-accent-ink' : status === 'warn' ? 'border-2 border-warn/70 text-warn' : 'border border-line-strong text-mute',
    )}>
      {n}
    </span>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */

function StoreTypeStep() {
  return (
    <div>
      <label className="mb-2 block text-[12.5px] leading-snug text-ink-2" htmlFor="design-store-type">{STORE_TYPE_QUESTION}</label>
      <StoreTypeFields selectId="design-store-type" stacked autoFocusDescription />
      <StoreTypeHelp className="mt-2 text-mute" />
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */

function ToolGrid({ group }: { group: ToolGroup }) {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const placeRotation = useEditor((s) => s.placeRotation);
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {TOOLS.filter((t) => t.group === group).map((t) => (
        <ToolButton key={t.id} id={t.id} label={t.label} icon={t.icon} shortcut={t.key} active={isEntryActive(t.id, tool)}
          title={`${t.label}${t.key ? ` (${t.key})` : ''}${tool === t.id && placeRotation && ['shelf', 'gondola', 'table', 'checkout'].includes(t.id) ? ` · ${placeRotation}°` : ''}`}
          onClick={() => setTool(isEntryActive(t.id, tool) ? 'select' : entryTool(t.id))} />
      ))}
    </div>
  );
}

function ToolButton({ label, icon, shortcut, active, title, onClick }: { id: Tool; label: string; icon: ReactNode; shortcut?: string; active: boolean; title: string; onClick: () => void }) {
  return (
    <button
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'relative flex h-[52px] flex-col items-center justify-center gap-1.5 rounded-lg border bg-panel text-[11.5px] font-medium leading-none transition-[transform,background-color,border-color,box-shadow] duration-150',
        active ? 'border-accent bg-accent-soft text-accent-ink shadow-[inset_0_0_0_1px_var(--color-accent)]' : 'border-line text-ink-2 hover:-translate-y-px hover:border-line-strong hover:bg-sunken hover:shadow-sm active:translate-y-0 active:scale-[0.97]',
      )}
    >
      {icon}
      <span className="max-w-full truncate px-1">{label}</span>
      {shortcut && <kbd className="absolute right-1 top-1 !h-[14px] !min-w-[14px] !px-[3px] !text-[9px]" aria-hidden>{shortcut}</kbd>}
    </button>
  );
}

function Disclosure({ label, children, defaultOpen = false }: { label: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mt-3">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 text-[12px] font-medium text-ink-2 hover:text-ink">
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {label}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

function LayoutStep() {
  const fp = useProject((s) => s.project.floorPlan);
  const tool = useEditor((s) => s.tool);
  const gondolaPick = useEditor((s) => s.gondolaPick);
  const setGondolaPick = useEditor((s) => s.setGondolaPick);
  return (
    <div>
      <p className="text-[12.5px] leading-relaxed text-ink-2">
        {fp.objects.length
          ? 'Check the walls, entrance, fixtures and checkout counter. Pick a tool to add more, or select anything on the plan to change it.'
          : 'Draw the outside walls, add a door where shoppers come in, then place your fixtures and a checkout counter. Or start from a drawing in Import.'}
      </p>
      <div className="mb-1.5 mt-3 text-[11.5px] font-medium text-mute">Structure</div>
      <ToolGrid group="Structure" />
      <div className="mb-1.5 mt-3 text-[11.5px] font-medium text-mute">Fixtures</div>
      <ToolGrid group="Fixtures" />
      {isDoorKind(tool) && (
        <div className="mt-3 rounded-lg border border-line p-2.5">
          <div className="mb-1.5 text-[11.5px] font-medium text-mute">Door type</div>
          <DoorTypePicker value={tool} onChange={(k) => useEditor.getState().setTool(k)} />
          <p className="mt-1.5 text-[11.5px] leading-snug text-ink-2">{doorType(tool).hint} Select a placed door to change its type.</p>
        </div>
      )}
      {tool === 'gondola' && (
        <div className="mt-3 rounded-lg border border-line p-2.5">
          <div className="mb-1.5 text-[11.5px] font-medium text-mute">Gondola to place</div>
          <GondolaOptions value={gondolaPick} onChange={setGondolaPick} />
        </div>
      )}
      <div className="mt-4"><LayoutCheckList only={['entrance', 'walls', 'checkout']} /></div>
      <CashierCheckout className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold text-accent hover:underline" />
      <Disclosure label="Plan size"><PlanSize /></Disclosure>
      <Disclosure label={<>Objects on the plan <span className="tnum text-mute">({fp.objects.length})</span></>}><Catalogue /></Disclosure>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */

// `p` is kept so callers need not change; the footer now holds the way on to Zone demand.
export function ZonesStep(_props: { p: DesignProgress }) {
  const project = useProject((s) => s.project);
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const tool = useEditor((s) => s.tool);
  const drawing = tool === 'zone';
  const setHoverIds = useEditor((s) => s.setHoverIds);
  // A zone drawn while this step is open: flash its card and put the cursor in its name, ready to type.
  const seen = useRef(new Set(fp.zones.map((z) => z.id)));
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    const added = fp.zones.find((z) => !seen.current.has(z.id));
    seen.current = new Set(fp.zones.map((z) => z.id));
    if (!added) return;
    setFresh(added.id);
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>(`input[data-zone-id="${added.id}"]`);
      input?.scrollIntoView?.({ block: 'nearest' });
      input?.focus();
      input?.select();
    });
  }, [fp.zones]);
  useEffect(() => () => setHoverIds([]), [setHoverIds]);
  const shape = useEditor((s) => s.zoneShape);
  const planFile = useZoningFile((s) => s.file);
  const merch = fp.objects.filter((o) => o.visible !== false && FIXTURE_KINDS.includes(o.kind));
  const outside = fixturesOutsideZones(fp.objects, fp.zones);
  const bare = bareZones(fp);
  return (
    <div>
      <ZoneRule />
      {!fp.zones.length && !planFile ? (
        <>
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">
            Zones are the store’s areas, such as Skincare or Tills. Shoppers head for them by name, and the AI reads them to estimate demand. Add them one of two ways:
          </p>
          <section className="dz-choice mt-3" aria-labelledby="dz-upload">
            <h3 id="dz-upload" className="dz-choice-title"><span className="dz-choice-n">A</span> Upload a zone layout <span className="dz-choice-tag">Quickest</span></h3>
            <p className="dz-choice-text">A floor plan with each area marked and named, usually a PDF from the design or leasing team. We read the zones and line them up with your plan.</p>
            <ZoneExample className="mt-2.5" />
            <div className="mt-2.5"><ZoningDropCard compact /></div>
          </section>
          <div className="my-3 flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint" aria-hidden>
            <span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" />
          </div>
          <section className="dz-choice" aria-labelledby="dz-hand">
            <h3 id="dz-hand" className="dz-choice-title"><span className="dz-choice-n">B</span> Map zones by hand</h3>
            <p className="dz-choice-text">No zone layout? Draw each area on the plan, then name it and say what is sold there.</p>
          <div className="mt-3">
            <div className="mb-1.5 text-[11.5px] font-medium text-mute">Shape</div>
            <ZoneShapePicker />
          </div>
          <Button
            variant={!fp.zones.length && !drawing ? 'primary' : 'secondary'}
            className={cx('mt-2 w-full', drawing && 'border-accent bg-accent-soft text-accent-ink')}
            aria-pressed={drawing}
            onClick={() => useEditor.getState().setTool(drawing ? 'select' : 'zone')}
          >
            <SquareDashed size={14} /> {drawing ? (shape === 'polygon' ? 'Click corners on the plan' : 'Drag on the plan to draw') : fp.zones.length ? 'Draw another zone (Z)' : 'Draw a zone (Z)'}
          </Button>
          </section>
        </>
      ) : (
        <>
      <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">
        Draw a zone over each sales area, then name it and say what is sold there. The AI reads both to estimate demand.
      </p>

      <div className="mt-3">
        <div className="mb-1.5 text-[11.5px] font-medium text-mute">Shape</div>
        <ZoneShapePicker />
      </div>
      <Button
        variant={!fp.zones.length && !drawing ? 'primary' : 'secondary'}
        className={cx('mt-2 w-full', drawing && 'border-accent bg-accent-soft text-accent-ink')}
        aria-pressed={drawing}
        onClick={() => useEditor.getState().setTool(drawing ? 'select' : 'zone')}
      >
        <SquareDashed size={14} /> {drawing ? (shape === 'polygon' ? 'Click corners on the plan' : 'Drag on the plan to draw') : fp.zones.length ? 'Draw another zone (Z)' : 'Draw a zone (Z)'}
      </Button>

      {!planFile && fp.zones.length > 0 ? (
        <ZoningLink />
      ) : (
      <>
      <div className="my-3 flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint" aria-hidden>
        <span className="h-px flex-1 bg-line" />or import zones<span className="h-px flex-1 bg-line" />
      </div>
      {planFile
        ? (
          <div className="dz-zoning-review rounded-lg border border-accent/40 p-2.5">
            {/* One undo step: the zones and openings the plan names replace the layout's in a single editLayout. */}
            <ZoningReview key={planFile.name + planFile.lastModified} plan={fp} file={planFile} cats={cats} onCancel={() => takeZoningFile(null)} onAccept={(m) => { useProject.getState().editLayout((l) => ({ ...l, zones: m.zones, objects: m.objects, storeOutline: m.storeOutline ?? null })); takeZoningFile(null); }} />
          </div>
        )
        : <ZoningDropCard />}
      </>
      )}
        </>
      )}

      {merch.length > 0 && fp.zones.length > 0 && (
        <div className="mt-3 rounded-lg border border-line px-3 py-2.5">
          <div className="flex items-baseline justify-between text-[12px]">
            <span className="font-medium text-ink">Fixtures shoppers can use</span>
            <span className="tnum text-ink-2"><b className="font-semibold text-ink">{merch.length - outside.length}</b> of {merch.length}</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${((merch.length - outside.length) / merch.length) * 100}%` }} />
          </div>
          {outside.length > 0 ? (
            <div className="mt-2 flex items-center gap-2 text-[11.5px] leading-snug">
              <span className="min-w-0 flex-1 text-warn"><b className="font-semibold">{outside.length} outside a zone</b>, so shoppers walk past {outside.length === 1 ? 'it' : 'them'}.</span>
              <button
                className="shrink-0 font-medium text-accent-ink hover:underline"
                onMouseEnter={() => setHoverIds(outside.map((o) => o.id))}
                onMouseLeave={() => setHoverIds([])}
                onClick={() => useEditor.getState().select({ kind: 'object', ids: outside.map((o) => o.id) })}
              >
                Show {outside.length === 1 ? 'it' : 'them'}
              </button>
            </div>
          ) : (
            <p className="mt-2 flex items-center gap-1 text-[11.5px] text-ok"><Check size={12} strokeWidth={3} /> Every fixture is in a zone.</p>
          )}
        </div>
      )}

      {bare.length > 0 && (
        <p className="mt-2 rounded-lg border border-line px-3 py-2 text-[11.5px] leading-snug text-ink-2" role="note" data-testid="bare-zones-note">
          <b className="font-semibold text-ink">{bare.length} zone{bare.length === 1 ? ' has' : 's have'} no fixtures</b>; shoppers browse {bare.length === 1 ? 'its' : 'their'} open floor.
        </p>
      )}

      {fp.zones.length > 0 && (
        <ul className="mt-3 space-y-2">
          {fp.zones.map((z) => {
            const c = cats.find((q) => q.id === z.categoryId);
            const untold = !isCheckoutZone(z) && (!c || zoneUntold(c));
            const fixtures = fp.objects.filter((o) => o.visible !== false && fixtureZone(o, fp.zones)?.id === z.id).length;
            return (
              <li
                key={z.id}
                className={cx('relative overflow-hidden rounded-lg border p-2.5 pl-3.5 transition-shadow hover:shadow-sm', untold ? 'border-warn/60 bg-warn-soft/40' : 'border-line bg-panel', fresh === z.id && 'dp-flash')}
                onMouseEnter={() => setHoverIds([z.id])}
                onMouseLeave={() => setHoverIds([])}
                onFocus={() => setHoverIds([z.id])}
                onBlur={() => setHoverIds([])}
                onAnimationEnd={() => fresh === z.id && setFresh(null)}
              >
                <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: c?.color ?? z.color ?? '#cfd5de' }} />
                {/* The name row holds only the name (full name on hover) and its buttons; the chips go on the row below. */}
                <div className="flex items-center gap-2">
                  <input
                    value={z.name}
                    title={z.name}
                    aria-label="Zone name"
                    data-zone-id={z.id}
                    onChange={(e) => patchZone(z.id, { name: e.target.value })}
                    onFocus={(e) => untold && e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-medium text-ink outline-none hover:border-line focus:border-accent focus:bg-panel"
                  />
                  {z.areaCheck && <span className="shrink-0 text-[11.5px] text-warn" title={`Drawn ${z.areaCheck.drawnM2} m2, plan label ${z.areaCheck.labelM2} m2`}>(check)</span>}
                  <button
                    title="Show on the plan"
                    aria-label={`Show ${z.name} on the plan`}
                    onClick={() => useEditor.getState().select({ kind: 'zone', ids: [z.id] })}
                    className="rounded-md p-1 text-mute hover:bg-sunken hover:text-ink"
                  >
                    <Crosshair size={14} />
                  </button>
                </div>
                <textarea
                  value={z.description ?? ''}
                  rows={2}
                  maxLength={600}
                  aria-label={`What is sold in ${z.name}`}
                  placeholder="What is sold here? e.g. serums, moisturisers"
                  onChange={(e) => patchZone(z.id, { description: e.target.value })}
                  className="soft-control mt-1.5 w-full resize-none px-2 py-1.5 text-[12px] leading-snug placeholder:text-faint"
                />
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]">
                  <SourceChip from={z.from?.name} />
                  <SourceChip from={z.from?.description} />
                  {untold
                    ? <span className="font-medium text-warn">Give it a name or a description</span>
                    : <span className="text-mute">{fixtures} fixture{fixtures === 1 ? '' : 's'}</span>}
                  <SourceChip from={z.from?.staffOnly ?? (c && !formShare(c) ? c.from?.weight : undefined)} />
                  {c && !untold && <span className="ml-auto flex shrink-0 items-center gap-1 whitespace-nowrap text-mute">Demand <DemandValue cat={c} /></span>}
                </div>
                {c && <ZoneFormFacts cat={c} zones={[z]} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The rule in one picture: inside a zone, shoppers stop at fixtures; outside one, they walk past. */
function ZoneRule() {
  return (
    <figure className="flex items-center gap-3 rounded-lg bg-sunken/70 px-3 py-2.5">
      <svg viewBox="0 0 120 64" className="h-14 w-[104px] shrink-0" aria-hidden>
        {/* zone with two fixtures in its colour */}
        <rect x="4" y="6" width="62" height="52" rx="4" fill="#d5ddec" stroke="#4a5b78" strokeWidth="1.4" strokeDasharray="4 3" />
        <rect x="14" y="16" width="8" height="32" rx="2" fill="#6a7d9f" />
        <rect x="44" y="16" width="8" height="32" rx="2" fill="#6a7d9f" />
        {/* a fixture outside: faded, dashed */}
        <rect x="96" y="16" width="8" height="32" rx="2" fill="#c9c6c1" stroke="#9c988f" strokeWidth="1" strokeDasharray="3 2" opacity="0.8" />
        {/* a shopper's path: in to the fixtures, past the one outside */}
        <path d="M60 62 C 50 50, 30 44, 32 32 S 58 14, 80 22 S 112 50, 116 60" fill="none" stroke="#3a4860" strokeWidth="1.4" strokeDasharray="2 2.5" />
        <circle cx="32" cy="32" r="3.2" fill="#3a4860" />
        <circle cx="32" cy="32" r="6" fill="none" stroke="#3a4860" strokeWidth="1" opacity="0.5" />
      </svg>
      <figcaption className="text-[12px] leading-snug text-ink-2">
        <b className="font-semibold text-ink">Shoppers only stop at fixtures inside a zone.</b> Fixtures outside every zone are walked past, and look faded on the plan.
      </figcaption>
    </figure>
  );
}

/** Rectangle, ellipse or free shape for the Draw zone tool; picking one also turns the tool on. */
export function ZoneShapePicker({ dark }: { dark?: boolean }) {
  const shape = useEditor((s) => s.zoneShape);
  const opts = [
    { id: 'rect' as const, icon: <Square size={14} /> },
    { id: 'ellipse' as const, icon: <Circle size={14} /> },
    { id: 'polygon' as const, icon: <Pentagon size={14} /> },
  ];
  return (
    <div role="radiogroup" aria-label="Zone shape" className={cx('grid grid-cols-3 gap-1 rounded-lg p-0.5', dark ? 'bg-white/10' : 'bg-sunken')}>
      {opts.map((o) => {
        const info = ZONE_SHAPES.find((z) => z.id === o.id)!;
        const on = shape === o.id;
        return (
          <button
            key={o.id}
            role="radio"
            aria-checked={on}
            title={info.hint}
            aria-label={info.label}
            onClick={() => { useEditor.getState().setZoneShape(o.id); if (useEditor.getState().tool !== 'zone') useEditor.getState().setTool('zone'); }}
            className={cx(
              'flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-1.5 text-[11.5px] font-medium transition-colors',
              dark ? (on ? 'bg-white text-ink' : 'text-white/80 hover:bg-white/15') : (on ? 'bg-panel text-ink shadow-sm ring-1 ring-line' : 'text-ink-2 hover:text-ink'),
            )}
          >
            {o.icon}<span className={dark ? 'hidden sm:inline' : undefined}>{info.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** While the zones step waits for the AI, a short note; exported for the canvas status line. */
export function EstimatingNote() {
  const est = useCategoryEstimate();
  const steps = useEstimateSteps();
  const now = steps[steps.length - 1];
  if (!est.estimating) return null;
  return <span className="flex items-center gap-1"><PixelLoader size="xs" /> {now ? stepText(now) : 'Estimating zone demand…'}</span>;
}
