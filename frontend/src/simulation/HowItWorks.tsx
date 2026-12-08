import { BookOpen, ChevronDown, ChevronLeft, ChevronRight, Eye, Pause, Play, Footprints, Repeat, Route, ShoppingBag, ShoppingCart, Target, Users, UsersRound } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { InfoTip } from '../components/InfoTip';
import { cx } from '../components/ui';
import { checkoutShare } from '../domain/checkout';
import { CITATIONS, type CitationKey } from '../domain/model';
import type { StoreContext } from '../domain/types';
import { useProject } from '../store/projectStore';

/**
 * "How the simulation works": the engine's logic in plain words, one step at a time, each with the studies it rests
 * on. No formulas or numbers: those are in Advanced settings on the Persona page, each with its source and status.
 */
interface Step {
  icon: ReactNode;
  title: string;
  /** The step in one line, shown first; the full text is one click away. */
  short: string;
  text: string;
  sources: CitationKey[];
  /** Where the store-specific input comes from (not a study): shown as a plain note. */
  input?: string;
  /** A per-zone input whose source is worded from where the project's values really came from (`inputSource`). */
  inputKey?: ZoneInput;
}

type ZoneInput = 'weight' | 'dwellBaseline';
const INPUT_LEAD: Record<ZoneInput, [string, string]> = {
  weight: ['Each zone’s pull (1–10)', 'the AI estimate you checked in Design'],
  dwellBaseline: ['How long each zone holds attention', 'part of the AI estimate in Design'],
};

/** Where the zones' pull or dwell came from: the client form (named), the designer's own numbers, or the AI estimate. */
export function inputSource(ctx: StoreContext, key: ZoneInput): string {
  const [lead, ai] = INPUT_LEAD[key];
  const cats = ctx.categories;
  const form = cats.filter((c) => c.from?.[key]?.kind === 'client-form');
  const user = cats.filter((c) => c.from?.[key]?.kind === 'user' || (key === 'weight' && c.weightEdited && !c.from?.weight));
  const file = ctx.clientForm?.file ?? form[0]?.from?.[key]?.file;
  const parts: string[] = [];
  const n = (k: number) => (k === cats.length ? '' : ` for ${k} zone${k === 1 ? '' : 's'}`);
  if (form.length) parts.push(`from the client form ${file ?? ''}`.trim() + n(form.length));
  if (user.length) parts.push(`your numbers in Design${n(user.length)}`);
  const rest = cats.length - form.length - user.length;
  if (rest > 0 || !parts.length) parts.push(parts.length ? `${ai} for the rest` : ai);
  return `${lead}: ${parts.join('; ')}.`;
}

