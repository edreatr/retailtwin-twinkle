import { AlertTriangle, ArrowLeft, ArrowRight, Box, ShieldCheck, FileText, Pencil, Check, Clock, Lightbulb, Timer, SquareDashed, RotateCcw, SendHorizontal, Target, Crosshair, MapPin, Trash2, NotebookPen, HelpCircle, Layers, MousePointerClick, SquareDashedMousePointer, ZoomIn, CircleDot, Eye, EyeOff, Footprints, Hand, Users, Lock, Minus, Plus, Sparkles, Square, Unlock, Wand2, Wrench, X, Columns2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { goto } from '../components/AppShell';
import { ArchPlan } from '../components/ArchPlan';
import { Button, Card, EmptyState, PageBody, Segmented, cx } from '../components/ui';
import { setGenerateView, useGenerateView } from '../store/generateView';
import { corners, fixtureZone } from '../domain/geometry';
import { objName } from '../analysis/generate';
import { placeWords } from '../analysis/where';
import { staleReasons } from '../domain/results';
import type { Category, FloorPlan, SimulationResult, Zone } from '../domain/types';
import { designNotes, replications, type DesignNote, type Priority } from '../analysis/analysis';
import { FIXTURE_AIMS, STORE_SLACK, defaultBrief, goalLabel, storeNet, targetsOf, verdict, type Brief, type ChatChange, type ChatMsg, type FixtureAim, type Verdict } from '../analysis/brief';
import { fixtureRows, headline, planOf } from '../analysis/insight';
import { layerHeat, MapLayerPicker, PICK, PulseMarks, RAMPS, rampAt, sharedScale, ShopperMap, type MapLayer, type MapZoom } from '../analysis/ShopperMap';
import { compareVariant, type Measure } from '../analysis/variantCompare';
import { itemOf, KIND, kindOfNote } from '../analysis/WhatToChange';
import { backToBrief, dropSearch, ensureSearch, loadUsed, runSearch, saveUsed, setBrief, stopSearch, useSearch, type LogEntry, type Search, type UsedLayout } from '../store/layoutSearch';
import { useProject } from '../store/projectStore';
import { briefChat, interpretNote } from '../api/layoutApi';
import { exportSkp, planToModel, type SkpExtras } from '../api/importApi';
import { storeTypeLabel } from '../domain/categories';
import { motion, useReducedMotion } from 'motion/react';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import { PrintReport, type ReportData } from '../analysis/LayoutReport';
import { PixelLoader, ProgressTrack, useActivity } from '../components/Activity';

/** Loaded on first use, so the 2D page never pulls in three.js. */
const ShopperMap3D = lazy(() => import('../analysis/ShopperMap3D').then((m) => ({ default: m.ShopperMap3D })));
/** Outline for fixtures picked as a group. */
const GROUP = '#2563eb';

const LEVEL_COLOR: Record<Priority, string> = { high: '#c0392b', medium: '#d27d12', low: '#6b7380' };
const AIM_ICON: Record<FixtureAim, ReactNode> = { seen: <Eye size={14} />, stops: <Hand size={14} />, 'less-crowded': <Users size={14} />, quieter: <EyeOff size={14} /> };
const LEVEL_NAME: Record<Priority, string> = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' };
const LEVEL_HINT: Record<Priority, string> = { high: 'Shoppers are blocked or turned away', medium: 'Shoppers miss things they would want', low: 'Worth a look' };

export function GeneratePage() {
  const project = useProject((s) => s.project);
  // The report being printed, and where to go after. Kept here so it survives the switch to the new layout.
  const [printing, setPrinting] = useState<{ data: ReportData; then?: 'results' } | null>(null);
  const r = useMemo(() => [...project.results].reverse().find((x) => staleReasons(x, project).length === 0) ?? null, [project]);
  const header = <GenHead compare={false} />;
  if (!r || replications(r) < 2) {
    return (
      <PageBody wide>
        {header}
        <EmptyState icon={<Wand2 size={28} />} title="Run a full simulation first" action={<Button variant="primary" onClick={() => goto('simulation')}>Go to Simulation</Button>}>
          A new layout starts from a full run of your current layout.
        </EmptyState>
      </PageBody>
    );
  }
  return (
    <>
      <Studio key={r.id} header={header} r={r} onPrint={(data, then) => setPrinting({ data, then })} />
      {printing && <PrintReport data={printing.data} onDone={() => { const then = printing.then; setPrinting(null); if (then) goto(then); }} />}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The three steps                                                     */
/* ------------------------------------------------------------------ */


/** The change being tried during the search (amber; kept changes are pink). */
const TRYING = '#e08a21';

/** Width of the shopper-with-cart and of the checkout at the end of the track, px. */
const CART_W = 58;
const TILL_W = 36;
/** How long the shopper wears each persona's colour before changing to the next. */
const PERSONA_MS = 2400;

/**
 * The progress bar with a shopper pushing a trolley along it towards the checkout at the end. They walk while the
 * search runs, dressed in each persona's colour in turn; at the end they reach the till and it shows a tick.
 */
function ShopperTrack({ fraction, done }: { fraction: number; done: boolean }) {
  const reduce = useReducedMotion();
  const f = done ? 1 : Math.min(1, Math.max(0, fraction));
  const walking = !done && !reduce;
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (done) return;
    const id = window.setInterval(() => setTurn((k) => k + 1), PERSONA_MS);
    return () => window.clearInterval(id);
  }, [done]);
  const persona = MISSIONS[MISSION_ORDER[turn % MISSION_ORDER.length]];
  const shirt = persona.color;
  const ease = { transition: 'fill 500ms ease, stroke 500ms ease' };
  const SKIN = '#e9b48f';
  const HAIR = '#3b2a22';
  const PANTS = '#3a3f4b';
  const SHOE = '#24262c';
  return (
    <div>
      <div className="relative h-[46px]">
        {/* The checkout, fixed at the end of the track. */}
        <svg className="absolute bottom-0 right-0 text-ink" width={TILL_W} height={40} viewBox="0 0 36 40" aria-hidden>
          <rect x={1} y={23} width={34} height={16} rx={2} fill="var(--color-sunken, #ecebe8)" stroke="currentColor" strokeWidth={1.3} />
          <line x1={4} y1={27.5} x2={19} y2={27.5} stroke="currentColor" strokeOpacity={0.35} strokeWidth={1} strokeDasharray="2 2" />
          <line x1={27} y1={23} x2={27} y2={17} stroke="currentColor" strokeWidth={1.3} />
          <rect x={20} y={7} width={14} height={11} rx={1.5} fill={done ? 'var(--color-ok)' : 'var(--color-panel, #fff)'} stroke="currentColor" strokeWidth={1.3} style={{ transition: 'fill 300ms ease' }} />
          {done && <path d="M23.5 12.5 l2.5 2.5 L31 9.5" fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />}
        </svg>
        {/* The shopper and trolley walk the lane up to the checkout. */}
        <div className="absolute bottom-0 transition-[left] duration-500 ease-out" style={{ left: `calc((100% - ${CART_W + TILL_W + 2}px) * ${f})` }}>
          <motion.svg
            width={CART_W}
            height={44}
            viewBox="0 0 58 44"
            className={cx('text-ink', walking && 'shopper-walking')}
            animate={walking ? { y: [0, -1, 0] } : { y: 0 }}
            transition={walking ? { duration: 0.42, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }}
            role="img"
            aria-label={`A ${persona.label} shopper heading to the checkout`}
          >
            {/* back leg (darker), then front leg: thigh and shin with a shoe, swinging from the hip */}
            <g className="shopper-leg-b">
              <path d="M12.5 25 L13 33 L12 40.5" fill="none" stroke={PANTS} strokeOpacity={0.8} strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" />
              <path d="M10.5 41.3 h4.6 a1.4 1.4 0 0 0 0 -2.2 h-3.4 z" fill={SHOE} />
            </g>
            {/* back arm, reaching the handle */}
            <path d="M15 15.5 L19.5 20 L24 18.6" fill="none" stroke={shirt} strokeOpacity={0.75} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" style={ease} />
            {/* torso: shirt in the persona colour, leaning into the trolley */}
            <path d="M9.6 13.6 Q12.5 11.6 16.2 13.2 L17 24.6 Q13 26.4 9.4 25 Z" fill={shirt} style={ease} />
            {/* hips */}
            <path d="M9.4 24 Q13 26 17 24 L17.2 27 Q13 28.6 9.4 27 Z" fill={PANTS} />
            <g className="shopper-leg-a">
              <path d="M13.5 25.5 L14.5 33 L14.6 40.5" fill="none" stroke={PANTS} strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" />
              <path d="M13 41.3 h5 a1.5 1.5 0 0 0 0 -2.4 h-3.6 z" fill={SHOE} />
            </g>
            {/* neck and head, with hair */}
            <rect x={11.8} y={10.6} width={2.6} height={3.2} rx={1} fill={SKIN} />
            <ellipse cx={13.6} cy={7.2} rx={3.6} ry={4} fill={SKIN} />
            <path d="M9.9 7.6 Q9.6 2.6 13.8 2.8 Q17.4 3 17.2 6 Q15 5.2 13.4 6.2 Q12 8.6 10.6 9.4 Z" fill={HAIR} />
            <circle cx={16.1} cy={7.1} r={0.45} fill={HAIR} />
            {/* front arm: sleeve, forearm, hand on the handle */}
            <path d="M14.4 14.6 L18.6 19.4" fill="none" stroke={shirt} strokeWidth={3} strokeLinecap="round" style={ease} />
            <path d="M18.6 19.4 L23.6 18" fill="none" stroke={SKIN} strokeWidth={2.2} strokeLinecap="round" />
            {/* trolley: handle, wire basket, frame and wheels */}
            <path d="M23.5 17.5 h2.5 l3.2 15.2 h21" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />

            {[32, 37, 42, 47].map((x) => <line key={x} x1={x} y1={20.5} x2={x - 0.8} y2={30} stroke="currentColor" strokeOpacity={0.35} strokeWidth={0.8} />)}
            <line x1={27.8} y1={25.2} x2={53.4} y2={25.2} stroke="currentColor" strokeOpacity={0.35} strokeWidth={0.8} />
            {/* shopping in the basket, in the other personas' colours */}
            <rect x={31} y={16.5} width={7} height={6} rx={1} fill={MISSIONS.considered.color} fillOpacity={0.7} />
            <rect x={39} y={18.5} width={6} height={4} rx={1} fill={MISSIONS.social.color} fillOpacity={0.7} />
            <ellipse cx={48.5} cy={20.4} rx={3} ry={2.2} fill={MISSIONS.exploratory.color} fillOpacity={0.75} />
            <path d="M26.6 20.5 h28.4 l-3.4 9.5 h-22.6 z" fill="currentColor" fillOpacity={0.06} stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
            <circle className="shopper-wheel" cx={31} cy={38.6} r={2.6} fill="var(--color-panel, #fff)" stroke="currentColor" strokeWidth={1.4} />
            <circle className="shopper-wheel" cx={48} cy={38.6} r={2.6} fill="var(--color-panel, #fff)" stroke="currentColor" strokeWidth={1.4} />
            <line x1={31} y1={32.7} x2={31} y2={36} stroke="currentColor" strokeWidth={1.2} />
            <line x1={48} y1={32.7} x2={48} y2={36} stroke="currentColor" strokeWidth={1.2} />
          </motion.svg>
        </div>
      </div>
      <ProgressTrack className="mt-1" fraction={f} done={done} label="Search progress" />
    </div>
  );
}


function Studio({ r, onPrint }: { header: ReactNode; r: SimulationResult; onPrint: (d: ReportData, then?: 'results') => void }) {
  const project = useProject((s) => s.project);
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const plan = useMemo(() => planOf(r, fp) ?? fp, [r, fp]);
  const notes = useMemo(() => designNotes(r, cats, plan), [r, cats, plan]);
  const key = `${r.id}|${fp.layoutVersion}`;
  useEffect(() => ensureSearch(key, defaultBrief(notes)), [key, notes]);
  const search = useSearch((s) => s.searches[key]);
  // If this layout came from New layout, its comparison is kept so it can be seen again.
  const [used, setUsed] = useState<UsedLayout | null>(null);
  const [viewUsed, setViewUsed] = useState(false);
  const [usedLog, setUsedLog] = useState(false);
  // A finished step opened again from the stepper (null: the search's own step). Reset when the search moves on.
  const [view, setView] = useState<number | null>(null);
  const phase = search?.phase;
  useEffect(() => setView(null), [phase]);
  // The workflow bar's two tabs: Generate Layout (brief, search) and Compare Layouts (the comparison).
  const genView = useGenerateView((s) => s.view);
  const prevPhase = useRef(phase);
  useEffect(() => {
    // A search that just finished opens Compare Layouts by itself.
    if (phase === 'done' && prevPhase.current && prevPhase.current !== 'done') setGenerateView('compare');
    prevPhase.current = phase;
  }, [phase]);
  const comparable = phase === 'done' || phase === 'error' || !!used;
  useEffect(() => { useGenerateView.setState({ canCompare: comparable, decided: !!used }); }, [comparable, used]);
  useEffect(() => {
    let on = true;
    void loadUsed(r.id).then((u) => on && setUsed(u ?? null));
    return () => { on = false; };
  }, [r.id]);
  if (!search) return <PageBody wide><GenHead compare={genView === 'compare'} /></PageBody>;
  const reportOf = (s: Pick<Search, 'final' | 'fp' | 'brief'> & { kept: { id: string; text: string }[] }, before: SimulationResult, planBefore: FloorPlan, notesBefore: DesignNote[], choice?: 'new' | 'keep'): ReportData | null =>
    s.final ? { storeName: project.name, choice, before, after: s.final, planBefore, planAfter: s.fp ?? planBefore, cats, notes: notesBefore, brief: s.brief, changes: s.kept.map((m) => ({ id: m.id, text: m.text })) } : null;
  const compareTab = genView === 'compare';
  const headNow = <GenHead compare={compareTab} />;
  if ((viewUsed || (compareTab && search.phase !== 'done' && search.phase !== 'error')) && used) {
    const kept = used.search.kept.map((m) => ({ ...m, apply: (x: FloorPlan) => x }));
    const usedNotes = designNotes(used.before, cats, used.plan);
    return (
      <PageBody wide>
        {usedLog ? (
          <>
            <button type="button" className="sp-back" onClick={() => setUsedLog(false)}><ArrowLeft size={14} /> Back to the comparison</button>
            {headNow}
            <div className="dp sp cmp"><SearchStep search={{ ...used.search, kept }} plan={used.plan} cats={cats} onStop={() => {}} onNext={() => setUsedLog(false)} /></div>
          </>
        ) : (<>
        <button type="button" className="sp-back" onClick={() => { setViewUsed(false); setGenerateView('make'); }}><ArrowLeft size={14} /> Back to Generate layout</button>
        <GenHead compare action={<button type="button" onClick={() => { setUsedLog(true); window.scrollTo({ top: 0 }); }} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-4 py-2 text-[13px] font-medium text-ink-2 shadow-[0_1px_2px_rgb(28_27_25/0.05)] transition-colors hover:border-line-strong hover:text-ink"><Clock size={14} className="text-accent" /> How it searched</button>} />
        <ResultStep search={{ ...used.search, kept }} r={used.before} plan={used.plan} cats={cats} notes={usedNotes} onAdjust={() => { setViewUsed(false); setGenerateView('make'); }}
          onReport={(choice) => { const d = reportOf({ ...used.search, kept }, used.before, used.plan, usedNotes, choice); if (d) onPrint(d); }} />
        </>)}
      </PageBody>
    );
  }

  const step = search.phase === 'brief' ? 1 : search.phase === 'done' || search.phase === 'error' ? 3 : 2;
  // Compare Layouts shows the comparison; Generate Layout never does (a finished search shows its brief there).
  const shown = compareTab ? 3 : (view ?? step) === 2 ? 2 : 1;
  const scenario = project.scenarios.find((s) => s.id === r.meta.scenarioId) ?? project.scenarios[0];
  const start = () => void runSearch(key, { project, scenario, base: r, plan, cats, notes, replications: replications(r) });
  /** Make the new layout the project's layout (undoable in Design), with its results. */
  const apply = () => {
    if (!search.final || !search.fp) return;
    const f = search.fp;
    const { editLayout, addResult } = useProject.getState();
    editLayout(() => ({ objects: f.objects, zones: f.zones, walkpaths: f.walkpaths, widthM: f.widthM, depthM: f.depthM }));
    // Stamp the result with the layout version it now matches, so Results opens it instead of calling it out of date.
    const v = useProject.getState().project.floorPlan.layoutVersion;
    const res = search.final;
    const id = `res-new-${Date.now().toString(36)}`;
    void saveUsed(id, search, r, plan);
    addResult({ ...res, id, createdAt: new Date().toISOString(), meta: { ...res.meta, layoutVersion: v } });
    const p = useProject.getState().project;
    const why = staleReasons(p.results[p.results.length - 1], p);
    if (why.length) console.warn('New layout result is out of date:', why);
    dropSearch(key);
  };
  const report = (choice: 'new' | 'keep') => { const d = reportOf(search, r, plan, notes, choice); if (d) onPrint(d); };
  const use = () => { apply(); goto('results'); };
  const liveCompare = shown === 3 && step === 3;

  return (
    <PageBody wide>
      {liveCompare && <button type="button" className="sp-back" onClick={() => { setView(1); setGenerateView('make'); }}><ArrowLeft size={14} /> Back to the brief</button>}
      {liveCompare
        ? <GenHead compare action={<button type="button" onClick={() => { setView(2); setGenerateView('make'); }} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-4 py-2 text-[13px] font-medium text-ink-2 shadow-[0_1px_2px_rgb(28_27_25/0.05)] transition-colors hover:border-line-strong hover:text-ink"><Clock size={14} className="text-accent" /> How it searched</button>} />
        : headNow}
      {/* The Persona look on every step (brief, search, compare): white cards, cool light fills. */}
      <div className="dp sp cmp">
      {used && step === 1 && !compareTab && (
        <button type="button" onClick={() => setGenerateView('compare')} className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-2.5 text-left text-[13px] text-ink-2 hover:border-mute">
          <Check size={15} className="shrink-0 text-ok" />
          <span className="min-w-0 flex-1">You're using a layout made here. See how it compared with the one before.</span>
          <span className="inline-flex items-center gap-1 font-semibold text-ink">See comparison <ArrowRight size={14} /></span>
        </button>
      )}
      {shown === 1 && step === 3 && !compareTab && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-3 shadow-[0_1px_2px_rgb(28_27_25/0.04)]">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ok-soft text-ok" aria-hidden><Check size={17} strokeWidth={2.5} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-semibold text-ink">Your results are kept</p>
            <p className="text-[12.5px] text-mute">Change the brief and press Find to search again.</p>
          </div>
          <Button variant="primary" onClick={() => setGenerateView('compare')}>See the comparison <ArrowRight size={15} /></Button>
        </div>
      )}
      {shown === 1 && <BriefStep search={search} searchKey={key} notes={notes} r={r} plan={plan} cats={cats} onBrief={(b) => setBrief(key, b)} onStart={start} />}
      {shown === 2 && <SearchStep search={search} plan={plan} cats={cats} onStop={() => stopSearch(key)} onNext={step === 3 ? () => setGenerateView('compare') : undefined} />}
      {shown === 3 && step !== 3 && (
        <EmptyState icon={<Columns2 size={28} />} title={step === 2 ? 'Still finding your new layout' : 'Nothing to compare yet'} action={<Button variant="primary" onClick={() => setGenerateView('make')}>{step === 2 ? 'See the search' : 'Generate a layout'} <ArrowRight size={15} /></Button>}>
          {step === 2 ? 'The comparison opens here by itself once the new layout has been tested.' : 'Generate a new layout first. Once it has been tested, you can compare it with your current one here.'}
        </EmptyState>
      )}
      {shown === 3 && step === 3 && <ResultStep search={search} r={r} plan={plan} cats={cats} notes={notes} onAdjust={() => backToBrief(key)} onUse={use} onReport={report} />}
      </div>
    </PageBody>
  );
}

/* ------------------------------------------------------------------ */
/* Step 1: the brief                                                   */
/* ------------------------------------------------------------------ */

function BriefStep({ search, searchKey, notes, r, plan, cats, onBrief, onStart }: {
  search: Search;
  searchKey: string;
  notes: DesignNote[];
  r: SimulationResult;
  plan: FloorPlan;
  cats: Category[];
  onBrief: (b: Brief) => void;
  onStart: () => void;
}) {
  const b = search.brief;
  const [part, setPart] = useState<0 | 1 | 2 | 3>(0);
  // The fix card under the pointer, so its pin on the map grows.
  const [hoverNote, setHoverNote] = useState<string | null>(null);
  // A click on a fixture opens a small menu next to it (where, in the map box's own pixels).
  const [menu, setMenu] = useState<{ kind: 'fixture' | 'zone'; id: string; x: number; y: number } | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  // What the brief map shows behind the plan: just the plan, or one of the Analysis layers.
  const [bg, setBg] = useState<'plan' | MapLayer>('exposure');
  const seenRows = useMemo(() => fixtureRows(r, 'all'), [r]);
  const seenMax = Math.max(1, ...seenRows.map((x) => (Number.isFinite(x.passedPct) ? x.passedPct : 0)));
  const seenColor = useMemo(() => new Map(seenRows.filter((x) => Number.isFinite(x.passedPct)).map((x) => [x.id, rampAt(RAMPS.exposure, x.passedPct / seenMax)])), [seenRows, seenMax]);
  const bgHeat = useMemo(() => {
    if (bg === 'plan' || bg === 'exposure') return null;
    return layerHeat(r, bg);
  }, [r, bg]);
  // 2D or 3D; several fixtures picked at once (Shift+click, or Select and drag a box).
  const [dim, setDim] = useState<'2d' | '3d'>('2d');
  const [sel, setSel] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const lastPtr = useRef({ x: 200, y: 200 });
  const shiftDown = useRef(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => (shiftDown.current = e.shiftKey);
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', on);
    return () => {
      window.removeEventListener('keydown', on);
      window.removeEventListener('keyup', on);
    };
  }, []);
  const toggleSel = (id: string) => (setMenu(null), setSel((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id])));
  // Do the same thing to every picked fixture; logged once in the chat.
  const groupName = (n: number) => `${n} fixture${n === 1 ? '' : 's'} picked on the map`;
  const groupLocked = () => sel.length > 0 && sel.every((id) => b.lockedObjects.includes(id));
  const groupAimOn = (aim: FixtureAim) => sel.length > 0 && sel.every((id) => b.goals.some((g) => g.kind === 'fixture' && g.objectId === id && (g.aim ?? 'seen') === aim));
  const groupLock = () => {
    if (groupLocked()) return onBrief({ ...b, lockedObjects: b.lockedObjects.filter((x) => !sel.includes(x)) });
    let next: Brief = { ...b, lockedObjects: [...new Set([...b.lockedObjects, ...sel])] };
    for (const id of sel) {
      const o = plan.objects.find((x) => x.id === id);
      if (o) next = logMap(next, groupName(sel.length), { type: 'lock-fixture', objectId: id, name: fixtureLabel(o) });
    }
    onBrief(next);
  };
  const groupAim = (aim: FixtureAim) => {
    if (groupAimOn(aim)) return onBrief({ ...b, goals: b.goals.filter((g) => !(g.kind === 'fixture' && sel.includes(g.objectId ?? '') && (g.aim ?? 'seen') === aim)) });
    let next: Brief = { ...b, goals: b.goals.filter((g) => !(g.kind === 'fixture' && sel.includes(g.objectId ?? '') && g.aim === OPPOSITE[aim])) };
    for (const id of sel) {
      const o = plan.objects.find((x) => x.id === id);
      if (!o || next.goals.some((g) => g.kind === 'fixture' && g.objectId === id && (g.aim ?? 'seen') === aim)) continue;
      const name = fixtureLabel(o);
      next = logMap({ ...next, goals: [...next.goals, { kind: 'fixture', objectId: id, objectName: name, aim }] }, groupName(sel.length), { type: 'fixture', objectId: id, name, aim });
    }
    onBrief(next);
  };
  // Zoom and pan of the brief map: wheel or +/− to zoom, drag to move; a drag never counts as a click on a fixture.
  const [view, setView] = useState({ zoom: 1, cx: plan.widthM / 2, cy: plan.depthM / 2 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const zoomBy = (f: number) => setView((v) => (v.zoom * f <= 1 ? { zoom: 1, cx: plan.widthM / 2, cy: plan.depthM / 2 } : { ...v, zoom: Math.min(10, v.zoom * f) }));
  useEffect(() => {
    const el = mapBox.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part]);
  const metresPerPx = () => (plan.widthM + 2.4) / view.zoom / Math.max(1, mapBox.current?.querySelector('svg')?.clientWidth ?? 1);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);
  // Anything set on the map is also logged in the assistant chat as tick boxes ("Set on the map"), once per change;
  // consecutive changes to the same fixture or area share one entry.
  const sameChange = (x: ChatChange, y: ChatChange) => JSON.stringify(x) === JSON.stringify(y);
  const targetOf = (c: ChatChange): { aboutId: string; aboutKind: 'fixture' | 'zone' } | undefined =>
    c.type === 'fixture' || c.type === 'lock-fixture' ? { aboutId: c.objectId, aboutKind: 'fixture' } : c.type === 'zone' || c.type === 'lock' ? { aboutId: c.zoneId, aboutKind: 'zone' } : undefined;
  const logMap = (next: Brief, about: string, change: ChatChange): Brief => {
    const chat = next.chat ?? [];
    if (chat.some((m) => m.changes?.some((c) => sameChange(c, change)))) return next;
    const last = chat[chat.length - 1];
    if (last?.fromMap && last.about === about) return { ...next, chat: [...chat.slice(0, -1), { ...last, changes: [...(last.changes ?? []), change] }] };
    return { ...next, chat: [...chat, { role: 'assistant', text: 'Set on the map:', about, fromMap: true, changes: [change], ...targetOf(change) }] };
  };
  const toggleLockObj = (id: string) => {
    if (b.lockedObjects.includes(id)) return onBrief({ ...b, lockedObjects: b.lockedObjects.filter((x) => x !== id) });
    const o = plan.objects.find((x) => x.id === id);
    const name = o ? fixtureLabel(o) : 'this fixture';
    onBrief(logMap({ ...b, lockedObjects: [...b.lockedObjects, id] }, name, { type: 'lock-fixture', objectId: id, name }));
  };
  const aimGoal = (id: string, aim: FixtureAim) => b.goals.findIndex((g) => g.kind === 'fixture' && g.objectId === id && (g.aim ?? 'seen') === aim);
  const hasGoal = (id: string) => b.goals.some((g) => g.kind === 'fixture' && g.objectId === id);
  const fixtureLabel = (o: FloorPlan['objects'][number]) => {
    const z = fixtureZone(o, plan.zones);
    return `${objName(o).replace(/\s*\d+$/, '')}${z ? ` in ${z.name}` : ''} (${placeWords(o, plan)})`;
  };
  // Opposite aims (seen more vs fewer shoppers) replace each other; the others can be combined.
  const OPPOSITE: Partial<Record<FixtureAim, FixtureAim>> = { seen: 'quieter', quieter: 'seen' };
  const toggleAim = (o: FloorPlan['objects'][number], aim: FixtureAim) => {
    const i = aimGoal(o.id, aim);
    if (i >= 0) return onBrief({ ...b, goals: b.goals.filter((_, j) => j !== i) });
    const kept = b.goals.filter((g) => !(g.kind === 'fixture' && g.objectId === o.id && g.aim === OPPOSITE[aim]));
    const name = fixtureLabel(o);
    onBrief(logMap({ ...b, goals: [...kept, { kind: 'fixture', objectId: o.id, objectName: name, aim }] }, name, { type: 'fixture', objectId: o.id, name, aim }));
  };
  const openMenu = (kind: 'fixture' | 'zone', id: string, e: React.MouseEvent) => {
    const box = mapBox.current?.getBoundingClientRect();
    if (!box) return;
    e.stopPropagation();
    setMenu(menu?.id === id ? null : { kind, id, x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const locate = (kind: 'fixture' | 'zone', id: string) => {
    const t = kind === 'fixture' ? plan.objects.find((o) => o.id === id) : plan.zones.find((z) => z.id === id);
    if (!t) return;
    setView({ zoom: 3, cx: t.x, cy: t.y });
    const box = mapBox.current;
    box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // The thing is now in the middle of the map: open its menu there.
    setMenu({ kind, id, x: (box?.clientWidth ?? 600) / 2, y: (box?.clientHeight ?? 500) / 2 });
  };
  const noteKept = (id: string) => (b.remarks ?? []).some((m) => m.id === id);
  const undoChanges = (start: Brief, changes: ChatChange[]): Brief => {
    let next = start;
    for (const c of changes) {
      if (c.type === 'lock-fixture') next = { ...next, lockedObjects: next.lockedObjects.filter((x) => x !== c.objectId) };
      if (c.type === 'lock') next = { ...next, lockedZones: next.lockedZones.filter((x) => x !== c.zoneId) };
      if (c.type === 'fixture') next = { ...next, goals: next.goals.filter((g) => !(g.kind === 'fixture' && g.objectId === c.objectId && (g.aim ?? 'seen') === c.aim)) };
      if (c.type === 'zone') next = { ...next, goals: next.goals.filter((g) => !(g.kind === 'zone' && g.zoneId === c.zoneId && (g.aim ?? 'seen') === c.aim)) };
      if (c.type === 'store') next = { ...next, goals: next.goals.filter((g) => !(g.kind === c.kind && (c.kind !== 'more-footfall' || g.categoryId === c.categoryId))) };
    }
    return next;
  };
  // Remove a note completely: the note, its message and reply in the chat, whatever it added (lock, goals), and the
  // text in the menu box; then show where it was on the map.
  const removeNote = (id: string) => {
    const note = (b.remarks ?? []).find((m) => m.id === id);
    const added = (b.chat ?? []).filter((m) => m.role === 'assistant' && !m.fromMap && m.aboutId === id).flatMap((m) => m.changes ?? []);
    let next: Brief = {
      ...b,
      remarks: (b.remarks ?? []).filter((m) => m.id !== id),
      chat: (b.chat ?? []).filter((m) => !(m.aboutId === id && !m.fromMap)),
    };
    next = undoChanges(next, added);
    onBrief(next);
    setNoteDraft((d) => ({ ...d, [id]: '' }));
    if (note) locate(note.kind, id);
  };
  // Delete a chat message: a typed message goes with its reply, and whatever the reply added is undone; a "Set on
  // the map" entry undoes its changes; a note from the map is removed as a whole (see removeNote).
  const removeMessage = (i: number) => {
    const chat = b.chat ?? [];
    const m = chat[i];
    if (!m) return;
    if (m.aboutId && !m.fromMap && noteKept(m.aboutId)) return removeNote(m.aboutId);
    const reply = m.role === 'user' && chat[i + 1]?.role === 'assistant' && !chat[i + 1].fromMap ? chat[i + 1] : undefined;
    const gone = new Set([m, ...(reply ? [reply] : [])]);
    const changes = [...(m.changes ?? []), ...(reply?.changes ?? [])];
    onBrief(undoChanges({ ...b, chat: chat.filter((x) => !gone.has(x)) }, changes));
  };
  const clearChat = () => onBrief(undoChanges({ ...b, chat: [], remarks: [] }, (b.chat ?? []).flatMap((m) => m.changes ?? [])));
  const menuObj = menu?.kind === 'fixture' ? plan.objects.find((o) => o.id === menu.id) : undefined;
  const menuZone = menu?.kind === 'zone' ? plan.zones.find((z) => z.id === menu.id) : undefined;
  // Area goals work like fixture goals, on the whole zone.
  const zoneAimGoal = (id: string, aim: FixtureAim) => b.goals.findIndex((g) => g.kind === 'zone' && g.zoneId === id && (g.aim ?? 'seen') === aim);
  const zoneHasGoal = (id: string) => b.goals.some((g) => g.kind === 'zone' && g.zoneId === id);
  const toggleZoneAim = (z: FloorPlan['zones'][number], aim: FixtureAim) => {
    const i = zoneAimGoal(z.id, aim);
    if (i >= 0) return onBrief({ ...b, goals: b.goals.filter((_, j) => j !== i) });
    const kept = b.goals.filter((g) => !(g.kind === 'zone' && g.zoneId === z.id && g.aim === OPPOSITE[aim]));
    onBrief(logMap({ ...b, goals: [...kept, { kind: 'zone', zoneId: z.id, objectName: `the ${z.name} area`, aim }] }, `the ${z.name} area`, { type: 'zone', zoneId: z.id, aim }));
  };

  // "Anything else?": a note on the fixture or area. The AI reads it; what it finds is applied to the brief as
  // ticked boxes the designer can untick. What the simulation can't test is said plainly.
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [noteBusy, setNoteBusy] = useState<string | null>(null);
  useActivity(!!noteBusy, 'Reading your note');
  const remarkOf = (id: string) => (b.remarks ?? []).find((m) => m.id === id);
  const isOn = (kind: 'fixture' | 'zone', id: string, a: 'lock' | FixtureAim) =>
    a === 'lock' ? (kind === 'fixture' ? b.lockedObjects.includes(id) : b.lockedZones.includes(id)) : kind === 'fixture' ? aimGoal(id, a) >= 0 : zoneAimGoal(id, a) >= 0;
  const askNote = async (kind: 'fixture' | 'zone', id: string, name: string, goalName: string) => {
    const text = (noteDraft[id] ?? remarkOf(id)?.text ?? '').trim();
    if (!text) return;
    setNoteBusy(id);
    const res = await interpretNote({ target: kind, name, text, storeType: storeTypeLabel(useProject.getState().project.context) });
    setNoteBusy(null);
    const cur = useSearch.getState().searches[searchKey]?.brief ?? b;
    let next: Brief = { ...cur, remarks: [...(cur.remarks ?? []).filter((m) => m.id !== id), { id, kind, name, text, actions: res.actions, untestable: res.untestable, error: res.status === 'default-fallback' ? res.error ?? 'The AI is not available.' : null }] };
    for (const a of res.actions) {
      if (a === 'lock') {
        if (kind === 'fixture' && !next.lockedObjects.includes(id)) next = { ...next, lockedObjects: [...next.lockedObjects, id] };
        if (kind === 'zone' && !next.lockedZones.includes(id)) next = { ...next, lockedZones: [...next.lockedZones, id] };
      } else if (!next.goals.some((g) => g.kind === kind && (kind === 'fixture' ? g.objectId : g.zoneId) === id && (g.aim ?? 'seen') === a)) {
        const goals = next.goals.filter((g) => !(g.kind === kind && (kind === 'fixture' ? g.objectId : g.zoneId) === id && g.aim === OPPOSITE[a]));
        next = { ...next, goals: [...goals, kind === 'fixture' ? { kind: 'fixture', objectId: id, objectName: goalName, aim: a } : { kind: 'zone', zoneId: id, objectName: goalName, aim: a }] };
      }
    }
    // Post it in the assistant chat too, so everything said about the brief is in one place.
    const changes: ChatChange[] = res.actions.map((a): ChatChange =>
      a === 'lock'
        ? kind === 'fixture' ? { type: 'lock-fixture', objectId: id, name } : { type: 'lock', zoneId: id }
        : kind === 'fixture' ? { type: 'fixture', objectId: id, name, aim: a } : { type: 'zone', zoneId: id, aim: a },
    );
    const reply = res.status === 'default-fallback' ? "I can't reach the AI right now." : changes.length ? 'Added from your note:' : 'Noted.';
    next = { ...next, chat: [...(next.chat ?? []), { role: 'user', text, about: name, aboutId: id, aboutKind: kind }, { role: 'assistant', text: reply, changes, untestable: res.untestable ?? (changes.length ? null : 'Saved with your brief.'), aboutId: id, aboutKind: kind }] };
    onBrief(next);
  };
  const toggleAction = (kind: 'fixture' | 'zone', id: string, a: 'lock' | FixtureAim) => {
    if (a === 'lock') return kind === 'fixture' ? toggleLockObj(id) : toggleZone(id);
    if (kind === 'fixture') {
      const o = plan.objects.find((x) => x.id === id);
      if (o) toggleAim(o, a);
    } else {
      const z = plan.zones.find((x) => x.id === id);
      if (z) toggleZoneAim(z, a);
    }
  };
  // The brief assistant: each message is turned into goals and locks, applied as ticked boxes the designer can untick.
  const [chatBusy, setChatBusy] = useState(false);
  useActivity(chatBusy, 'Thinking');
  // A short tour of the map, the first time it is shown in this browser; "How to use the map" replays it.
  const [tour, setTour] = useState<number | null>(null);
  useEffect(() => {
    if (part !== 2) return;
    let seen = false;
    try {
      seen = localStorage.getItem('retailtwin.briefMapTour') === 'seen';
    } catch {
      /* storage blocked: just show it */
    }
    if (!seen) setTour(0);
  }, [part]);
  const endTour = () => {
    setTour(null);
    try {
      localStorage.setItem('retailtwin.briefMapTour', 'seen');
    } catch {
      /* fine */
    }
  };
  const TOUR = [
    { icon: <SquareDashedMousePointer size={30} />, title: 'Tap an area', line: 'Keep the whole area as it is, or give it a goal.' },
    { icon: <MousePointerClick size={30} />, title: 'Tap a fixture', line: 'Same for one fixture. You can add a note too.' },
    { icon: <ZoomIn size={30} />, title: 'Zoom and move', line: 'Scroll or use + / − to zoom. Drag to move around.' },
    { icon: <SquareDashed size={30} />, title: 'Pick several at once', line: 'Turn on Select and drag a box, or Shift+click fixtures. Then set them all together. Switch to 3D to see the store in depth.' },
    { icon: <Layers size={30} />, title: 'See your last run', line: 'Switch Seen by, Walking, Stopping or Crowding to spot what to change.' },
  ];
  // The fix pin under the pointer (or the list row), for its label and glow.
  const [pinTip, setPinTip] = useState<{ id: string; x: number; y: number } | null>(null);
  const chatIsOn = (c: ChatChange) =>
    c.type === 'lock-fixture' ? b.lockedObjects.includes(c.objectId)
    : c.type === 'fixture' ? aimGoal(c.objectId, c.aim) >= 0
    : c.type === 'lock' ? b.lockedZones.includes(c.zoneId)
    : c.type === 'zone' ? zoneAimGoal(c.zoneId, c.aim) >= 0
    : b.goals.some((g) => g.kind === c.kind && (c.kind !== 'more-footfall' || g.categoryId === c.categoryId));
  const chatToggle = (c: ChatChange) => {
    if (c.type === 'lock-fixture') return toggleLockObj(c.objectId);
    if (c.type === 'fixture') {
      const o = plan.objects.find((x) => x.id === c.objectId);
      return o && toggleAim(o, c.aim);
    }
    if (c.type === 'lock') return toggleZone(c.zoneId);
    if (c.type === 'zone') {
      const z = plan.zones.find((x) => x.id === c.zoneId);
      return z && toggleZoneAim(z, c.aim);
    }
    const match = (g: Brief['goals'][number]) => g.kind === c.kind && (c.kind !== 'more-footfall' || g.categoryId === c.categoryId);
    onBrief({ ...b, goals: b.goals.some(match) ? b.goals.filter((g) => !match(g)) : [...b.goals, { kind: c.kind, categoryId: c.categoryId ?? undefined }] });
  };
  const sendChat = async (text: string) => {
    const msg = text.trim();
    if (!msg || chatBusy) return;
    const before = useSearch.getState().searches[searchKey]?.brief ?? b;
    const history = (before.chat ?? []).slice(-8).map((m) => ({ role: m.role, text: m.text }));
    onBrief({ ...before, chat: [...(before.chat ?? []), { role: 'user', text: msg }] });
    setChatBusy(true);
    const res = await briefChat({
      storeType: storeTypeLabel(useProject.getState().project.context),
      message: msg,
      history,
      categories: cats.map((c) => ({ id: c.id, text: c.name })),
      zones: plan.zones.filter((z) => z.categoryId).map((z) => ({ id: z.id, name: z.name, categoryId: z.categoryId ?? null })),
      briefSoFar: [
        ...before.goals.map((g) => goalLabel(g, cats)),
        ...before.lockedZones.map((id) => `Keep the ${plan.zones.find((z) => z.id === id)?.name ?? 'area'} area as it is`),
      ],
    });
    setChatBusy(false);
    const changes: ChatChange[] = [
      ...res.storeGoals.map((g): ChatChange => ({ type: 'store', kind: g.kind, categoryId: g.categoryId })),
      ...res.zoneGoals.map((g): ChatChange => ({ type: 'zone', zoneId: g.zoneId, aim: g.aim })),
      ...res.lockZones.map((id): ChatChange => ({ type: 'lock', zoneId: id })),
    ];
    // Apply everything the answer found to the latest brief, then add the answer.
    let next = useSearch.getState().searches[searchKey]?.brief ?? before;
    for (const c of changes) {
      if (c.type === 'lock' && !next.lockedZones.includes(c.zoneId)) next = { ...next, lockedZones: [...next.lockedZones, c.zoneId] };
      if (c.type === 'store' && !next.goals.some((g) => g.kind === c.kind && (c.kind !== 'more-footfall' || g.categoryId === c.categoryId))) next = { ...next, goals: [...next.goals, { kind: c.kind, categoryId: c.categoryId ?? undefined }] };
      if (c.type === 'zone' && !next.goals.some((g) => g.kind === 'zone' && g.zoneId === c.zoneId && (g.aim ?? 'seen') === c.aim)) {
        const z = plan.zones.find((x) => x.id === c.zoneId);
        const goals = next.goals.filter((g) => !(g.kind === 'zone' && g.zoneId === c.zoneId && g.aim === OPPOSITE[c.aim]));
        next = { ...next, goals: [...goals, { kind: 'zone', zoneId: c.zoneId, objectName: `the ${z?.name ?? 'this'} area`, aim: c.aim }] };
      }
    }
    onBrief({ ...next, chat: [...(next.chat ?? []), { role: 'assistant', text: res.reply, changes, untestable: res.untestable }] });
  };
  const ACTION_LABEL: Record<'lock' | FixtureAim, string> = { lock: 'Keep it in place', seen: 'Get it seen more', stops: 'More stops here', 'less-crowded': 'Less crowded here', quieter: 'Fewer shoppers here' };
  const noteBox = (kind: 'fixture' | 'zone', id: string, name: string, goalName: string) => {
    const m = remarkOf(id);
    const draft = noteDraft[id] ?? m?.text ?? '';
    return (
      <div className="mt-1 border-t border-line px-2 pb-1 pt-2">
        <div className="pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Anything else?</div>
        <textarea
          value={draft}
          onChange={(e) => setNoteDraft((d) => ({ ...d, [id]: e.target.value }))}
          rows={2}
          placeholder={kind === 'fixture' ? 'e.g. new launch, keep it facing the entrance' : 'e.g. this is our hero area, make it busier'}
          className="w-full resize-none rounded-lg border border-line bg-panel px-2 py-1.5 text-[12.5px] text-ink outline-none focus:border-accent"
        />
        <button
          type="button"
          disabled={!draft.trim() || noteBusy === id}
          onClick={() => void askNote(kind, id, name, goalName)}
          className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ink px-2 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-40"
        >
          {noteBusy === id ? <><PixelLoader /> Reading your note…</> : <><Sparkles size={13} /> {m ? 'Read it again' : 'Add to the brief'}</>}
        </button>
        {m && !noteBusy && (
          <div className="mt-2 rounded-lg bg-sunken/60 p-2">
            {m.error ? (
              <p className="text-[11.5px] text-warn">{m.error} Use the options above instead.</p>
            ) : m.actions?.length ? (
              <>
                <div className="mb-1 text-[11px] text-mute">From your note (untick any you don't want):</div>
                {m.actions.map((a) => {
                  const on = isOn(kind, id, a);
                  return (
                    <button key={a} type="button" role="checkbox" aria-checked={on} onClick={() => toggleAction(kind, id, a)} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-[12.5px] text-ink-2 hover:bg-sunken">
                      <span className={cx('grid h-4 w-4 shrink-0 place-items-center rounded border-2', on ? 'border-ink bg-ink text-white' : 'border-line')}>{on && <Check size={10} strokeWidth={3} />}</span>
                      {a === 'lock' ? <Lock size={13} /> : AIM_ICON[a]} {ACTION_LABEL[a]}
                    </button>
                  );
                })}
              </>
            ) : (
              <p className="mb-1 text-[11px] text-mute">Nothing here the simulation can test.</p>
            )}
            {/* What can't be tested is still kept: shown as "Noted", not as a tick box, since it is not scored */}
            {(m.untestable || !m.actions?.length) && !m.error && (
              <div className="mt-1 flex items-start gap-2 rounded-md border border-dashed border-line bg-panel px-2 py-1.5 text-[12.5px]">
                <NotebookPen size={13} className="mt-0.5 shrink-0 text-accent-ink" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-ink">Noted</span>
                  <span className="block text-[11px] leading-snug text-mute">{m.untestable ?? 'Saved with your brief.'} Kept as context; not tested or scored.</span>
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };
  const merch = plan.objects.filter((o) => o.visible !== false && ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(o.kind));
  const toggleNote = (id: string) => onBrief({ ...b, noteIds: b.noteIds.includes(id) ? b.noteIds.filter((x) => x !== id) : [...b.noteIds, id] });
  const toggleZone = (id: string) => {
    if (b.lockedZones.includes(id)) return onBrief({ ...b, lockedZones: b.lockedZones.filter((x) => x !== id) });
    const z = plan.zones.find((x) => x.id === id);
    onBrief(logMap({ ...b, lockedZones: [...b.lockedZones, id] }, `the ${z?.name ?? 'this'} area`, { type: 'lock', zoneId: id }));
  };
  const items = notes.map((n) => itemOf(n, r, plan, cats));
  const chosen = items.filter((it) => b.noteIds.includes(it.note.id));
  const goalCats = new Set(b.goals.filter((g) => g.kind === 'more-footfall').map((g) => g.categoryId));
  const goals = b.goals.length + (b.customText.trim() ? 1 : 0);
  const count = b.noteIds.length + goals;

  // The store faded, the included fixes bright: numbered pins (matching the cards), category areas shaded.
  const num = new Map(chosen.map((it, i) => [it.note.id, i + 1]));
  const pin = Math.max(plan.widthM, plan.depthM) / 26;
  const fixMap = (
    <div className="soft-canvas-shell h-[330px] rounded-xl p-2">
      <ArchPlan fp={plan} cats={cats} className="block h-full w-full">
        <rect x={-2} y={-2} width={plan.widthM + 4} height={plan.depthM + 4} fill="#ffffff" opacity={0.6} />
        {chosen.flatMap((it) =>
          it.zoneIds.map((zid) => {
            const z = plan.zones.find((x) => x.id === zid);
            if (!z) return null;
            const hot = hoverNote === it.note.id;
            const st = { fill: PICK, fillOpacity: hot ? 0.45 : 0.28, stroke: PICK, strokeWidth: hot ? 0.3 : 0.18 };
            return z.polygon?.length ? <polygon key={`${it.note.id}-${zid}`} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...st} /> : <rect key={`${it.note.id}-${zid}`} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...st} />;
          }),
        )}
        {chosen.flatMap((it) => {
          const pts = [
            ...it.objIds.map((id) => plan.objects.find((o) => o.id === id)).filter((o): o is NonNullable<typeof o> => !!o),
            ...(it.point ? [it.point] : []),
            ...(it.objIds.length || it.point ? [] : it.zoneIds.map((zid) => plan.zones.find((z) => z.id === zid)).filter((z): z is NonNullable<typeof z> => !!z).slice(0, 1)),
          ];
          const hot = hoverNote === it.note.id;
          const r0 = hot ? pin * 1.35 : pin;
          return pts.map((p, j) => (
            <g
              key={`${it.note.id}-${j}`}
              style={{ cursor: 'pointer' }}
              onPointerEnter={() => setHoverNote(it.note.id)}
              onPointerLeave={() => setHoverNote(null)}
              onClick={() => document.getElementById(`fix-${it.note.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            >
              <title>{KIND[kindOfNote(it.note)].one(it.label)}</title>
              <circle cx={p.x} cy={p.y} r={r0 * 1.7} fill={PICK} opacity={hot ? 0.3 : 0.18} />
              <circle cx={p.x} cy={p.y} r={r0} fill={PICK} stroke="#fff" strokeWidth={r0 / 4} />
              <text x={p.x} y={p.y} fontSize={r0 * 1.15} textAnchor="middle" dominantBaseline="central" fontWeight={700} fill="#fff">{num.get(it.note.id)}</text>
            </g>
          ));
        })}
      </ArchPlan>
    </div>
  );

  // The brief, one question at a time, centred: few words, big choices.
  const fresh = b.mode === 'new';
  const principles = [...(b.principles ?? []), ...(b.principlesText?.trim() ? [b.principlesText.trim()] : [])];
  // Improve: choose, fixes, customise, ready. New design: choose, design principles, ready.
  type StepId = 'choose' | 'fix' | 'custom' | 'principles' | 'ready';
  const Q: { id: StepId; title: string; line: string }[] = [
    { id: 'choose', title: 'What should the app do?', line: 'Improve the layout you have, or design a new one in the same store.' },
    ...(fresh
      ? [{ id: 'principles' as const, title: 'Design principles (optional)', line: 'Tell the AI how you want the new layout to work. Pick any that fit, or write your own.' }]
      : [
          { id: 'fix' as const, title: 'Pick what to fix', line: 'These come from What to change on your Analysis page. Untick any you want to leave as they are.' },
          { id: 'custom' as const, title: 'Customise it (optional)', line: 'Want more say? Keep things in place or set goals on the map, or tell the assistant. Go on if the fixes are enough.' },
        ]),
    { id: 'ready', title: 'Ready?', line: fresh ? `${principles.length} design principle${principles.length === 1 ? '' : 's'}` : `${b.noteIds.length} fix${b.noteIds.length === 1 ? '' : 'es'} · ${goals} goal${goals === 1 ? '' : 's'} · ${b.lockedZones.length + b.lockedObjects.length} kept` },
  ];
  const at = Math.min(part, Q.length - 1);
  const step = Q[at].id;
  const q = Q[at];
  // Anything set in step 2 (so its button says Review rather than Skip).
  const customised = b.goals.length > 0 || b.lockedZones.length > 0 || b.lockedObjects.length > 0 || (b.remarks ?? []).length > 0;
  const option = (on: boolean) =>
    cx('flex w-full items-center gap-2.5 rounded-xl border-2 px-3 py-2 text-left transition-colors', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-panel hover:border-mute');

  return (
    <div className={cx('mx-auto', step === 'fix' || step === 'custom' ? 'max-w-6xl' : 'max-w-3xl')}>
      {/* Progress: four dots on a line */}
      {/* Back, progress and Next in one row at the top, always in view */}
      <div className="mb-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="justify-self-start">
        {at > 0 ? (
          <button type="button" onClick={() => setPart((at - 1) as 0 | 1 | 2 | 3)} className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] text-ink-2 hover:bg-sunken"><ArrowLeft size={15} /> Back</button>
        ) : <span />}
        </div>
      <ol className="flex w-[320px] max-w-[45vw] items-center">
        {Q.map((x, i) => (
          <li key={i} className="flex flex-1 items-center last:flex-none">
            <button type="button" onClick={() => setPart(i as 0 | 1 | 2 | 3)} className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11.5px] font-bold transition-colors', i < at ? 'bg-accent text-white' : i === at ? 'bg-ink text-white ring-4 ring-accent/30' : 'bg-white text-mute shadow-sm ring-1 ring-line-strong')} aria-label={`Step ${i + 1}: ${x.title}`}>
              {i < at ? <Check size={14} strokeWidth={3} /> : i + 1}
            </button>
            {i < Q.length - 1 && <span className={cx('mx-1 h-0.5 flex-1 rounded-full', i < at ? 'bg-accent' : 'bg-line-strong')} />}
          </li>
        ))}
      </ol>
        <div className="justify-self-end">
        {at < Q.length - 1 && (
          (step === 'custom' && !customised) || (step === 'principles' && !principles.length) ? (
            <Button onClick={() => setPart((at + 1) as 0 | 1 | 2 | 3)}>Go on <ArrowRight size={15} /></Button>
          ) : (
            <Button variant="primary" onClick={() => setPart((at + 1) as 0 | 1 | 2 | 3)}>{Q[at + 1].id === 'ready' ? 'Review' : 'Next'} <ArrowRight size={15} /></Button>
          )
        )}
        </div>
      </div>

      <section className="soft-panel rounded-[22px] px-5 py-4 sm:px-7">
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">Step {at + 1} of {Q.length}</div>
        <h2 className="mt-0.5 text-[20px] font-semibold leading-tight text-ink">{q.title}</h2>
        <p className="mt-0.5 text-[12.5px] text-mute">{q.line}</p>

        <div className="mt-3.5">
          {step === 'choose' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Improve this layout or design a new one">
              {([
                ['improve', Wrench, 'Improve my layout', 'Keep your layout and fix it: move, turn or swap what is there.', 'You pick what to fix next.'],
                ['new', Sparkles, 'Design a new layout', 'Start over in the same store: new zones and floor shares, your fixtures rearranged, a new walkway.', 'A brief is optional.'],
              ] as const).map(([id, Icon, title, line, after]) => {
                const on = id === 'new' ? fresh : !fresh;
                return (
                  <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onBrief({ ...b, mode: id === 'new' ? 'new' : 'fine' })}
                    className={cx('rounded-2xl border-2 px-4 py-4 text-left transition-colors', on ? 'border-accent bg-accent-soft/50' : 'border-line bg-panel hover:border-accent/50')}>
                    <span className={cx('grid h-10 w-10 place-items-center rounded-xl', on ? 'bg-accent text-white' : 'bg-sunken text-ink-2')}><Icon size={19} /></span>
                    <span className="mt-2.5 block text-[16px] font-semibold text-ink">{title}</span>
                    <span className="mt-1 block text-[12.5px] leading-snug text-mute">{line}</span>
                    <span className="mt-2 block text-[11.5px] font-semibold text-ink-2">{after}</span>
                  </button>
                );
              })}
            </div>
          )}

          {step === 'fix' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="min-w-0 lg:col-span-7">
                {items.length ? (
                  <div className="space-y-3.5">
                    {(['high', 'medium', 'low'] as Priority[]).map((p) => {
                      const group = items.filter((it) => it.note.priority === p);
                      if (!group.length) return null;
                      return (
                        <section key={p}>
                          {/* Each priority as its own group, in the same colours as the Analysis page */}
                          <div className="mb-1.5 flex items-center gap-2">
                            <span className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-white" style={{ background: LEVEL_COLOR[p] }}>{LEVEL_NAME[p]}</span>
                            <span className="text-[11.5px] text-mute">{LEVEL_HINT[p]}</span>
                          </div>
                          <ul className="space-y-1.5">
                            {group.map((it) => {
                              const on = b.noteIds.includes(it.note.id);
                              const k = KIND[kindOfNote(it.note)];
                              return (
                                <li key={it.note.id} id={`fix-${it.note.id}`}>
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={on}
                                    onClick={() => toggleNote(it.note.id)}
                                    onPointerEnter={() => setHoverNote(it.note.id)}
                                    onPointerLeave={() => setHoverNote(null)}
                                    className={cx(option(on), 'border-l-[6px]', hoverNote === it.note.id && 'ring-4 ring-[#e0218a]/30')}
                                    style={{ borderLeftColor: LEVEL_COLOR[p] }}
                                  >
                                    <span className={cx('grid h-5 w-5 shrink-0 place-items-center rounded-md border-2', on ? 'border-accent bg-accent text-white' : 'border-line')}>{on && <Check size={13} strokeWidth={3} />}</span>
                                    {on ? (
                                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-bold text-white" style={{ background: PICK }}>{num.get(it.note.id)}</span>
                                    ) : (
                                      <span className="h-5 w-5 shrink-0" />
                                    )}
                                    <span className={cx('min-w-0 flex-1 text-[12.5px] leading-snug', on ? 'text-ink' : 'text-mute')}>{k.one(it.label)}</span>
                                    <span className="shrink-0 text-mute">{k.icon}</span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[13px] text-mute">Nothing to fix. Go on to your goals.</p>
                )}
              </div>
              <div className="min-w-0 lg:col-span-5">
                <div className="lg:sticky lg:top-4">
                  {fixMap}
                  <p className="mt-1.5 shrink-0 text-center text-[12.5px] text-mute">Hover a fix or a number to match them up.</p>
                </div>
              </div>
            </div>
          )}

          {step === 'custom' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="min-w-0 lg:col-span-8">
              <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={() => setTour(0)} className="inline-flex items-center gap-1.5 rounded-full bg-sunken px-3 py-1.5 text-[12.5px] text-ink-2 hover:bg-sunken/70"><HelpCircle size={14} /> How to use the map</button>
                <Segmented
                  size="sm"
                  value={bg}
                  onChange={setBg}
                  options={[
                    { value: 'plan' as const, label: 'Plan' },
                    { value: 'exposure' as const, label: <span className="inline-flex items-center gap-1.5"><Eye size={13} />Seen by</span> },
                    { value: 'footfall' as const, label: <span className="inline-flex items-center gap-1.5"><Footprints size={13} />Walking</span> },
                    { value: 'dwell' as const, label: <span className="inline-flex items-center gap-1.5"><Hand size={13} />Stopping</span> },
                    { value: 'congestion' as const, label: <span className="inline-flex items-center gap-1.5"><Users size={13} />Crowding</span> },
                  ]}
                />
              {bg !== 'plan' && (
                <div className="mb-2 flex items-center gap-2 text-[11.5px] text-mute">
                  <span>From your last run:</span>
                  <span>{bg === 'exposure' ? 'Few walk past' : bg === 'footfall' ? 'Few walk here' : bg === 'dwell' ? 'Nobody stops' : 'Never crowded'}</span>
                  <span className="h-2 w-24 rounded-full" style={{ background: `linear-gradient(to right, ${RAMPS[bg].join(', ')})` }} aria-hidden />
                  <span>{bg === 'exposure' ? 'Most walk past' : bg === 'footfall' ? 'Busiest path' : bg === 'dwell' ? 'Most browsing' : 'Most crowded'}</span>
                </div>
              )}
              </div>
            <div
              ref={mapBox}
              className={cx('soft-canvas-shell relative h-[440px] touch-none rounded-xl p-2', view.zoom > 1 && 'cursor-grab active:cursor-grabbing')}
              onClick={() => dim === '2d' && !drag.current?.moved && (setMenu(null), setPinTip(null))}
              onPointerDown={(e) => {
                if (dim === '3d') return;
                if (selectMode) {
                  setBox({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
                  drag.current = { x: e.clientX, y: e.clientY, moved: false };
                  return;
                }
                drag.current = { x: e.clientX, y: e.clientY, moved: false };
              }}
              onPointerMove={(e) => {
                const rect = mapBox.current?.getBoundingClientRect();
                if (rect) lastPtr.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
                if (dim === '3d') return;
                if (box) {
                  setBox({ ...box, x1: e.clientX, y1: e.clientY });
                  if (drag.current && Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y) > 4) drag.current.moved = true;
                  return;
                }
                const d = drag.current;
                if (!d || view.zoom <= 1) return;
                const dx = e.clientX - d.x;
                const dy = e.clientY - d.y;
                if (!d.moved && Math.hypot(dx, dy) < 4) return;
                d.moved = true;
                setMenu(null);
                const k = metresPerPx();
                setView((v) => ({ ...v, cx: v.cx - dx * k, cy: v.cy - dy * k }));
                d.x = e.clientX;
                d.y = e.clientY;
              }}
              onPointerUp={(e) => {
                if (box && drag.current?.moved) {
                  // Everything whose centre is inside the box joins the group (Shift adds to it).
                  const svg = mapBox.current?.querySelector('svg');
                  const ctm = svg?.getScreenCTM();
                  if (svg && ctm) {
                    const [x0, x1] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
                    const [y0, y1] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
                    const inside = merch.filter((o) => {
                      const pt = svg.createSVGPoint();
                      pt.x = o.x;
                      pt.y = o.y;
                      const q = pt.matrixTransform(ctm);
                      return q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
                    }).map((o) => o.id);
                    setMenu(null);
                    setSel((xs) => (e.shiftKey ? [...new Set([...xs, ...inside])] : inside));
                  }
                }
                setBox(null);
                setTimeout(() => (drag.current = null), 0);
              }}
              onClickCapture={(e) => {
                if (drag.current?.moved) e.stopPropagation();
              }}
            >
              {tour !== null && (
                <div className="absolute inset-0 z-40 grid place-items-center rounded-xl bg-ink/35 backdrop-blur-[1px]" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                  <div className="w-72 rounded-2xl bg-panel px-6 py-5 text-center shadow-xl">
                    <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-accent-soft text-accent-ink">{TOUR[tour].icon}</div>
                    <div className="text-[15px] font-semibold text-ink">{TOUR[tour].title}</div>
                    <p className="mt-1 text-[13px] leading-snug text-mute">{TOUR[tour].line}</p>
                    <div className="mt-4 flex justify-center gap-1.5">
                      {TOUR.map((_, i) => <span key={i} className={cx('h-1.5 rounded-full transition-all', i === tour ? 'w-5 bg-accent' : 'w-1.5 bg-line')} />)}
                    </div>
                    <div className="mt-4 flex items-center justify-between">
                      <button type="button" onClick={endTour} className="text-[12.5px] text-mute hover:text-ink-2">Close tour</button>
                      <Button variant="primary" size="sm" onClick={() => (tour < TOUR.length - 1 ? setTour(tour + 1) : endTour())}>{tour < TOUR.length - 1 ? 'Next' : 'Got it'}</Button>
                    </div>
                  </div>
                </div>
              )}
              {dim === '3d' ? (
                <div className="h-full">
                  <Suspense fallback={<div className="grid h-full place-items-center text-[12.5px] text-mute">Loading 3D…</div>}>
                    <ShopperMap3D
                      focus={null}
                      fp={plan}
                      cats={cats}
                      rows={seenRows}
                      colors={new Map(merch.map((o) => [o.id, sel.includes(o.id) ? GROUP : b.lockedObjects.includes(o.id) ? '#1d2129' : hasGoal(o.id) ? PICK : bg === 'exposure' ? seenColor.get(o.id) ?? '#d6d8dd' : '#d6d8dd']))}
                      heat={bgHeat && bg !== 'exposure' ? { canvas: bgHeat.canvas, width: r.grids.cols * r.grids.cell, depth: r.grids.rows * r.grids.cell } : null}
                      selectedId={menu?.kind === 'fixture' ? menu.id : null}
                      onSelect={(id) => {
                        if (shiftDown.current || selectMode) return toggleSel(id);
                        setSel([]);
                        setMenu({ kind: 'fixture', id, x: lastPtr.current.x, y: lastPtr.current.y });
                      }}
                      onHover={() => {}}
                    />
                  </Suspense>
                </div>
              ) : (
              <ArchPlan
                fp={plan}
                cats={cats}
                view={view}
                className="block h-full w-full"
                showZones={bg === 'plan'}
                zoneLines={bg !== 'plan'}
                beneath={bgHeat ? <image href={bgHeat.url} x={0} y={0} width={r.grids.cols * r.grids.cell} height={r.grids.rows * r.grids.cell} preserveAspectRatio="none" /> : undefined}
              >
                {plan.zones.filter((z) => b.lockedZones.includes(z.id) || (z.categoryId && goalCats.has(z.categoryId))).map((z) => {
                  const lockedZ = b.lockedZones.includes(z.id);
                  const style = { fill: lockedZ ? '#1d2129' : PICK, fillOpacity: lockedZ ? 0.35 : 0.2, stroke: lockedZ ? '#1d2129' : PICK, strokeWidth: 0.12, strokeDasharray: lockedZ ? '0.5 0.3' : undefined };
                  return z.polygon?.length ? <polygon key={z.id} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...style} /> : <rect key={z.id} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...style} />;
                })}
                {/* Every zone's floor is clickable (fixtures, drawn after, win where they stand) */}
                {plan.zones.filter((z) => z.categoryId).map((z) => {
                  const on = menu?.id === z.id;
                  const goal = zoneHasGoal(z.id);
                  const st = { fill: goal ? PICK : '#ffffff', fillOpacity: goal ? 0.18 : 0.001, stroke: on ? '#1d2129' : goal ? PICK : 'none', strokeWidth: on ? 0.2 : 0.14, strokeDasharray: goal && !on ? '0.45 0.25' : undefined, style: { cursor: 'pointer' }, onClick: (e: React.MouseEvent) => openMenu('zone', z.id, e) };
                  return z.polygon?.length ? (
                    <polygon key={`hit-${z.id}`} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...st}><title>{`${z.name}: click for options`}</title></polygon>
                  ) : (
                    <rect key={`hit-${z.id}`} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...st}><title>{`${z.name}: click for options`}</title></rect>
                  );
                })}
                {/* Every fixture is clickable: lock it, or make it a goal to be seen more */}
                {merch.map((o) => {
                  const lockedO = b.lockedObjects.includes(o.id);
                  const seen = hasGoal(o.id);
                  return (
                    <polygon
                      key={o.id}
                      points={corners(o).map((p) => `${p.x},${p.y}`).join(' ')}
                      fill={lockedO ? '#1d2129' : seen ? PICK : bg === 'exposure' ? seenColor.get(o.id) ?? '#d6d8dd' : bg === 'plan' ? '#ffffff' : '#f3f3f1'}
                      fillOpacity={lockedO ? 0.75 : seen ? 0.55 : bg === 'exposure' ? 0.95 : bg === 'plan' ? 0.001 : 0.92}
                      stroke={sel.includes(o.id) ? GROUP : menu?.id === o.id ? '#1d2129' : lockedO ? '#1d2129' : seen ? PICK : 'none'}
                      strokeWidth={sel.includes(o.id) ? 0.22 : menu?.id === o.id ? 0.18 : 0.12}
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                        if (e.shiftKey || selectMode) {
                          e.stopPropagation();
                          toggleSel(o.id);
                        } else {
                          setSel([]);
                          openMenu('fixture', o.id, e);
                        }
                      }}
                    >
                      <title>{`${fixtureLabel(o)}: click for options`}</title>
                    </polygon>
                  );
                })}
                {/* The fixes from part 1, numbered as there; hover for what each one is */}
                {chosen.flatMap((it) => {
                  const pts = [...it.objIds.map((id) => plan.objects.find((o) => o.id === id)).filter((o): o is NonNullable<typeof o> => !!o), ...(it.point ? [it.point] : [])];
                  const r0 = Math.max(plan.widthM, plan.depthM) / 40 / Math.sqrt(view.zoom);
                  return pts.map((p, j) => (
                    <g
                      key={`fix-${it.note.id}-${j}`}
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                        // Click a number to see which fix it is (click again, or elsewhere, to close).
                        e.stopPropagation();
                        const box = mapBox.current?.getBoundingClientRect();
                        if (!box) return;
                        setMenu(null);
                        setPinTip(pinTip?.id === it.note.id ? null : { id: it.note.id, x: e.clientX - box.left, y: e.clientY - box.top });
                      }}
                    >
                      {pinTip?.id === it.note.id && <circle cx={p.x} cy={p.y} r={r0 * 1.8} fill={PICK} opacity={0.3} />}
                      <circle cx={p.x} cy={p.y} r={r0} fill={PICK} stroke="#fff" strokeWidth={r0 / 4} />
                      <text x={p.x} y={p.y} fontSize={r0 * 1.15} textAnchor="middle" dominantBaseline="central" fontWeight={700} fill="#fff" style={{ pointerEvents: 'none' }}>{num.get(it.note.id)}</text>
                    </g>
                  ));
                })}
              </ArchPlan>
              )}
              {box && (
                // The box being dragged in Select mode.
                <div
                  className="pointer-events-none absolute z-30 rounded-md border-2 border-dashed"
                  style={{
                    borderColor: GROUP,
                    background: 'rgba(37, 99, 235, 0.08)',
                    left: Math.min(box.x0, box.x1) - (mapBox.current?.getBoundingClientRect().left ?? 0),
                    top: Math.min(box.y0, box.y1) - (mapBox.current?.getBoundingClientRect().top ?? 0),
                    width: Math.abs(box.x1 - box.x0),
                    height: Math.abs(box.y1 - box.y0),
                  }}
                />
              )}
              {/* View on the left (2D / 3D); tools on the right (pick several, zoom in 2D: 3D has its own) */}
              <div className="absolute left-3 top-3 z-10 rounded-full bg-panel/95 p-1 shadow-md ring-1 ring-line/60" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <Segmented size="sm" value={dim} onChange={(v) => (setDim(v), setMenu(null), setBox(null))} options={[{ value: '2d' as const, label: <span className="inline-flex items-center gap-1 px-1"><Layers size={12} />2D</span> }, { value: '3d' as const, label: <span className="inline-flex items-center gap-1 px-1"><Box size={12} />3D</span> }]} />
              </div>
              <div className="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-full bg-panel/95 p-1 shadow-md ring-1 ring-line/60" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <button type="button" onClick={() => (setSelectMode((v) => !v), setMenu(null))} className={cx('inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium', selectMode ? 'text-white' : 'text-ink-2 hover:bg-sunken')} style={selectMode ? { background: GROUP } : undefined} title="Pick several fixtures: click them, or drag a box (in 2D). Shift+click works too." aria-pressed={selectMode}>
                  <SquareDashed size={14} /> Select
                </button>
              </div>
              {dim === '2d' && (
                // Zoom, at the bottom right like the 3D view's own controls.
                <div className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-full bg-panel/90 p-1 shadow-sm backdrop-blur" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                  <button type="button" className="grid h-8 w-8 place-items-center rounded-full text-ink-2 hover:bg-sunken" onClick={() => zoomBy(1.4)} title="Zoom in" aria-label="Zoom in"><Plus size={15} /></button>
                  <button type="button" className="grid h-8 w-8 place-items-center rounded-full text-ink-2 hover:bg-sunken disabled:opacity-40" onClick={() => zoomBy(1 / 1.4)} disabled={view.zoom <= 1} title="Zoom out" aria-label="Zoom out"><Minus size={15} /></button>
                  <button type="button" className="grid h-8 w-8 place-items-center rounded-full text-ink-2 hover:bg-sunken disabled:opacity-40" onClick={() => setView({ zoom: 1, cx: plan.widthM / 2, cy: plan.depthM / 2 })} disabled={view.zoom <= 1} title="Back to the whole store" aria-label="Back to the whole store"><RotateCcw size={15} /></button>
                </div>
              )}
              {sel.length > 0 && (
                // The group menu: the same choices as one fixture, for every picked fixture at once.
                <div className="absolute left-3 top-16 z-20 w-64 rounded-xl bg-panel p-1.5 shadow-lg ring-2" style={{ ['--tw-ring-color' as string]: GROUP }} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-2 px-2 pb-1.5 pt-1">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11.5px] font-bold text-white" style={{ background: GROUP }}>{sel.length}</span>
                    <span className="min-w-0 flex-1 text-[12.5px] font-semibold text-ink">fixture{sel.length === 1 ? '' : 's'} picked</span>
                    <button type="button" onClick={() => setSel([])} className="text-[11.5px] text-mute underline hover:text-ink">Clear</button>
                  </div>
                  <button type="button" role="menuitemcheckbox" aria-checked={groupLocked()} onClick={groupLock} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-ink-2 hover:bg-sunken">
                    {groupLocked() ? <Unlock size={14} /> : <Lock size={14} />}
                    {groupLocked() ? 'Unlock them' : 'Keep them all in place'}
                  </button>
                  <div className="mx-2 my-1 border-t border-line" />
                  <div className="px-2 pb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Goal for all of them</div>
                  {FIXTURE_AIMS.map((a) => {
                    const on = groupAimOn(a.aim);
                    return (
                      <button key={a.aim} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => groupAim(a.aim)} className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-sunken', on ? 'font-medium text-ink' : 'text-ink-2')}>
                        <span className={cx('grid h-4 w-4 shrink-0 place-items-center rounded border-2', on ? 'border-ink bg-ink text-white' : 'border-line')}>{on && <Check size={10} strokeWidth={3} />}</span>
                        {AIM_ICON[a.aim]} {a.label}
                      </button>
                    );
                  })}
                  <p className="px-2 pt-1 text-[10.5px] text-faint">{selectMode ? 'Click fixtures to add or remove them, or drag a box.' : 'Shift+click to add or remove fixtures.'}</p>
                </div>
              )}
              {menuObj && menu && (
                // The fixture's menu, beside where it was clicked (kept inside the map box).
                <div
                  role="menu"
                  className="absolute z-20 max-h-[520px] w-64 overflow-y-auto rounded-xl bg-panel p-1.5 shadow-lg ring-1 ring-line"
                  style={{ left: Math.max(8, Math.min(menu.x + 10, (mapBox.current?.clientWidth ?? 300) - 248)), top: Math.max(8, Math.min(menu.y + 10, (mapBox.current?.clientHeight ?? 300) - 420)) }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start gap-2 px-2 pb-1.5 pt-1">
                    <span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug text-ink">{fixtureLabel(menuObj)}</span>
                    <button type="button" aria-label="Close" onClick={() => setMenu(null)} className="text-mute hover:text-ink"><X size={14} /></button>
                  </div>
                  <button type="button" role="menuitem" onClick={() => (toggleLockObj(menuObj.id), setMenu(null))} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-ink-2 hover:bg-sunken">
                    {b.lockedObjects.includes(menuObj.id) ? <Unlock size={14} /> : <Lock size={14} />}
                    {b.lockedObjects.includes(menuObj.id) ? 'Unlock it' : 'Keep it in place'}
                  </button>
                  <div className="mx-2 my-1 border-t border-line" />
                  <div className="px-2 pb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Goal for this fixture</div>
                  {FIXTURE_AIMS.map((a) => {
                    const on = aimGoal(menuObj.id, a.aim) >= 0;
                    return (
                      <button key={a.aim} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => toggleAim(menuObj, a.aim)} className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-sunken', on ? 'font-medium text-ink' : 'text-ink-2')}>
                        <span className={cx('grid h-4 w-4 shrink-0 place-items-center rounded border-2', on ? 'border-ink bg-ink text-white' : 'border-line')}>{on && <Check size={10} strokeWidth={3} />}</span>
                        {AIM_ICON[a.aim]} {a.label}
                      </button>
                    );
                  })}
                  {noteBox('fixture', menuObj.id, fixtureLabel(menuObj), fixtureLabel(menuObj))}
                </div>
              )}
              {menuZone && menu && (
                // The zone's menu: keep the whole area, or give it a goal.
                <div
                  role="menu"
                  className="absolute z-20 max-h-[520px] w-64 overflow-y-auto rounded-xl bg-panel p-1.5 shadow-lg ring-1 ring-line"
                  style={{ left: Math.max(8, Math.min(menu.x + 10, (mapBox.current?.clientWidth ?? 300) - 264)), top: Math.max(8, Math.min(menu.y + 10, (mapBox.current?.clientHeight ?? 300) - 420)) }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start gap-2 px-2 pb-1.5 pt-1">
                    <span className="h-3 w-3 shrink-0 translate-y-1 rounded-full" style={{ background: cats.find((c) => c.id === menuZone.categoryId)?.color ?? '#8a93a1' }} />
                    <span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug text-ink">{menuZone.name} <span className="font-normal text-mute">(whole area)</span></span>
                    <button type="button" aria-label="Close" onClick={() => setMenu(null)} className="text-mute hover:text-ink"><X size={14} /></button>
                  </div>
                  <button type="button" role="menuitem" onClick={() => (toggleZone(menuZone.id), setMenu(null))} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-ink-2 hover:bg-sunken">
                    {b.lockedZones.includes(menuZone.id) ? <Unlock size={14} /> : <Lock size={14} />}
                    {b.lockedZones.includes(menuZone.id) ? 'Unlock this area' : 'Keep this whole area in place'}
                  </button>
                  <div className="mx-2 my-1 border-t border-line" />
                  <div className="px-2 pb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Goal for this area</div>
                  {FIXTURE_AIMS.map((a) => {
                    const on = zoneAimGoal(menuZone.id, a.aim) >= 0;
                    return (
                      <button key={a.aim} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => toggleZoneAim(menuZone, a.aim)} className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-sunken', on ? 'font-medium text-ink' : 'text-ink-2')}>
                        <span className={cx('grid h-4 w-4 shrink-0 place-items-center rounded border-2', on ? 'border-ink bg-ink text-white' : 'border-line')}>{on && <Check size={10} strokeWidth={3} />}</span>
                        {AIM_ICON[a.aim]} {a.label}
                      </button>
                    );
                  })}
                  {noteBox('zone', menuZone.id, menuZone.name, `the ${menuZone.name} area`)}
                </div>
              )}
              {pinTip && pinTip.x >= 0 && (() => {
                const it = chosen.find((x) => x.note.id === pinTip.id);
                return it ? (
                  <div className="absolute z-30 max-w-[260px] rounded-lg bg-ink px-2.5 py-1.5 text-[12.5px] text-white shadow-lg" style={{ left: Math.min(pinTip.x + 14, (mapBox.current?.clientWidth ?? 300) - 270), top: Math.max(8, pinTip.y - 40) }}>
                    <b>Fix {num.get(it.note.id)}:</b> {KIND[kindOfNote(it.note)].one(it.label)}
                  </div>
                ) : null;
              })()}
              <p className="mt-1.5 shrink-0 text-[11.5px] text-mute">Scroll or use + / − to zoom, drag to move around. Click a fixture, or the floor of an area, to keep it in place or give it a goal.</p>
            </div>
              </div>
              <div className="min-w-0 lg:col-span-4">
              <BriefAssistant chat={b.chat ?? []} busy={chatBusy} onSend={sendChat} isOn={chatIsOn} onToggle={chatToggle} cats={cats} plan={plan} onLocate={locate} noteKept={noteKept} onRemoveNote={removeNote} onRemoveMessage={removeMessage} onClear={clearChat} />
              </div>
            </div>
          )}

          {step === 'principles' && (
            <div>
              <div className="flex flex-wrap gap-2">
                {DESIGN_PRINCIPLES.map((x) => {
                  const on = (b.principles ?? []).includes(x);
                  return (
                    <button key={x} type="button" role="checkbox" aria-checked={on} onClick={() => onBrief({ ...b, principles: on ? (b.principles ?? []).filter((y) => y !== x) : [...(b.principles ?? []), x] })}
                      className={cx('inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-[12.5px] transition-colors', on ? 'border-accent bg-accent-soft/60 text-ink' : 'border-line bg-panel text-ink-2 hover:border-mute')}>
                      {on && <Check size={13} strokeWidth={3} className="text-accent" />}{x}
                    </button>
                  );
                })}
              </div>
              <label className="mt-5 flex items-center gap-2 text-[13px] font-semibold text-ink" htmlFor="own-principles"><Pencil size={14} className="text-accent" aria-hidden /> Write your own <span className="font-normal text-mute">(optional)</span></label>
              <textarea
                id="own-principles"
                value={b.principlesText ?? ''}
                onChange={(e) => onBrief({ ...b, principlesText: e.target.value })}
                rows={4}
                maxLength={600}
                placeholder="e.g. Make the fragrance bar the first thing people see. Keep makeup and skincare next to each other. A calm, open feel with few tall fixtures."
                className="mt-1.5 w-full rounded-xl border-2 border-[rgb(84_112_180/0.35)] bg-[linear-gradient(180deg,var(--color-accent-soft),#fff_70%)] px-3.5 py-2.5 text-[13px] text-ink shadow-[0_1px_2px_rgb(28_27_25/0.05)] outline-none transition-[border-color,box-shadow] placeholder:text-mute hover:border-accent/60 focus:border-accent focus:bg-white focus:shadow-[0_0_0_4px_rgb(84_112_180/0.15)]"
              />
              <p className="mt-1.5 text-[12px] text-mute">The AI follows these over its usual retail rules. Private services (spa, treatments) always go to the back.</p>
            </div>
          )}

          {step === 'ready' && (
            <div>
              <div>
                {fresh ? (
                  <div className="px-4 py-3">
                    <div className="mb-2 flex items-center text-[13px] font-semibold text-ink">Your design principles<button type="button" onClick={() => setPart(1)} className="ml-auto text-[12.5px] font-normal text-accent-ink underline">Change</button></div>
                    {principles.length ? (
                      <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-ink-2">{principles.map((x, i) => <li key={i}>{x}</li>)}</ul>
                    ) : (
                      <p className="text-[12.5px] text-mute">None: the AI uses standard retail rules and aims to improve the whole store.</p>
                    )}
                  </div>
                ) : (
                  <BriefSoFar b={b} notes={notes} cats={cats} plan={plan} fixtureLabel={fixtureLabel} onBrief={onBrief} onBack={() => setPart(1)} />
                )}
              </div>
              <div className="mt-4 flex items-center gap-2 text-[13px] text-ink">
                {fresh ? <Sparkles size={15} className="text-accent" /> : <Wrench size={15} className="text-accent" />}
                <span className="font-semibold">{fresh ? 'Design a new layout' : 'Improve my layout'}</span>
                <button type="button" onClick={() => setPart(0)} className="text-[12.5px] text-mute underline underline-offset-2 hover:text-ink">Change</button>
              </div>
              {b.mode !== 'new' && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={b.mode === 'bold'}
                  onClick={() => onBrief({ ...b, mode: b.mode === 'bold' ? 'fine' : 'bold' })}
                  className={cx('mt-2 flex w-full items-start gap-3 rounded-xl border-2 px-3.5 py-2.5 text-left transition-colors', b.mode === 'bold' ? 'border-accent bg-accent-soft/50' : 'border-line bg-panel')}
                >
                  <span className={cx('mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors', b.mode === 'bold' ? 'justify-end bg-accent' : 'justify-start bg-line')}><span className="h-4 w-4 rounded-full bg-white shadow" /></span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-ink">Allow bigger changes</span>
                    <span className="block text-[11.5px] text-mute">Rearrange whole areas and turn or shift whole blocks of fixtures. Takes longer.</span>
                  </span>
                </button>
              )}
              {b.mode !== 'new' && <button
                type="button"
                role="switch"
                aria-checked={b.explore !== false}
                onClick={() => onBrief({ ...b, explore: b.explore === false })}
                className={cx('mt-2 flex w-full items-start gap-3 rounded-xl border-2 px-3.5 py-2.5 text-left transition-colors', b.explore !== false ? 'border-accent bg-accent-soft/50' : 'border-line bg-panel')}
              >
                <span className={cx('mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors', b.explore !== false ? 'justify-end bg-accent' : 'justify-start bg-line')}><span className="h-4 w-4 rounded-full bg-white shadow" /></span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-ink">Also look for other improvements</span>
                  <span className="block text-[11.5px] text-mute">Try changes elsewhere in the store too, without hurting your brief.</span>
                </span>
              </button>}
              {b.mode === 'new' && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={b.aiIdeas !== false}
                  onClick={() => onBrief({ ...b, aiIdeas: b.aiIdeas === false })}
                  className={cx('mt-2 flex w-full items-start gap-3 rounded-xl border-2 px-3.5 py-2.5 text-left transition-colors', b.aiIdeas !== false ? 'border-accent bg-accent-soft/50' : 'border-line bg-panel')}
                >
                  <span className={cx('mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors', b.aiIdeas !== false ? 'justify-end bg-accent' : 'justify-start bg-line')}><span className="h-4 w-4 rounded-full bg-white shadow" /></span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-ink">Let the AI suggest new fixtures</span>
                    <span className="block text-[11.5px] text-mute">Up to 2 new pieces, like a tester bar. Their effect is estimated, and they aren't in your SketchUp file.</span>
                  </span>
                </button>
              )}
              <Button variant="primary" className="mt-3 w-full justify-center py-2.5 text-[14px]" disabled={!count && b.mode !== 'new'} onClick={onStart}>
                <Sparkles size={17} /> {b.mode === 'new' ? 'Design a new layout' : 'Find a better layout'} <ArrowRight size={17} />
              </Button>
              {!count && <p className="mt-2 shrink-0 text-center text-[12.5px] text-mute">{b.mode === 'new' ? 'No brief: the design will aim to improve the whole store.' : 'Pick at least one fix or goal first.'}</p>}
            </div>
          )}
        </div>
      </section>

    </div>
  );
}

function BriefAssistant({ chat, busy, onSend, isOn, onToggle, cats, plan, onLocate, noteKept, onRemoveNote, onRemoveMessage, onClear }: {
  onRemoveMessage: (i: number) => void;
  onClear: () => void;
  onLocate: (kind: 'fixture' | 'zone', id: string) => void;
  noteKept: (id: string) => boolean;
  onRemoveNote: (id: string) => void;
  chat: ChatMsg[];
  busy: boolean;
  onSend: (text: string) => void;
  isOn: (c: ChatChange) => boolean;
  onToggle: (c: ChatChange) => void;
  cats: Category[];
  plan: FloorPlan;
}) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [chat.length, busy]);
  const zoneName = (id: string) => plan.zones.find((z) => z.id === id)?.name ?? 'this';
  const label = (c: ChatChange) =>
    c.type === 'lock-fixture' ? `Keep ${c.name} in place`
    : c.type === 'fixture' ? FIXTURE_AIMS.find((a) => a.aim === c.aim)!.goal(c.name)
    : c.type === 'lock' ? `Keep the ${zoneName(c.zoneId)} area as it is`
    : c.type === 'zone' ? FIXTURE_AIMS.find((a) => a.aim === c.aim)!.goal(`the ${zoneName(c.zoneId)} area`)
    : goalLabel({ kind: c.kind, categoryId: c.categoryId }, cats);
  const send = (t: string) => {
    onSend(t);
    setText('');
  };
  const examples = ['Less crowding overall', 'Faster trips for quick shoppers', 'More spontaneous stops', 'Make the cafe busier', "Don't touch skincare"];
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-accent-soft text-accent-ink"><Sparkles size={15} /></span>
          Brief assistant
        </span>
      }
      subtitle="Tell it what you want the new layout to do, in your own words. It turns that into goals and locks the simulation can test, and notes anything it can't."
      actions={
        chat.length ? (
          <button type="button" onClick={onClear} className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] text-mute hover:bg-sunken hover:text-ink" title="Clear the chat and undo what it added">
            <RotateCcw size={12} /> Clear
          </button>
        ) : undefined
      }
    >
      <div className="max-h-[300px] min-h-[120px] space-y-4 overflow-y-auto px-1 py-1">
        {!chat.length && (
          <div className="py-4 text-center">
            <p className="mb-3 text-[12.5px] text-mute">Try one of these, or write your own:</p>
            <div className="flex flex-wrap justify-center gap-2">
              {examples.map((e) => (
                <button key={e} type="button" onClick={() => send(e)} className="rounded-full bg-accent-soft/70 px-3 py-1.5 text-[12.5px] font-medium text-accent-ink transition-colors hover:bg-accent-soft">{e}</button>
              ))}
            </div>
          </div>
        )}
        {chat.map((m, i) => {
          // Tick boxes for what an answer added: tick to keep, untick to drop.
          const ticks = (changes?: ChatChange[]) =>
            changes && changes.length > 0 && (
              <div className="mt-2.5 space-y-1.5">
                {changes.map((c, j) => {
                  const on = isOn(c);
                  return (
                    <button
                      key={j}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => onToggle(c)}
                      className={cx('flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors', on ? 'border-accent/40 bg-panel' : 'border-dashed border-line bg-transparent')}
                    >
                      <span className={cx('grid h-4 w-4 shrink-0 place-items-center rounded border-2', on ? 'border-accent bg-accent text-white' : 'border-line bg-panel')}>{on && <Check size={10} strokeWidth={3} />}</span>
                      <span className="shrink-0 text-mute">{c.type === 'lock' || c.type === 'lock-fixture' ? <Lock size={13} /> : <Target size={13} />}</span>
                      <span className={cx('min-w-0 flex-1 text-[12.5px]', on ? 'text-ink' : 'text-mute')}>{label(c)}</span>
                      {!on && <span className="shrink-0 text-[10.5px] text-faint">off</span>}
                    </button>
                  );
                })}
              </div>
            );
          const noted = (text?: string | null) =>
            text && (
              <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-panel/70 px-3 py-2">
                <NotebookPen size={13} className="mt-0.5 shrink-0 text-accent-ink" />
                <span className="min-w-0 text-[11.5px] leading-relaxed text-mute"><b className="font-semibold text-ink-2">Noted</b> · {text} Kept as context, not tested.</span>
              </div>
            );
          // Delete: always visible, in the bubble's top-right corner.
          const del = (title: string, onDark = false) => (
            <button type="button" onClick={() => onRemoveMessage(i)} className={cx('absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full transition-colors', onDark ? 'text-white/60 hover:bg-white/15 hover:text-white' : 'text-faint hover:bg-sunken hover:text-bad')} title={title} aria-label={title}>
              <X size={12} />
            </button>
          );
          const showBtn = (kind: 'fixture' | 'zone', id: string) => (
            <button type="button" onClick={() => onLocate(kind, id)} className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink-2 hover:border-ink hover:text-ink" title="Zoom the map to it and open its options">
              <Crosshair size={11} /> Show on map
            </button>
          );

          if (m.role === 'user' && m.aboutId && m.aboutKind) {
            // A note from the map: which display, the message, then Show on map and Remove in one row.
            const kept = noteKept(m.aboutId);
            return (
              <div key={i} className="flex flex-col items-end gap-1.5">
                <span className="inline-flex max-w-[80%] items-center gap-1 text-[11px] text-mute"><MapPin size={11} className="shrink-0" /> <span className="truncate" title={m.about}>{m.about}</span></span>
                <div className="max-w-[80%] rounded-2xl rounded-br-md bg-ink px-3.5 py-2 text-[13px] text-white shadow-sm">{m.text}</div>
                <div className="flex items-center gap-1.5">
                  {showBtn(m.aboutKind, m.aboutId)}
                  {kept && (
                    <button type="button" onClick={() => onRemoveNote(m.aboutId!)} className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink-2 hover:border-bad hover:text-bad" title="Remove this note and anything it added">
                      <Trash2 size={11} /> Remove
                    </button>
                  )}
                </div>
              </div>
            );
          }
          if (m.role === 'user') {
            return (
              <div key={i} className="flex justify-end">
                <div className="relative max-w-[80%] rounded-2xl rounded-br-md bg-ink py-2 pl-3.5 pr-8 text-[13px] text-white shadow-sm">
                  {m.text}
                  {del('Delete this message and its answer', true)}
                </div>
              </div>
            );
          }
          if (m.fromMap) {
            return (
              <div key={i} className="flex">
                <div className="relative max-w-[90%] flex-1 rounded-2xl rounded-bl-md bg-sunken/70 py-3 pl-3.5 pr-8 text-[12.5px] text-ink-2">
                  {del('Delete this and undo it')}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="inline-flex items-center gap-1 text-[11px] text-mute"><MapPin size={11} /> Set on the map</span>
                    <span className="text-[12.5px] font-medium text-ink">{m.about}</span>
                    {m.aboutId && m.aboutKind && showBtn(m.aboutKind, m.aboutId)}
                  </div>
                  {ticks(m.changes)}
                </div>
              </div>
            );
          }
          return (
            <div key={i} className="group flex items-start gap-1">
              <div className="max-w-[90%] flex-1 rounded-2xl rounded-bl-md bg-sunken/70 px-3.5 py-3 text-[13px] leading-relaxed text-ink-2">
                <p>{m.text}</p>
                {ticks(m.changes)}
                {noted(m.untestable)}
              </div>
            </div>
          );
        })}
        {busy && <div className="inline-flex items-center gap-1.5 rounded-2xl bg-sunken/70 px-3 py-2 text-[12.5px] text-mute"><PixelLoader /> Thinking…</div>}
        <div ref={end} />
      </div>
      <form
        className="mt-3 shrink-0"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <div className="flex items-center gap-2 rounded-full border border-line bg-panel py-1.5 pl-4 pr-1.5 transition-colors focus-within:border-accent">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. Make the cafe busier, but keep skincare as it is"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-faint"
          />
          <button type="submit" disabled={!text.trim() || busy} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-white transition-opacity disabled:opacity-35" aria-label="Send">
            <SendHorizontal size={15} />
          </button>
        </div>
      </form>
    </Card>
  );
}

/** Everything in the brief, in one place, each removable. */
function BriefSoFar({ b, notes, cats, plan, fixtureLabel, onBrief, onBack, compact }: {
  compact?: boolean;
  b: Brief;
  notes: DesignNote[];
  cats: Category[];
  plan: FloorPlan;
  fixtureLabel: (o: FloorPlan['objects'][number]) => string;
  onBrief: (b: Brief) => void;
  onBack: () => void;
}) {
  const chip = 'inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1 text-[12.5px] font-medium text-white';
  const empty = !b.goals.length && !b.lockedZones.length && !b.lockedObjects.length && !(b.remarks ?? []).length;
  return (
    <div className={compact ? 'px-3 py-2.5' : 'px-4 py-3'}>
      {!compact && <div className="mb-2 text-[13px] font-semibold text-ink">Your brief</div>}
      <div className="space-y-3 text-[12.5px]">
        <div className="flex items-center gap-2">
          <span className="text-ink-2"><b>{b.noteIds.length}</b> of {notes.length} fixes from your analysis</span>
          <button type="button" onClick={onBack} className="ml-auto text-[12.5px] text-accent-ink underline">Change</button>
        </div>
        {b.goals.length > 0 && (
          <div>
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Goals</div>
            <div className="flex flex-wrap gap-1.5">
              {b.goals.map((g, i) => (
                <span key={i} className={chip}>
                  {goalLabel(g, cats)}
                  <button type="button" aria-label="Remove goal" onClick={() => onBrief({ ...b, goals: b.goals.filter((_, j) => j !== i) })}><X size={12} /></button>
                </span>
              ))}
            </div>
          </div>
        )}
        {(b.lockedZones.length > 0 || b.lockedObjects.length > 0) && (
          <div>
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Kept in place</div>
            <div className="flex flex-wrap gap-1.5">
              {b.lockedZones.map((id) => (
                <span key={id} className={chip}>
                  <Lock size={11} /> The {plan.zones.find((z) => z.id === id)?.name ?? 'area'} area
                  <button type="button" aria-label="Unlock" onClick={() => onBrief({ ...b, lockedZones: b.lockedZones.filter((x) => x !== id) })}><X size={12} /></button>
                </span>
              ))}
              {b.lockedObjects.map((id) => {
                const o = plan.objects.find((x) => x.id === id);
                return o ? (
                  <span key={id} className={chip}>
                    <Lock size={11} /> {fixtureLabel(o)}
                    <button type="button" aria-label="Unlock" onClick={() => onBrief({ ...b, lockedObjects: b.lockedObjects.filter((x) => x !== id) })}><X size={12} /></button>
                  </span>
                ) : null;
              })}
            </div>
          </div>
        )}
        {(b.remarks ?? []).length > 0 && (
          <div>
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Your notes</div>
            <ul className="space-y-1.5">
              {(b.remarks ?? []).map((m) => (
                <li key={m.id} className="flex items-start gap-2 rounded-lg bg-sunken/60 px-2.5 py-1.5">
                  <span className="min-w-0 flex-1"><b className="font-medium text-ink">{m.name}:</b> <span className="text-ink-2">"{m.text}"</span></span>
                  <button type="button" aria-label="Remove note" onClick={() => onBrief({ ...b, remarks: (b.remarks ?? []).filter((x) => x.id !== m.id) })} className="text-mute hover:text-ink"><X size={12} /></button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {empty && <p className="text-mute">No goals or locks yet. Ask the assistant, or click a fixture or an area on the map.</p>}
      </div>
    </div>
  );
}

/** Pink outlines for what a layout changed (fixtures and zones). */
function Changed({ fp, ids }: { fp: FloorPlan; ids: Set<string> }) {
  return (
    <>
      {fp.zones.filter((z) => ids.has(z.id)).map((z) =>
        z.polygon?.length ? (
          <polygon key={z.id} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} fill={PICK} fillOpacity={0.15} stroke={PICK} strokeWidth={0.12} strokeDasharray="0.4 0.25" />
        ) : (
          <rect key={z.id} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} fill={PICK} fillOpacity={0.15} stroke={PICK} strokeWidth={0.12} strokeDasharray="0.4 0.25" />
        ),
      )}
      {fp.objects.filter((o) => ids.has(o.id)).map((o) => <polygon key={o.id} points={corners(o).map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={PICK} strokeWidth={0.2} />)}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Step 2: the search, live                                            */
/* ------------------------------------------------------------------ */

const LOG_ICON: Record<LogEntry['status'], ReactNode> = {
  info: <CircleDot size={14} className="text-mute" />,
  testing: <PixelLoader />,
  kept: <Check size={14} strokeWidth={3} className="text-ok" />,
  dropped: <X size={14} className="text-faint" />,
  skipped: <Minus size={14} className="text-faint" />,
};

function SearchStep({ search, plan, cats, onStop, onNext }: { search: Search; plan: FloorPlan; cats: Category[]; onStop: () => void; /** Finished: go on to Compare. */ onNext?: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [search.log.length]);
  const finished = search.phase === 'done' || search.phase === 'error';
  const now = finished ? `Finished: ${search.tested} tried, ${search.kept.length} made`
    : search.phase === 'planning' ? (search.brief.customText.trim() ? 'Asking the AI which moves to try, and reading your goal…' : 'Asking the AI which moves to try first…')
    : search.phase === 'final' ? 'Running the full simulation of the new layout…'
    : `Trying changes: ${search.tested} tried, ${search.kept.length} made`;
  useActivity(!finished, now, finished ? null : search.overall);
  const changed = new Set(search.kept.flatMap((m) => m.ids));
  // While a change is being tried, the plan shows it in place, so the layout moves as the search works.
  const trial = !finished ? search.trial ?? null : null;
  const shown = trial?.fp ?? search.fp ?? plan;
  return (
    <div className="space-y-4">
      <div className="soft-panel px-4 py-3">
        <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold text-ink">
          {finished ? <Check size={16} className="text-ok" /> : <PixelLoader size="md" />} {now}
          {finished && onNext
            ? <Button variant="primary" size="sm" className="ml-auto" onClick={onNext}>Compare and choose <ArrowRight size={14} /></Button>
            : <span className="tnum ml-auto text-[13px] text-mute">{finished ? 100 : Math.round(search.overall * 100)}%</span>}
        </div>
        <ShopperTrack fraction={finished ? 1 : Math.max(0.03, search.overall)} done={finished} />
        {search.phase === 'testing' && (
          <div className="mt-2 flex justify-end">
            <Button size="sm" onClick={onStop}><Square size={12} /> Stop here and use the changes made</Button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-6" title="What the app is doing" subtitle={search.aiUsed ? 'The AI chose the order; the simulation decides what stays.' : 'The simulation decides what stays.'}>
          <ol className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
            {search.log.map((e, i) => <LogLine key={i} e={e} />)}
            <div ref={end} />
          </ol>
        </Card>
        <Card className="lg:col-span-6" title="The layout so far" subtitle={`${search.kept.length} change${search.kept.length === 1 ? '' : 's'} made so far, in pink${trial ? '; the change being tried pulses in amber' : ''}`}>
          <div className="soft-canvas-shell rounded-xl p-2">
            <ArchPlan fp={shown} cats={cats} className="block h-[360px] w-full">
              <Changed fp={shown} ids={changed} />
              {trial && <PulseMarks fp={shown} ids={trial.ids} color={TRYING} />}
            </ArchPlan>
          </div>
        </Card>
      </div>
    </div>
  );
}

function LogLine({ e }: { e: LogEntry }) {
  return (
    <li className={cx('flex items-start gap-2 rounded-lg px-2 py-1.5 text-[12.5px]', e.status === 'kept' && 'bg-ok-soft', e.status === 'testing' && 'bg-accent-soft')}>
      <span className="mt-0.5 shrink-0">{LOG_ICON[e.status]}</span>
      <span className="min-w-0">
        <span className={cx(e.status === 'dropped' || e.status === 'skipped' ? 'text-mute' : 'text-ink')}>
          {e.status === 'kept' ? 'Made: ' : e.status === 'dropped' ? 'Tried, not used: ' : e.status === 'skipped' ? 'Not possible: ' : e.status === 'testing' ? 'Trying: ' : ''}
          {e.text}
        </span>
        {e.detail && <span className="block text-[11.5px] text-mute">{e.detail}</span>}
      </span>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Steps 3 and 4: compare and decide                                   */
/* ------------------------------------------------------------------ */

const VERDICT: Record<Verdict, { icon: ReactNode; label: string; cls: string }> = {
  done: { icon: <Check size={14} strokeWidth={3} />, label: 'Reached', cls: 'bg-ok text-white' },
  partly: { icon: <ArrowRight size={13} />, label: 'Better, not there yet', cls: 'bg-warn-soft text-warn' },
  not: { icon: <X size={13} />, label: 'Not reached', cls: 'bg-sunken text-mute' },
};

function ResultStep({ search, r, plan, cats, notes, onAdjust, onUse, onReport }: {
  search: Search;
  r: SimulationResult;
  plan: FloorPlan;
  cats: Category[];
  notes: DesignNote[];
  onAdjust: () => void;
  /** Absent when looking back at a layout already in use. */
  onUse?: () => void;
  onReport?: (choice: 'new' | 'keep') => void;
}) {
  const [layer, setLayer] = useState<MapLayer>('footfall');
  const [selected, setSelected] = useState<string | null>(null);
  // The change card picked below: its fixture is selected, its zones outlined on both maps.
  const [moveId, setMoveId] = useState<string | null>(null);
  const pickFixture = (id: string) => { setMoveId(null); setSelected(id); };
  const final = search.final;
  const fpAfter = search.fp ?? plan;
  const markZones = (search.kept.find((m) => m.id === moveId)?.ids ?? []).filter((id) => fpAfter.zones.some((z) => z.id === id));
  // The areas that changed pulse on both maps: every change, or only the one picked in What changed.
  // The two maps: changes outlined (off for a whole new design, where everything changed), plan only, zoom together.
  const designedRun = search.kept.some((m) => m.kind === 'design');
  const [showChanges, setShowChanges] = useState(!designedRun);
  const [planOnly, setPlanOnly] = useState(false);
  const [zoomView, setZoomView] = useState<MapZoom>({ zoom: 1, cx: plan.widthM / 2, cy: plan.depthM / 2 });
  // The change picked in What changed pulses; otherwise every change gets a still outline, when shown.
  const pulseIds = moveId ? search.kept.find((m) => m.id === moveId)?.ids ?? [] : showChanges ? search.kept.flatMap((m) => m.ids) : [];
  const notesAfter = useMemo(() => (final ? designNotes(final, cats, fpAfter) : []), [final, cats, fpAfter]);
  const targets = useMemo(() => targetsOf(search.brief, notes, cats, r, plan), [search.brief, notes, cats, r, plan]);
  const outcome = useMemo(() => (final ? compareVariant(r, final, notes, notesAfter) : null), [r, final, notes, notesAfter]);
  const rowsBefore = useMemo(() => fixtureRows(r, 'all'), [r]);
  const rowsAfter = useMemo(() => (final ? fixtureRows(final, 'all') : []), [final]);

  if (search.phase === 'error' || !final || !outcome) {
    return (
      <Card>
        <div className="py-6 text-center">
          <div className="text-[15px] font-semibold text-ink">{search.phase === 'error' ? 'The search stopped' : 'No better layout found'}</div>
          <p className="mx-auto mt-1 max-w-md text-[13px] text-mute">{search.error ?? 'None of the changes tried helped your brief enough to use. Try different goals, or unlock more of the store.'}</p>
          <Button className="mt-4" onClick={onAdjust}><ArrowLeft size={14} /> Change the brief</Button>
        </div>
        {search.log.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer text-[12.5px] text-mute">What was tried</summary>
            <ol className="mt-2 space-y-1">{search.log.map((e, i) => <LogLine key={i} e={e} />)}</ol>
          </details>
        )}
      </Card>
    );
  }

  const verdicts = targets.map((t) => ({ t, v: verdict(t, r, final, notesAfter) }));
  // Better only when the search said so and the store as a whole did not get worse (rechecked here for older runs).
  const storeWorse = storeNet(r, final) < -STORE_SLACK;
  const better = search.assessment?.better !== false && !storeWorse;
  const fromAnalysis = verdicts.filter((x) => x.t.source === 'suggestion');
  const own = verdicts.filter((x) => x.t.source === 'goal');
  const reached = verdicts.filter((x) => x.v === 'done').length;
  const hasBrief = targets.length > 0 || search.brief.mode === 'new';
  const shared = sharedScale(layer, { result: r, rows: rowsBefore }, { result: final, rows: rowsAfter });
  const changed = new Set(search.kept.flatMap((m) => m.ids));

  return (
    <div className="dp sp cmp space-y-5">
      {/* The verdict first, in the Persona look: better (accent wash) or not (amber wash), with the key numbers. */}
      <section className="cmp-verdict" data-tone={better ? 'ok' : 'warn'} aria-label="The verdict">
        <span className="cmp-verdict-icon" aria-hidden>{better ? <Sparkles size={20} /> : <AlertTriangle size={20} />}</span>
        <div className="min-w-0 flex-1">
          <p className="cmp-verdict-title">{better ? (designedRun ? 'The new design works better' : 'A better layout was found') : 'No better layout found for this brief'}</p>
          <p className="cmp-verdict-text">
            {better
              ? 'Tested on the same shoppers as your current layout. Compare the two below, then decide.'
              : <>{storeWorse
                  ? 'It reaches more of the brief, but the rest of the store gets worse.'
                  : search.assessment?.newProblems.length
                  ? 'Every combination tried also caused new problems, cancelling out what it fixed.'
                  : 'The best combination tried was not clearly better on the full simulation.'}{' '}
                Your layout is already close to its best. The best attempt is below for reference.</>}
          </p>
        </div>
        <div className="cmp-verdict-nums">
          {targets.length > 0 && <div><b className="tnum">{reached}<span>/{targets.length}</span></b><span>brief items reached</span></div>}
          <div><b className="tnum">{search.kept.length}</b><span>change{search.kept.length === 1 ? '' : 's'} kept</span></div>
          {outcome.added.length > 0 && <div data-bad><b className="tnum">{outcome.added.length}</b><span>new problem{outcome.added.length === 1 ? '' : 's'}</span></div>}
        </div>
      </section>
      {!onUse && <p className="text-[12.5px] text-mute">This is the layout you're using now, compared with the one before.</p>}
      {/* The headline numbers, as on Analysis: the new layout, with what it was */}
      <div className="cmp-head"><div><div className="cmp-eyebrow">The new layout</div><h2 className="cmp-head-title">Headline numbers</h2></div></div>
      <KpiRow before={r} after={final} />

      {/* 1. Before and after first: the heatmaps, side by side, on one layer and colour scale */}
      <div id="compare-maps" className="cmp-head scroll-mt-4">
        <div>
          <div className="cmp-eyebrow">Compare</div>
          <h2 className="cmp-head-title">Before and after</h2>
          <p className="cmp-head-sub">{moveId ? 'The picked change pulses on both maps.' : 'Same shoppers, same colour scale. Scroll to zoom; both maps move together.'}</p>
        </div>
        <span className="flex flex-wrap items-center gap-2">
          {([['Show changes', showChanges, () => setShowChanges((v) => !v)], ['Plan only', planOnly, () => setPlanOnly((v) => !v)]] as const).map(([label, on, flip]) => (
            <button key={label} type="button" role="switch" aria-checked={on} onClick={flip} className="cmp-switch">
              <span className={cx('flex h-4 w-7 items-center rounded-full p-0.5', on ? 'justify-end bg-accent' : 'justify-start bg-line')}><span className="h-3 w-3 rounded-full bg-white shadow" /></span>
              {label}
            </button>
          ))}
          {!planOnly && <MapLayerPicker layer={layer} onLayer={setLayer} />}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ShopperMap result={r} fp={plan} cats={cats} rows={rowsBefore} filter="all" layer={layer} onLayer={setLayer} selectedId={selected} onSelect={pickFixture} markZones={markZones} pulseIds={pulseIds} pulseStill={!moveId} plain={planOnly} zoomView={zoomView} onZoomView={setZoomView} shared={shared} hidePicker title={<span className="flex items-center gap-2"><span className="rounded-full bg-sunken px-2 py-0.5 text-[11px] font-semibold text-mute">BEFORE</span> Your current layout</span>} />
        <ShopperMap result={final} fp={fpAfter} cats={cats} rows={rowsAfter} filter="all" layer={layer} onLayer={setLayer} selectedId={selected} onSelect={pickFixture} markZones={markZones} pulseIds={pulseIds} pulseStill={!moveId} plain={planOnly} zoomView={zoomView} onZoomView={setZoomView} shared={shared} hidePicker title={<span className="flex items-center gap-2"><span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white">AFTER</span> The new layout</span>} />
      </div>

      {/* What changed, right under the maps it points at */}
      <Card title="What changed" subtitle="Click one to find it on both maps">
        <ol className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
          {search.kept.map((m, i) => (
            <li key={m.id}>
              <button type="button" className={cx('flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left text-[12.5px] text-ink-2 hover:border-mute', m.id === moveId ? 'border-accent bg-accent-soft/50' : 'border-line bg-panel')} onClick={() => {
                if (moveId === m.id) { setMoveId(null); setSelected(null); return; }
                setMoveId(m.id);
                setSelected(m.ids.find((id) => fpAfter.objects.some((o) => o.id === id)) ?? null);
                document.getElementById('compare-maps')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}>
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-bold text-white" style={{ background: PICK }}>{i + 1}</span>
                <span className="min-w-0">{m.text}</span>
              </button>
            </li>
          ))}
        </ol>
        {changed.size === 0 && <p className="text-[12.5px] text-mute">No changes.</p>}
        <details className="mt-3">
          <summary className="cursor-pointer text-[12.5px] text-mute">Everything the app tried ({search.log.filter((e) => e.status === 'kept' || e.status === 'dropped').length})</summary>
          <ol className="mt-2 space-y-1">{search.log.map((e, i) => <LogLine key={i} e={e} />)}</ol>
        </details>
      </Card>

      {/* 1. The brief, ticked off: what came from the analysis, and what the designer added. Not shown when there was
          neither a brief nor design principles: then the trade-offs take the whole row. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {hasBrief && <Card
          className="lg:col-span-5"
          title={<span className="flex items-center gap-2">{search.brief.mode === 'new' && !targets.length ? 'Design principles' : 'Your brief'} {targets.length > 0 && <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] text-white">{reached} of {targets.length} reached</span>}</span>}
          actions={onUse && <Button size="sm" onClick={onAdjust}><Pencil size={13} /> Change the brief</Button>}
        >
          <div className="space-y-4">
            {fromAnalysis.length > 0 && <BriefGroup title="From What to change" hint="Found in your analysis" icon={<Lightbulb size={13} />} items={fromAnalysis} />}
            {own.length > 0 && <BriefGroup title="Your own" hint="Set on the map or with the assistant" icon={<Sparkles size={13} />} items={own} />}
            {!targets.length && (() => {
              const ps = [...(search.brief.principles ?? []), ...(search.brief.principlesText?.trim() ? [search.brief.principlesText.trim()] : [])];
              // None given: the standard retail principles, drawn as a little store. Given: the designer's own, as chips.
              if (search.brief.mode !== 'new') return null;
              return ps.length ? (
                <div className="flex flex-wrap gap-2">
                  {ps.map((x, i) => <span key={i} className="cmp-chip"><Sparkles size={12} className="text-accent" />{x}</span>)}
                </div>
              ) : (
                <PrinciplesMap />
              );
            })()}
          </div>
        </Card>}
        {/* 2. Better and worse, as a diagram: only what really moved; green grows right (better), amber left (worse) */}
        <Card className={hasBrief ? 'lg:col-span-7' : 'lg:col-span-12'} title="What got better, what it cost" subtitle={hasBrief ? undefined : 'No brief or design principles were set, so this is judged on the whole store.'}>
          <ChangeDiagram measures={outcome.measures} />
          {outcome.added.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <div className="cmp-eyebrow mb-2 flex items-center gap-1.5 text-warn"><AlertTriangle size={12} /> {outcome.added.length} new problem{outcome.added.length === 1 ? '' : 's'}</div>
              <div className="flex flex-wrap gap-1.5">
                {outcome.added.map((n) => {
                  const k = KIND[kindOfNote(n)];
                  const where = itemOf(n, final, fpAfter, cats).label.split(' · ')[0];
                  return (
                    <span key={n.id} className="cmp-chip cmp-chip-warn" title={k.one(itemOf(n, final, fpAfter, cats).label)}>
                      <span className="font-semibold text-ink">{where}</span><span className="text-warn">{k.label.toLowerCase()}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      </div>




      {/* AI fixture ideas: new pieces, not in the store's file, their effect only estimated */}
      {fpAfter.objects.some((o) => o.idea) && (
        <Card title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-accent" /> New fixtures from the AI <span className="rounded-full bg-sunken px-2 py-0.5 text-[11px] font-semibold text-mute">AI idea – estimated</span></span>}>
          <ul className="space-y-2">
            {fpAfter.objects.filter((o) => o.idea).map((o) => (
              <li key={o.id} className="text-[13px]">
                <span className="font-semibold text-ink">{o.name.replace(/ \(AI idea\)$/, '')}</span>
                <span className="text-mute"> · {o.width.toFixed(1)} × {o.depth.toFixed(1)} m in {fixtureZone(o, fpAfter.zones)?.name ?? 'the store'}. {o.idea!.why}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-mute">The simulation treats these as ordinary fixtures, so it can't tell how much more they make shoppers stop or buy. You'd need to model them in SketchUp.</p>
        </Card>
      )}

      {/* 6. The decision, once everything above has been seen */}
      {onReport && <ChooseLayout better={better} fpNew={fpAfter} onReport={onReport} designed={search.kept.some((m) => m.kind === 'design')} />}

    </div>
  );
}

/** Time in store, stops, spontaneous stops and path walked: the new value, what it was, and the change in colour. */
function KpiRow({ before, after }: { before: SimulationResult; after: SimulationResult }) {
  const hb = headline(before, 'all');
  const ha = headline(after, 'all');
  const tiles = [
    { label: 'Time in store', unit: 'min avg', digits: 1, a: ha.timeInStoreMin, b: hb.timeInStoreMin, min: 0.1, better: 'up' as const, kind: 'time' as const },
    { label: 'Stops', unit: 'per shopper', digits: 1, a: ha.stops, b: hb.stops, min: 0.05, better: 'up' as const, kind: 'stops' as const },
    { label: 'Spontaneous stops', unit: 'per shopper', digits: 2, a: ha.unplannedStops, b: hb.unplannedStops, min: 0.02, better: 'up' as const, kind: 'spont' as const },
    { label: 'Path walked', unit: 'm avg', digits: 0, a: ha.pathM, b: hb.pathM, min: 3, better: 'down' as const, kind: 'path' as const },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {tiles.map((t) => {
        const d = t.a.mean - t.b.mean;
        const moved = Number.isFinite(d) && Math.abs(d) >= t.min;
        const good = (d > 0) === (t.better === 'up');
        return (
          <div key={t.label} className="cmp-kpi flex items-end gap-3">
            <div className="min-w-0 flex-1">
            <div className="cmp-eyebrow">{t.label}</div>
            <div className="mt-1.5 flex items-baseline gap-1">
              <span className="tnum text-[24px] font-semibold tracking-[-0.01em] text-ink">{t.a.mean.toFixed(t.digits)}</span>
              <span className="text-[12.5px] text-mute">{t.unit}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-[11.5px]">
              {moved ? (
                <span className="cmp-delta tnum" data-good={good}>{d > 0 ? '▲ +' : '▼ −'}{Math.abs(d).toFixed(t.digits)}</span>
              ) : (
                <span className="cmp-delta" style={{ background: 'var(--color-sunken)', color: 'var(--color-faint)' }}>No change</span>
              )}
              <span className="text-faint">was {t.b.mean.toFixed(t.digits)}</span>
            </div>
            </div>
            <KpiPicture kind={t.kind} before={t.b.mean} after={t.a.mean} tone={!moved ? 'same' : good ? 'good' : 'bad'} />
          </div>
        );
      })}
    </div>
  );
}

/** A small picture for each KPI tile, drawn from the numbers: a clock for time, pins on a path for stops, a bag with
 *  sparkles for spontaneous stops, a route for the path walked. Grey shows before, colour shows after. */
type KpiKind = 'time' | 'stops' | 'spont' | 'path';
const star = (x: number, y: number, r: number) => `M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3} Z`;
function KpiPicture({ kind, before, after, tone }: { kind: KpiKind; before: number; after: number; tone: 'good' | 'bad' | 'same' }) {
  const c = tone === 'good' ? 'var(--color-ok)' : tone === 'bad' ? 'var(--color-warn)' : 'var(--color-faint)';
  const ghost = 'var(--color-line-strong)';
  const arc = (frac: number, r: number) => {
    const f = Math.min(0.999, Math.max(0.01, frac));
    const a = f * 2 * Math.PI;
    return `M 32 ${32 - r} A ${r} ${r} 0 ${f > 0.5 ? 1 : 0} 1 ${32 + r * Math.sin(a)} ${32 - r * Math.cos(a)}`;
  };
  let body: ReactNode;
  if (kind === 'time') {
    // An alarm clock: bells, a face with hour ticks, hands set to the new time; the ring round it fills with the minutes.
    const m = Math.min(after, 60);
    const mA = (m / 60) * 2 * Math.PI;
    const hA = ((m / 60) * 30 + 300) * (Math.PI / 180);
    body = (<>
      <path d={arc(before / 60, 27)} fill="none" stroke={ghost} strokeWidth={3} strokeLinecap="round" strokeDasharray="1.5 4" />
      <path d={arc(after / 60, 27)} fill="none" stroke={c} strokeWidth={3.5} strokeLinecap="round" />
      <circle cx={19} cy={15} r={5} fill={c} />
      <circle cx={45} cy={15} r={5} fill={c} />
      <line x1={22} y1={50} x2={19} y2={55} stroke="var(--color-ink-2)" strokeWidth={2} strokeLinecap="round" />
      <line x1={42} y1={50} x2={45} y2={55} stroke="var(--color-ink-2)" strokeWidth={2} strokeLinecap="round" />
      <circle cx={32} cy={33} r={19} fill="#fff" stroke={c} strokeWidth={3} />
      {Array.from({ length: 12 }, (_, k) => {
        const a = (k / 12) * 2 * Math.PI; const big = k % 3 === 0;
        return <line key={k} x1={32 + 15.5 * Math.sin(a)} y1={33 - 15.5 * Math.cos(a)} x2={32 + (big ? 12.5 : 14) * Math.sin(a)} y2={33 - (big ? 12.5 : 14) * Math.cos(a)} stroke="var(--color-ink-2)" strokeWidth={big ? 1.6 : 1} strokeLinecap="round" />;
      })}
      <line x1={32} y1={33} x2={32 + 7 * Math.sin(hA)} y2={33 - 7 * Math.cos(hA)} stroke="var(--color-ink)" strokeWidth={2.4} strokeLinecap="round" />
      <line x1={32} y1={33} x2={32 + 11 * Math.sin(mA)} y2={33 - 11 * Math.cos(mA)} stroke={c} strokeWidth={1.8} strokeLinecap="round" />
      <circle cx={32} cy={33} r={2} fill="var(--color-ink)" />
    </>);
  } else if (kind === 'stops') {
    // A map pin with the number of stops, drawn like the clock: white fill, one bold colour line.
    body = (<>
      <ellipse cx={32} cy={57} rx={9} ry={2.2} fill={c} opacity={0.18} />
      <path d="M32 56 C 22 44, 14 36, 14 25 a18 18 0 0 1 36 0 C 50 36, 42 44, 32 56 Z" fill="#fff" stroke={c} strokeWidth={3} strokeLinejoin="round" />
      <text x={32} y={31} textAnchor="middle" fontSize={15} fontWeight={700} fill={c}>{Math.round(after)}</text>
    </>);
  } else if (kind === 'spont') {
    // A shopping bag with a heart and a couple of sparkles: something caught their eye.
    body = (<>
      <path d="M17 24 h30 l-2.5 28 a3.5 3.5 0 0 1 -3.5 3.2 h-18 a3.5 3.5 0 0 1 -3.5 -3.2 z" fill="#fff" stroke={c} strokeWidth={3} strokeLinejoin="round" />
      <path d="M25 24 v-4 a7 7 0 0 1 14 0 v4" fill="none" stroke={c} strokeWidth={3} strokeLinecap="round" />
      <path d="M32 36 c-3 -3.6 -8 -0.4 -5.2 3.2 l5.2 5.2 l5.2 -5.2 c2.8 -3.6 -2.2 -6.8 -5.2 -3.2 z" fill={c} />
      <path d={star(53, 14, 5)} fill={c} />
      <path d={star(11, 20, 3.5)} fill={c} />
    </>);
  } else {
    // A walking person with a few footsteps behind.
    body = (<>
      <circle cx={36} cy={10} r={5.5} fill="#fff" stroke={c} strokeWidth={3} />
      <path d="M34 18 L31 35" stroke={c} strokeWidth={3.5} strokeLinecap="round" />
      <path d="M33 22 L41 28 M33 22 L24 27" stroke={c} strokeWidth={3} strokeLinecap="round" />
      <path d="M31 35 L38 44 L42 46 M31 35 L25 45 L21 47" stroke={c} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {[[6, 55], [13, 51], [20, 56]].map(([x, y], k) => <ellipse key={k} cx={x} cy={y} rx={2.6} ry={1.6} fill={c} opacity={0.3 + k * 0.2} />)}
    </>);
  }
  return <svg width={64} height={64} viewBox="0 0 64 64" className="shrink-0" role="img" aria-label={`Before ${before.toFixed(1)}, after ${after.toFixed(1)}`}>{body}</svg>;
}

type Choice = 'keep' | 'new';

/** The standard retail principles a new design follows when the designer gives none: one small card each, with a
 *  thumbnail of the store (entrance at the bottom) showing where the principle acts. */
const PRINCIPLE_CARDS: { title: string; line: string; draw: ReactNode }[] = [
  { title: 'Most-wanted at the back', line: 'Shoppers pass the rest on the way', draw: <rect x={4} y={4} width={40} height={9} rx={2.5} className="pc-on" /> },
  { title: 'Open entrance', line: 'Room to slow down and look', draw: <path d="M16 36 A8 7 0 0 1 32 36" className="pc-on" /> },
  { title: 'Impulse buys up front', line: 'Beside the path, near the door', draw: <><rect x={13} y={24} width={7} height={6} rx={1.5} className="pc-warm" /><rect x={28} y={24} width={7} height={6} rx={1.5} className="pc-warm" /></> },
  { title: 'Floor follows demand', line: 'Bigger sellers get more space', draw: <><rect x={6} y={14} width={16} height={11} rx={2} className="pc-on" /><rect x={24} y={16} width={10} height={9} rx={2} className="pc-on" opacity={0.7} /><rect x={36} y={18} width={6} height={7} rx={2} className="pc-on" opacity={0.45} /></> },
  { title: 'Spa kept private', line: 'Back corner, off the main path', draw: <rect x={32} y={4} width={12} height={12} rx={2.5} className="pc-on" strokeDasharray="2 1.5" /> },
];

function PrinciplesMap() {
  return (
    <div>
      <div className="cmp-eyebrow mb-2.5">Standard principles · none given</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {PRINCIPLE_CARDS.map((c) => (
          <div key={c.title} className="pc-card">
            <svg viewBox="0 0 48 40" className="pc-thumb" aria-hidden>
              <rect x={1} y={1} width={46} height={35} rx={5} className="pc-store" />
              <line x1={24} y1={36} x2={24} y2={8} className="pc-path" />
              {c.draw}
              <rect x={19} y={35} width={10} height={3} rx={1.5} className="pc-door" />
            </svg>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold leading-tight text-ink">{c.title}</div>
              <div className="mt-0.5 text-[11.5px] leading-snug text-mute">{c.line}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Starting points for "Design a new layout": the designer picks any, the AI follows them. */
const DESIGN_PRINCIPLES = [
  'Most-wanted categories at the back',
  'Impulse and new products by the entrance',
  'An open, uncluttered entrance',
  'One clear loop round the store',
  'Wide, easy aisles',
  'Open sightlines: low fixtures in the middle',
  'Related categories side by side',
  'A hero display facing the entrance',
  'Discovery: tables and islands to browse',
  'Make room for testing and trying',
];

/** The final choice: pick one of three cards, then its actions show underneath, each a clear button. */
function ChooseLayout({ better, fpNew, onReport, designed = false }: { better: boolean; fpNew: FloorPlan; onReport: (choice: 'new' | 'keep') => void; designed?: boolean }) {
  const [pick, setPick] = useState<Choice>(better ? 'new' : 'keep');
  const cards: { id: Choice; icon: ReactNode; title: string; line: string }[] = [
    { id: 'keep', icon: <ShieldCheck size={18} />, title: 'Keep my current layout', line: 'Nothing changes. Save its analysis as a report.' },
    { id: 'new', icon: <Sparkles size={18} />, title: 'Use the new layout', line: 'Take it back to SketchUp, with the report.' },
  ];
  const recommended: Choice = better ? 'new' : 'keep';
  return (
    <div>
      <div id="choose-layout" className="mb-3 scroll-mt-4"><div className="cmp-eyebrow">Your decision</div><h2 className="cmp-head-title">What do you want to do?</h2><p className="cmp-head-sub">Pick one. Its actions show underneath.</p></div>
      <div role="radiogroup" className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {cards.map((c) => {
          const on = pick === c.id;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPick(c.id)}
              className={cx('relative flex items-start gap-3 rounded-2xl border bg-panel p-4 text-left transition-colors', on ? 'border-accent ring-2 ring-accent/30' : 'border-line hover:border-mute')}
            >
              {c.id === recommended && <span className="absolute -top-2.5 left-4 rounded-full bg-accent px-2 py-0.5 text-[10.5px] font-semibold text-white">Recommended</span>}
              <span className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-xl', on ? 'bg-accent text-white' : 'bg-sunken text-ink-2')}>{c.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink">{c.title}</span>
                <span className="mt-0.5 block text-[12.5px] text-mute">{c.line}</span>
              </span>
              <span className={cx('mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2', on ? 'border-accent bg-accent text-white' : 'border-line')}>{on && <Check size={11} strokeWidth={3.5} />}</span>
            </button>
          );
        })}
      </div>

      {/* What the picked option does, one button per action */}
      <div className="mt-3 rounded-2xl border border-line bg-panel p-4">
        {pick === 'keep' && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <ActionRow icon={<FileText size={17} />} title="Save the report (PDF)" line="Your current layout's analysis, then the comparison with the new layout." action={<Button variant="primary" onClick={() => onReport('keep')}><FileText size={14} /> Save PDF</Button>} />
          </div>
        )}
        {pick === 'new' && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <SkpRow fp={fpNew} designed={designed} />
            <ActionRow icon={<FileText size={17} />} title="Save the report (PDF)" line="Before and after, the brief, what changed, both heatmaps." action={<Button variant="primary" onClick={() => onReport('new')}><FileText size={14} /> Save PDF</Button>} />
          </div>
        )}
      </div>
    </div>
  );
}

function ActionRow({ icon, title, line, action }: { icon: ReactNode; title: string; line: ReactNode; action: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-sunken/50 p-3">
      <div className="flex items-start gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-panel text-ink-2">{icon}</span>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-ink">{title}</div>
          <div className="text-[11.5px] text-mute">{line}</div>
        </div>
      </div>
      <div className="mt-auto">{action}</div>
    </div>
  );
}

/** Export to SketchUp: the designer's own .skp with the fixtures moved to where the new layout has them. */
/** designed: a whole new layout. Its own fixtures are moved, so they go back into the file; AI ideas are not in it. */
const FINISH: Record<string, { color: string; opacity?: number }> = {
  body: { color: '#e9e7e1' }, top: { color: '#f7f6f2' }, glass: { color: '#bcd3e0', opacity: 0.55 }, light: { color: '#fff4d6' }, dark: { color: '#3c3e42' },
};

/** A new design's extras for the .skp: its zones as floor areas, the AI's ideas as solids, the fixtures that did not fit
 *  onto a hidden tag. Null when the plan cannot be lined up with the model. */
function skpExtras(before: FloorPlan, fp: FloorPlan): SkpExtras | null {
  const fit = planToModel(before.objects);
  if (!fit) return null;
  const kept = new Set(fp.objects.map((o) => o.id));
  const oldZones = new Set(before.zones.map((z) => z.id));
  const ring = (z: Zone) => (z.polygon?.length ? z.polygon : [{ x: z.x - z.width / 2, y: z.y - z.depth / 2 }, { x: z.x + z.width / 2, y: z.y - z.depth / 2 }, { x: z.x + z.width / 2, y: z.y + z.depth / 2 }, { x: z.x - z.width / 2, y: z.y + z.depth / 2 }]);
  return {
    hide: before.objects.filter((o) => o.skpSource?.paths.length && !kept.has(o.id)).map((o) => o.skpSource!.paths),
    areas: fp.zones.filter((z) => !oldZones.has(z.id) && z.categoryId).map((z) => ({ name: `${z.name} zone`, points: ring(z).map(fit.point), color: z.color || '#8a93a1', opacity: 0.4 })),
    pieces: fp.objects.filter((o) => o.idea).map((o) => {
      const zc = fixtureZone(o, fp.zones)?.color || '#c9b8a6';
      const [x, y] = fit.point(o);
      return { name: o.name, x, y, rotation: o.rotation + fit.turnDeg, parts: o.idea!.parts.map((q) => ({ ...q, ...(q.finish === 'product' ? { color: zc } : FINISH[q.finish]) })) };
    }),
  };
}

function SkpRow({ fp, designed = false }: { fp: FloorPlan; designed?: boolean }) {
  const before = useProject((s) => s.project.floorPlan);
  const original = before.objects;
  const model = useProject((s) => s.project.floorPlan.model3d);
  const fromSkp = model?.format === 'skp' && fp.objects.some((o) => o.skpSource);
  const ideas = fp.objects.filter((o) => o.idea).length;
  const stay = designed ? original.filter((o) => o.skpSource && !fp.objects.some((x) => x.id === o.id)).length : 0;
  const designNote = designed
    ? ` The new zones come in as coloured floor areas${ideas ? `, the AI's ${ideas > 1 ? `${ideas} new fixtures` : 'new fixture'} as simple solids` : ''}, each on its own tag.${stay ? ` ${stay} fixture${stay > 1 ? 's' : ''} that didn’t fit go${stay > 1 ? '' : 'es'} on a hidden tag.` : ''}`
    : '';
  const [st, setSt] = useState<{ state: 'idle' | 'busy' | 'done' | 'error'; text?: string }>({ state: 'idle' });
  useActivity(st.state === 'busy', 'Exporting the SketchUp file');
  const input = useRef<HTMLInputElement>(null);
  const run = async (file: File) => {
    setSt({ state: 'busy' });
    try {
      const extras = designed ? skpExtras(before, fp) ?? undefined : undefined;
      const { blob, moved, skipped, added, hidden } = await exportSkp(file, fp.objects, extras);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${file.name.replace(/\.skp$/i, '')} - new layout.skp`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      setSt({ state: 'done', text: `Saved: ${moved} fixture${moved === 1 ? '' : 's'} moved${added ? `, ${added} new item${added === 1 ? '' : 's'} added` : ''}${hidden ? `, ${hidden} on the hidden tag` : ''}${skipped ? `, ${skipped} skipped (shared with other copies)` : ''}.` });
    } catch (e) {
      setSt({ state: 'error', text: (e as Error).message });
    }
  };
  return (
    <ActionRow
      icon={<Box size={17} />}
      title="Export to SketchUp (.skp)"
      line={fromSkp ? <>Your own model with the fixtures moved. You'll be asked for <b className="font-semibold text-ink-2">{model?.fileName}</b>.{designNote}</> : 'Only for stores imported from a .skp file.'}
      action={
        <>
          <Button disabled={!fromSkp || st.state === 'busy'} onClick={() => input.current?.click()}>
            {st.state === 'busy' ? <><PixelLoader /> Exporting…</> : <><Box size={14} /> {st.state === 'done' ? 'Export again' : 'Export .skp'}</>}
          </Button>
          <input ref={input} type="file" accept=".skp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(f); }} />
          {st.text && <p className={cx('mt-1.5 text-[11.5px]', st.state === 'error' ? 'text-warn' : 'text-ok')}>{st.text}</p>}
        </>
      }
    />
  );
}

/** One group of brief items with whether each was reached. */
function BriefGroup({ title, hint, icon, items }: { title: string; hint: string; icon: ReactNode; items: { t: { id: string; label: string }; v: Verdict }[] }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-accent-soft text-accent-ink">{icon}</span>
        <span className="text-[12.5px] font-semibold text-ink">{title}</span>
        <span className="text-[11px] text-faint">· {hint}</span>
      </div>
      <ul className="space-y-1">
        {items.map(({ t, v }) => (
          <li key={t.id} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1 text-[12.5px]">
            <span className={cx('grid h-5 w-5 shrink-0 place-items-center rounded-full', VERDICT[v].cls)}>{VERDICT[v].icon}</span>
            <span className="min-w-0 flex-1 text-ink-2">{t.label}</span>
            <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium', v === 'done' ? 'bg-ok-soft text-ok' : v === 'partly' ? 'bg-warn-soft text-warn' : 'bg-sunken text-mute')}>{VERDICT[v].label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MEASURE_ICON: Record<string, ReactNode> = {
  quiet: <EyeOff size={15} />,
  crowd: <Users size={15} />,
  seen: <Eye size={15} />,
  spont: <Hand size={15} />,
  quick: <Timer size={15} />,
  path: <Footprints size={15} />,
  time: <Clock size={15} />,
};

/** How far a measure moved, in steps of a real change, + for better: −3…+3. */
const stepsOf = (m: Measure) => {
  const d = m.after - m.before;
  return Number.isFinite(d) ? Math.max(-3, Math.min(3, (d / m.min) * (m.better === 'up' ? 1 : -1))) : 0;
};
const signedText = (m: Measure) => {
  const d = m.after - m.before;
  if (!Number.isFinite(d) || Math.abs(d) < m.min) return 'about the same';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(m.digits)}${m.unit === '%' || m.unit.startsWith('%') ? ' pts' : m.unit === 'per shopper' ? '' : ` ${m.unit}`}`;
};

/** A diverging bar per measure that really moved, centred on "no change": green to the right when better, amber to the left when worse. */
function ChangeDiagram({ measures }: { measures: Measure[] }) {
  const moved = measures
    .filter((m) => Number.isFinite(m.after - m.before) && Math.abs(m.after - m.before) >= m.min)
    .sort((a, b) => Math.abs(stepsOf(b)) - Math.abs(stepsOf(a)));
  const same = measures.length - moved.length;
  if (!moved.length) return <p className="py-2 text-[12.5px] text-mute">No measure changed noticeably.</p>;
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-[150px_1fr_120px] gap-3 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
        <span />
        <span className="flex justify-between"><span>← Worse</span><span>Better →</span></span>
        <span />
      </div>
      {moved.map((m) => {
        const st = stepsOf(m);
        return (
          <div key={m.key} className="grid grid-cols-[150px_1fr_120px] items-center gap-3 text-[12.5px]">
            <span className="flex min-w-0 items-center gap-1.5 text-ink-2"><span className="shrink-0 text-mute">{MEASURE_ICON[m.key]}</span><span className="truncate">{m.label}</span></span>
            <div className="relative h-2 rounded-full bg-sunken">
              <span className="absolute -top-1 left-1/2 h-4 w-px bg-line-strong" aria-hidden />
              <span className={cx('absolute top-0 h-2 rounded-full', st > 0 ? 'left-1/2 bg-ok' : 'right-1/2 bg-warn')} style={{ width: `${(Math.abs(st) / 3) * 50}%` }} />
              <span className={cx('absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-white shadow-sm', st > 0 ? 'bg-ok' : 'bg-warn')} style={{ left: `calc(${50 + (st / 3) * 50}% - 6px)` }} aria-hidden />
            </div>
            <span className="tnum text-right leading-tight">
              <span className={cx('font-semibold', st > 0 ? 'text-ok' : 'text-warn')}>{signedText(m)}</span>
              <span className="ml-1.5 text-[10.5px] text-faint">{m.before.toFixed(m.digits)}→{m.after.toFixed(m.digits)}</span>
            </span>
          </div>
        );
      })}
      {same > 0 && <p className="pt-0.5 text-[11.5px] text-faint">{same} other measure{same === 1 ? '' : 's'} stayed about the same.</p>}
    </div>
  );
}


/** The page title: Generate Layout and Compare Layouts are two tabs of the same page. */
function GenHead({ compare, action }: { compare: boolean; action?: ReactNode }) {
  return (
    <header className="rs-head gen-head">
      <div>
        <span className="rs-kicker">Design a better store</span>
        <h1>{compare ? 'Compare layouts' : 'Generate a new layout'}</h1>
        <p>{compare
          ? 'Your current layout against the new one, tested on the same shoppers. Then decide which to keep.'
          : 'Tell us what to improve. We’ll find a layout that does it, and test it on the same shoppers.'}</p>
      </div>
      {action}
    </header>
  );
}