const STEPS: Step[] = [
  {
    icon: <Users size={16} />,
    title: 'Shoppers arrive',
    short: 'People walk in at random moments, more of them at the hours your area is busiest.',
    text: 'People walk in one at a time at random moments, at the rate set for your scenario, busier at the hours your area is busiest. Wider doors take more of them.',
    sources: ['kleinrock1975'],
    input: 'How many come: the Persona page (lookup table, or the AI for your own scenario).',
  },
  {
    icon: <ShoppingBag size={16} />,
    title: 'Each has a reason for coming',
    short: 'Every shopper is on a mission: a quick trip, a considered buy, browsing, or a social outing.',
    text: 'Every shopper is on one of four missions: a quick trip, a considered purchase, browsing, or a social outing. The mission shapes how focused, curious and unhurried they are.',
    sources: ['babin1994', 'williams1985'],
    input: 'The mix of missions: the Persona page.',
  },
  {
    icon: <UsersRound size={16} />,
    title: 'Some come together',
    short: 'Friends and families come in, walk, stop and leave together as one group.',
    text: 'Many people shop with a friend or family: more at weekends and in leisure stores, fewer in errand stores. A group comes in, walks side by side, stops and leaves together, and needs room for all of them. The number of people stays the same; groups just bundle them.',
    sources: ['moussaid2010', 'zanlungo2015', 'james1953'],
    input: 'Who they come with: built in for each occasion and kind of store, or the AI for your own scenario (Persona page).',
  },
  {
    icon: <Target size={16} />,
    title: 'They choose where to go',
    short: 'Zones with a stronger pull draw more shoppers, and nearer ones are picked more often.',
    text: 'Zones with a stronger pull draw more shoppers, and nearer ones are more likely to be picked. Focused shoppers mind the walk more; browsers hardly mind it.',
    sources: ['huff1963'],
    inputKey: 'weight',
  },
  {
    icon: <Footprints size={16} />,
    title: 'They walk the store',
    short: 'Each takes the shortest clear route at walking pace, keeping their personal space.',
    text: 'Each takes the shortest clear route around shelves and walls, at a normal walking pace (slower in groups), keeping their personal space and stepping round other people. At a shelf they stand where there is room, keeping a polite distance from strangers.',
    sources: ['hart1968', 'bohannon2011', 'zanlungo2014', 'helbing1995', 'hall1966'],
  },
  {
    icon: <Eye size={16} />,
    title: 'Some things catch their eye',
    short: 'Walking past a shelf can lead to an unplanned stop. Browsers stop far more often.',
    text: 'Walking past a shelf can lead to an unplanned stop. Shoppers without a fixed goal stop more often and take more detours; focused shoppers mostly stick to their list.',
    sources: ['inman2004', 'larson2005'],
  },
  {
    icon: <Route size={16} />,
    title: 'Crowds and browsing',
    short: 'A crowded shelf gets skipped; relaxed shoppers browse longer at each stop.',
    text: 'A shelf that is already crowded gets skipped, and when it gets busy around them shoppers cut their stay short. Shoppers who are enjoying the trip browse longer at each stop than those who are there to get a job done, and a stop made in passing is a shorter look than one they came for.',
    sources: ['eroglu1990', 'harrell1980', 'babin1994', 'inman2004'],
    inputKey: 'dwellBaseline',
  },
  {
    icon: <ShoppingCart size={16} />,
    title: 'Some go to the checkout',
    short: '{share} of shoppers buy: they queue at the shortest line, pay, then leave.',
    text: 'When they are done, shoppers who buy queue at the counter with the shortest expected wait, pay (about a minute each, one at a time), then leave. While they queue they may look at the shelves beside the line. {share} of shoppers buy, picked at random, whatever their reason for coming; a group goes if anyone in it buys. This is not a sales forecast: it shows how the walk to the counter and the queue take people past zones, so moving the counter changes which zones they pass.',
    sources: ['conversion', 'payTime', 'kleinrock1975'],
    input: '{why}',
  },
  {
    icon: <Repeat size={16} />,
    title: 'Results you can trust',
    short: 'The same day is replayed many times; only differences bigger than the noise count.',
    text: 'A full run repeats your scenario many times (20 unless you change it), like living the same day over with different chance events, and reports the average and the range. When you compare two layouts, both are tested on the very same shoppers, so any difference comes from the layout. A difference only counts when it is bigger than the usual variation between repeats.',
    sources: ['sargent2013'],
  },
];


function Source({ k }: { k: CitationKey }) {
  const c = CITATIONS[k];
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-2">
      {c.short}
      <InfoTip label={`Reference: ${c.short}`} size={11} width={320}>
        <span className="block">{c.full}</span>
      </InfoTip>
    </span>
  );
}

/** Seconds each step shows while the tour plays on its own. */
const TOUR_MS = 6500;

/**
 * "How the simulation works" as a short guided tour: one step at a time, each with a small animated scene of the
 * store, a one-line summary, and the full explanation and its studies a click away. Plays on its own, or step through
 * with the arrows, the numbered rail, or the keyboard.
 */
export function HowItWorks() {
  const [open, setOpen] = useState(true);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [more, setMore] = useState(false);
  const reduce = useReducedMotion();
  const ctx = useProject((s) => s.project.context);
  const share = checkoutShare(ctx);
  const fill = (t: string) => t.replace('{share}', `${Math.round(share.rate * 100)}%`).replace('{why}', `The share: ${share.source === 'ai-suggested' ? `the AI’s estimate for your store type. ${share.why}` : share.why}`);
  const studies = new Set(STEPS.flatMap((s) => s.sources)).size;
  const go = (n: number) => { setI(Math.max(0, Math.min(STEPS.length - 1, n))); setMore(false); };
  useEffect(() => {
    if (!playing || !open) return;
    const t = window.setTimeout(() => (i < STEPS.length - 1 ? go(i + 1) : setPlaying(false)), TOUR_MS);
    return () => window.clearTimeout(t);
  }, [playing, open, i]);
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <section className="hiw soft-panel rounded-[20px] px-4 py-3.5" aria-roledescription="walkthrough">
      <button className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <BookOpen size={16} className="text-accent-ink" />
        <span className="text-[14px] font-semibold text-ink">How the simulation works</span>
        <span className="hidden text-[12px] text-mute sm:inline">· {STEPS.length} steps, each based on published research ({studies} studies)</span>
        <ChevronDown size={14} className={cx('ml-auto text-mute transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div
          className="mt-3"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); } }}
          aria-label="Use the left and right arrow keys to move between steps"
        >
          {/* The rail: every step as a numbered stop, the ones passed filled in. */}
          <ol className="hiw-rail" aria-label="Steps">
            {STEPS.map((st, k) => (
              <li key={st.title} className={cx(k < i && 'is-past', k === i && 'is-on')}>
                <button type="button" onClick={() => { setPlaying(false); go(k); }} aria-current={k === i ? 'step' : undefined} title={st.title}>
                  <span className="hiw-dot">{st.icon}</span>
                  <span className="hiw-rail-label">{st.title}</span>
                  {k === i && playing && <span key={i} className="hiw-timer" style={{ animationDuration: `${TOUR_MS}ms` }} aria-hidden />}
                </button>
              </li>
            ))}
          </ol>

          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <div className="hiw-stage">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={i} className="h-full w-full" initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}>
                  <Scene step={i} still={!!reduce} />
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="flex min-w-0 flex-col">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={i} initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }} className="flex-1">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-accent-ink">Step {i + 1} of {STEPS.length}</span>
                  <h3 className="mt-1 text-[18px] font-semibold leading-snug tracking-tight text-ink">{s.title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">{fill(s.short)}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-faint">Based on</span>
                    {s.sources.map((k) => <Source key={k} k={k} />)}
                  </div>
                  <button type="button" className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline" aria-expanded={more} onClick={() => { setMore(!more); setPlaying(false); }}>
                    <ChevronDown size={13} className={cx('transition-transform', more && 'rotate-180')} /> {more ? 'Less detail' : 'More detail'}
                  </button>
                  {more && (
                    <div className="dp-fade-up mt-1.5 space-y-1.5 text-[12px] leading-relaxed text-ink-2">
                      <p>{fill(s.text)}</p>
                      {(s.input || s.inputKey) && <p className="text-[11.5px] text-mute">{s.inputKey ? inputSource(ctx, s.inputKey) : fill(s.input!)}</p>}
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
              <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                <button type="button" className="hiw-btn" onClick={() => { setPlaying(false); go(i - 1); }} disabled={i === 0} aria-label="Previous step"><ChevronLeft size={15} /></button>
                <button type="button" className="hiw-btn is-wide" onClick={() => { if (last && !playing) go(0); setPlaying(!playing); }}>
                  {playing ? <><Pause size={13} /> Pause</> : <><Play size={13} /> {last ? 'Replay tour' : i === 0 ? 'Play tour' : 'Resume'}</>}
                </button>
                <button type="button" className="hiw-btn" onClick={() => { setPlaying(false); go(i + 1); }} disabled={last} aria-label="Next step"><ChevronRight size={15} /></button>
                <span className="tnum ml-auto text-[11.5px] text-faint">{i + 1} / {STEPS.length}</span>
              </div>
            </div>
          </div>
          <p className="mt-3 text-[11.5px] leading-snug text-mute">
            The research sets <b className="font-medium text-ink-2">how</b> shoppers behave; the exact amounts are reasonable starting values, not yet measured in your store. Each one, with its source, is under Advanced settings on the Persona page.
          </p>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* The little store each step plays out in.                                                                          */
/* ---------------------------------------------------------------------------------------------------------------- */

const C = { quick: '#2f6fed', considered: '#7c4dff', explore: '#f08c1a', social: '#2fa36b', ink: '#3c3e42', line: '#9a9da1' };
const DOOR = { x: 120, y: 132 };

/** A shopper dot that walks `path` over `dur` seconds, starting `begin` seconds in, forever (or sits at `at` when still). */
function Walker({ path, dur, begin = 0, color, r = 4, still, at, keyPoints, keyTimes }: { path: string; dur: number; begin?: number; color: string; r?: number; still: boolean; at: [number, number]; keyPoints?: string; keyTimes?: string }) {
  if (still) return <circle cx={at[0]} cy={at[1]} r={r} fill={color} stroke="#fff" strokeWidth={1.2} />;
  return (
    <circle r={r} fill={color} stroke="#fff" strokeWidth={1.2} opacity={0}>
      <animateMotion path={path} dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" calcMode={keyPoints ? 'linear' : undefined} keyPoints={keyPoints} keyTimes={keyTimes} />
      <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.08;0.9;1" dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" />
    </circle>
  );
}

function StorePlan({ zones = true }: { zones?: boolean }) {
  return (
    <g>
      {zones && <rect x={22} y={20} width={92} height={78} rx={3} fill="#d5ddec" opacity={0.75} />}
      {zones && <rect x={126} y={20} width={92} height={78} rx={3} fill="#f6e2c9" opacity={0.75} />}
      {/* shelves */}
      {[40, 78, 144, 182].map((x) => <rect key={x} x={x} y={32} width={10} height={52} rx={1.5} fill="#cfcdc8" stroke="#8a8782" strokeWidth={0.8} />)}
      {/* checkout */}
      <rect x={176} y={108} width={36} height={9} rx={1.5} fill="#cfcdc8" stroke="#8a8782" strokeWidth={0.8} />
      {/* walls, with the door gap at the bottom */}
      <path d="M106 132 H8 V8 H232 V132 H134" fill="none" stroke={C.ink} strokeWidth={3} strokeLinejoin="round" />
      <path d="M106 132 a14 14 0 0 1 14 -14" fill="none" stroke={C.line} strokeWidth={0.8} strokeDasharray="2 2" />
    </g>
  );
}

const lbl = { fontSize: 7.5, fontWeight: 600, fill: C.ink, fontFamily: 'ui-sans-serif, system-ui' } as const;

function Scene({ step, still }: { step: number; still: boolean }) {
  const enter = (x: number, y: number) => `M${DOOR.x} 150 L${DOOR.x} 112 L${x} ${y}`;
  const scenes: ReactNode[] = [
    // 1 Shoppers arrive: one at a time, at random moments
    <>
      <StorePlan />
      {[[64, 106, 0], [160, 104, 0.9], [96, 108, 2.1], [200, 100, 2.8]].map(([x, y, b], k) => (
        <Walker key={k} path={enter(x, y)} dur={3.6} begin={b} color={[C.quick, C.explore, C.considered, C.social][k]} still={still} at={[x, y]} />
      ))}
      <text x={DOOR.x} y={146} textAnchor="middle" {...lbl}>Entrance</text>
    </>,
    // 2 Each has a reason for coming
    <>
      <StorePlan zones={false} />
      {([['Quick trip', C.quick], ['Considered', C.considered], ['Browsing', C.explore], ['Social', C.social]] as const).map(([name, col], k) => (
        <g key={name} transform={`translate(${42 + k * 52} 70)`}>
          <circle r={9} fill={col} stroke="#fff" strokeWidth={2}>
            {!still && <animate attributeName="r" values="9;10.5;9" dur="1.6s" begin={`${k * 0.25}s`} repeatCount="indefinite" />}
          </circle>
          <text y={24} textAnchor="middle" {...lbl}>{name}</text>
        </g>
      ))}
    </>,
    // 3 Some come together
    <>
      <StorePlan />
      {[0, 6].map((dx) => <Walker key={`a${dx}`} path={`M${DOOR.x + dx} 150 L${DOOR.x + dx} 108 L${66 + dx} 104 L${66 + dx} 60`} dur={4.2} color={C.social} still={still} at={[66 + dx, 60]} />)}
      {[0, 6, 12].map((dx) => <Walker key={`b${dx}`} path={`M${DOOR.x + dx - 6} 150 L${DOOR.x + dx - 6} 110 L${168 + dx} 106 L${168 + dx} 64`} dur={4.6} begin={1.4} color={C.explore} still={still} at={[168 + dx, 64]} />)}
      <text x={66} y={124} textAnchor="middle" {...lbl}>pair</text>
      <text x={176} y={124} textAnchor="middle" {...lbl}>family</text>
    </>,
    // 4 They choose where to go: stronger pull, more shoppers
    <>
      <StorePlan />
      <path d={`M${DOOR.x} 118 Q 80 110 68 64`} fill="none" stroke="#4a5b78" strokeWidth={5} strokeLinecap="round" className="hiw-flow" />
      <path d={`M${DOOR.x} 118 Q 160 110 172 64`} fill="none" stroke="#b98a52" strokeWidth={1.6} strokeLinecap="round" className="hiw-flow" />
      <text x={68} y={56} textAnchor="middle" {...lbl}>pull 8</text>
      <text x={172} y={56} textAnchor="middle" {...lbl}>pull 3</text>
      {[0, 0.7, 1.4, 2.1].map((b) => <Walker key={b} path={`M${DOOR.x} 118 Q 80 110 68 64`} dur={2.8} begin={b} color={C.quick} r={3.2} still={still} at={[68, 64]} />)}
      <Walker path={`M${DOOR.x} 118 Q 160 110 172 64`} dur={2.8} begin={1} color={C.quick} r={3.2} still={still} at={[172, 64]} />
    </>,
    // 5 They walk the store: shortest clear route round the shelves
    <>
      <StorePlan />
      <path id="hiw-walk" d={`M${DOOR.x} 150 L${DOOR.x} 104 L64 104 L64 26 L112 26 L112 92`} fill="none" stroke={C.considered} strokeWidth={1.2} strokeDasharray="3 3" opacity={0.55} />
      <Walker path={`M${DOOR.x} 150 L${DOOR.x} 104 L64 104 L64 26 L112 26 L112 92`} dur={5} color={C.considered} still={still} at={[64, 60]} />
      {!still && <circle r={9} fill="none" stroke={C.considered} strokeOpacity={0.35}><animateMotion path={`M${DOOR.x} 150 L${DOOR.x} 104 L64 104 L64 26 L112 26 L112 92`} dur="5s" repeatCount="indefinite" /></circle>}
      <text x={150} y={124} textAnchor="middle" {...lbl}>keeps personal space</text>
    </>,
    // 6 Some things catch their eye: an unplanned stop at a shelf passed on the way
    <>
      <StorePlan />
      <circle cx={160} cy={58} r={10} fill="none" stroke="#e0a23a" strokeWidth={1.6} className={still ? undefined : 'hiw-ping'} />
      <Walker path={`M${DOOR.x} 150 L${DOOR.x} 104 L134 104 L134 58 L134 22 L220 22`} keyPoints="0;0.42;0.42;1" keyTimes="0;0.4;0.7;1" dur={5.5} color={C.explore} still={still} at={[134, 58]} />
      <text x={160} y={44} textAnchor="middle" {...lbl}>!</text>
      <text x={176} y={124} textAnchor="middle" {...lbl}>unplanned stop</text>
    </>,
    // 7 Crowds: a busy shelf gets skipped
    <>
      <StorePlan />
      {[[70, 50], [70, 62], [70, 74], [58, 56], [58, 70]].map(([x, y], k) => <circle key={k} cx={x} cy={y} r={4} fill={[C.quick, C.social, C.considered, C.explore, C.quick][k]} stroke="#fff" strokeWidth={1.2} />)}
      <circle cx={66} cy={62} r={20} fill="#c0392b" opacity={0.08} />
      <Walker path={`M${DOOR.x} 150 L${DOOR.x} 104 L96 96 L100 104 L160 104 L164 64`} dur={4.8} color={C.explore} still={still} at={[100, 100]} />
      <text x={66} y={96} textAnchor="middle" {...lbl}>too busy</text>
      <text x={164} y={124} textAnchor="middle" {...lbl}>tries elsewhere</text>
    </>,
    // 8 Checkout: queue, pay, leave
    <>
      <StorePlan />
      {[0, 1.4, 2.8].map((b, k) => (
        <Walker key={k} path="M150 70 L150 104 L168 112 L194 112 L194 112 L194 126 L134 126 L120 150" keyPoints="0;0.35;0.35;0.55;0.55;1" keyTimes="0;0.25;0.45;0.55;0.75;1" dur={4.2} begin={b} color={[C.considered, C.quick, C.social][k]} still={still} at={[168 + k * 9, 112]} />
      ))}
      <text x={194} y={104} textAnchor="middle" {...lbl}>pay</text>
    </>,
    // 9 Results you can trust: the same day replayed many times
    <>
      <StorePlan />
      {[
        `M${DOOR.x} 132 L${DOOR.x} 104 L64 104 L64 30 L110 30`,
        `M${DOOR.x} 132 L${DOOR.x} 100 L170 100 L170 30`,
        `M${DOOR.x} 132 L${DOOR.x} 108 L60 108 L60 60`,
        `M${DOOR.x} 132 L${DOOR.x} 96 L200 96 L200 40`,
        `M${DOOR.x} 132 L${DOOR.x} 102 L100 102 L100 40 L140 40`,
      ].map((d, k) => <path key={k} d={d} fill="none" stroke={C.quick} strokeWidth={1.4} opacity={0.35} className={still ? undefined : 'hiw-draw'} style={{ animationDelay: `${k * 0.45}s` }} />)}
      <rect x={176} y={110} width={48} height={16} rx={8} fill={C.ink} />
      <text x={200} y={121} textAnchor="middle" {...lbl} fill="#fff">× 20 runs</text>
    </>,
  ];
  return (
    <svg viewBox="0 0 240 152" className="block h-full w-full" role="img" aria-label={`Illustration: ${STEPS[step].title}`}>
      {scenes[step]}
    </svg>
  );
}
