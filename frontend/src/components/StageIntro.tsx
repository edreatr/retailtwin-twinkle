/**
 * A full-screen intro page the first time someone moves forward into a step: a moving diagram of what happens there,
 * one casual line, and "Let's go". Shown once per step per browser (remembered in localStorage), never when going back,
 * and it can be turned off for all steps. Esc or Enter also continue.
 */
import { motion, useReducedMotion, type Transition } from 'motion/react';
import { ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STAGES } from '../domain/progress';
import type { StageId } from '../domain/types';
import { useEditor } from '../store/editorStore';

const SEEN_KEY = 'retailtwin.stageIntro.seen';
const OFF_KEY = 'retailtwin.stageIntro.off';

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked: the intro just shows again */ } };
const seenSet = () => new Set<string>(JSON.parse(read(SEEN_KEY) ?? '[]') as string[]);

const ACCENT = '#829b82';
const INK = '#5b5a57';
const LINE = '#cecbc7';
const PINK = '#e0218a';
const loop = (duration: number, delay = 0): Transition => ({ duration, delay, repeat: Infinity, ease: 'easeInOut' });

/** The store outline every diagram starts from. */
function Plan({ children }: { children?: ReactNode }) {
  return (
    <svg viewBox="0 0 240 150" className="h-full w-full" aria-hidden>
      <rect x="20" y="15" width="200" height="120" rx="6" fill="#f4f3f1" stroke={INK} strokeWidth="2.2" />
      <rect x="104" y="131" width="32" height="8" rx="2" fill={ACCENT} />
      {children}
    </svg>
  );
}

const SHELVES = [
  { x: 45, y: 35, w: 50, h: 12 }, { x: 145, y: 35, w: 50, h: 12 },
  { x: 45, y: 75, w: 50, h: 12 }, { x: 145, y: 75, w: 50, h: 12 },
];

function DesignDiagram() {
  return (
    <Plan>
      {/* zones tint in, then shelves drop into place one by one */}
      <motion.rect x="28" y="22" width="88" height="80" rx="4" fill="#eca5b8" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.35, 0.35, 0] }} transition={loop(4)} />
      <motion.rect x="124" y="22" width="88" height="80" rx="4" fill="#9fc3e7" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.35, 0.35, 0] }} transition={loop(4, 0.3)} />
      {SHELVES.map((s, i) => (
        <motion.rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx="2" fill={INK}
          initial={{ opacity: 0, y: -10 }} animate={{ opacity: [0, 1, 1, 0], y: [-10, 0, 0, 0] }} transition={loop(4, 0.4 + i * 0.25)} />
      ))}
      <motion.circle r="5" fill={PINK} initial={{ cx: 60, cy: 120 }} animate={{ cx: [60, 70, 170, 170], cy: [120, 41, 41, 81] }} transition={loop(4)} />
    </Plan>
  );
}

const FACES = ['#4f86c6', '#8b6fd6', '#e0a04f', '#5aa36f'];
function PersonaDiagram() {
  return (
    <svg viewBox="0 0 240 150" className="h-full w-full" aria-hidden>
      {FACES.map((c, i) => (
        <motion.g key={c} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: [0, -5, 0] }} transition={{ opacity: { delay: i * 0.2 }, y: loop(2.4, i * 0.3) }}>
          <circle cx={42 + i * 52} cy="62" r="20" fill={c} />
          <circle cx={36 + i * 52} cy="60" r="2.6" fill="#1d1d24" /><circle cx={48 + i * 52} cy="60" r="2.6" fill="#1d1d24" />
          <path d={`M${37 + i * 52} 69 Q${42 + i * 52} 73 ${47 + i * 52} 69`} stroke="#1d1d24" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </motion.g>
      ))}
      {/* a clock hand sweeping: when they come */}
      <circle cx="120" cy="118" r="14" fill="none" stroke={LINE} strokeWidth="2" />
      <motion.line x1="120" y1="118" x2="120" y2="107" stroke={ACCENT} strokeWidth="2.4" strokeLinecap="round" style={{ originX: '120px', originY: '118px' }} animate={{ rotate: 360 }} transition={{ duration: 3, repeat: Infinity, ease: 'linear' }} />
    </svg>
  );
}

const PATHS = [
  { cx: [120, 120, 70, 70, 120], cy: [132, 62, 62, 28, 28] },
  { cx: [120, 170, 170, 200, 120], cy: [132, 102, 62, 62, 132] },
  { cx: [120, 120, 170, 170, 70], cy: [132, 102, 102, 28, 28] },
];
function SimulationDiagram() {
  return (
    <Plan>
      {SHELVES.map((s, i) => <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx="2" fill={LINE} />)}
      {PATHS.map((p, i) => (
        <motion.circle key={i} r="4.5" fill={FACES[i]} animate={{ cx: p.cx, cy: p.cy }} transition={loop(5, i * 0.9)} />
      ))}
    </Plan>
  );
}

function AnalysisDiagram() {
  return (
    <Plan>
      <defs>
        <radialGradient id="si-hot"><stop offset="0" stopColor="#e2554f" stopOpacity="0.85" /><stop offset="1" stopColor="#f4c64e" stopOpacity="0" /></radialGradient>
        <radialGradient id="si-warm"><stop offset="0" stopColor="#f4c64e" stopOpacity="0.8" /><stop offset="1" stopColor="#5fb3a1" stopOpacity="0" /></radialGradient>
      </defs>
      <motion.ellipse cx="120" cy="110" rx="60" ry="30" fill="url(#si-hot)" animate={{ opacity: [0.2, 1, 0.2] }} transition={loop(3)} />
      <motion.ellipse cx="70" cy="60" rx="45" ry="28" fill="url(#si-warm)" animate={{ opacity: [0.2, 0.9, 0.2] }} transition={loop(3, 0.6)} />
      {SHELVES.map((s, i) => <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx="2" fill={INK} opacity="0.75" />)}
      {/* the quiet shelf gets flagged */}
      <motion.rect x="141" y="31" width="58" height="20" rx="4" fill="none" stroke={PINK} strokeWidth="2.4" strokeDasharray="5 3" animate={{ opacity: [0, 1, 1, 0] }} transition={loop(3, 1)} />
    </Plan>
  );
}

function NewLayoutDiagram() {
  return (
    <svg viewBox="0 0 240 150" className="h-full w-full" aria-hidden>
      {[0, 1].map((k) => (
        <g key={k} transform={`translate(${k * 128} 0)`}>
          <rect x="8" y="25" width="96" height="80" rx="5" fill="#f4f3f1" stroke={INK} strokeWidth="2" />
          <rect x="22" y="40" width="28" height="8" rx="2" fill={k ? LINE : INK} />
          <rect x="62" y="40" width="28" height="8" rx="2" fill={INK} />
          <rect x="62" y="70" width="28" height="8" rx="2" fill={INK} />
          {k === 1 && <motion.rect width="28" height="8" rx="2" fill={PINK} animate={{ x: [22, 22, 22], y: [40, 70, 70] }} transition={loop(3)} />}
          {k === 0 && <rect x="22" y="70" width="28" height="8" rx="2" fill={LINE} />}
        </g>
      ))}
      <motion.path d="M108 65 L124 65 M118 59 L124 65 L118 71" stroke={ACCENT} strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" animate={{ x: [0, 4, 0] }} transition={loop(1.4)} />
      <motion.g animate={{ scale: [0.6, 1, 1, 0.6], opacity: [0, 1, 1, 0] }} transition={loop(3, 0.6)} style={{ originX: '185px', originY: '125px' }}>
        <circle cx="185" cy="125" r="11" fill={ACCENT} />
        <path d="M180 125 L184 129 L191 121" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </motion.g>
    </svg>
  );
}

const INTRO: Partial<Record<StageId, { title: string; line: string; diagram: () => JSX.Element }>> = {
  editor: { title: 'Did your floor plan come in right?', line: 'Have a look. Something off? Fix it here, then tell us what each zone sells.', diagram: DesignDiagram },
  scenario: { title: "Now, who's shopping?", line: 'Pick your shoppers and when they show up.', diagram: PersonaDiagram },
  simulation: { title: 'Hit play and watch them shop.', line: 'Little shoppers walk your store, stop at shelves and head out.', diagram: SimulationDiagram },
  results: { title: "Here's what happened.", line: "See where they went, and what's not working.", diagram: AnalysisDiagram },
  generate: { title: "Let's make it better.", line: "Pick the fixes. We'll try them out and keep what works.", diagram: NewLayoutDiagram },
};

export function StageIntro() {
  const stage = useEditor((s) => s.stage);
  const prev = useRef<StageId | null>(null);
  const [show, setShow] = useState<StageId | null>(null);
  const [never, setNever] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    const from = prev.current;
    prev.current = stage;
    if (!from || from === stage || !INTRO[stage] || read(OFF_KEY)) return;
    const order = (s: StageId) => STAGES.findIndex((x) => x.id === s);
    if (order(stage) <= order(from)) return; // only when moving forward
    if (seenSet().has(stage)) return;
    setShow(stage);
  }, [stage]);

  const close = () => {
    if (!show) return;
    write(SEEN_KEY, JSON.stringify([...seenSet(), show]));
    if (never) write(OFF_KEY, '1');
    setShow(null);
  };

  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, never]);

  if (!show) return null;
  const intro = INTRO[show]!;
  const Diagram = intro.diagram;
  const n = STAGES.findIndex((x) => x.id === show) + 1;
  return (
    <motion.div
      className="fixed inset-0 z-[900] flex flex-col items-center justify-center overflow-y-auto px-6 py-10 text-center"
      style={{ background: 'radial-gradient(ellipse at 50% 42%, #f2f4ef 0%, #e6eae2 70%, #dfe4da 100%)' }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label={intro.title}
    >
      <motion.div
        className="flex w-full max-w-2xl flex-col items-center"
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
      >
        <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-ink">Step {n} · {STAGES[n - 1].short}</div>
        <div className="mt-6 h-[min(38vh,300px)] w-[min(560px,86vw)]">{reduce ? <div className="h-full opacity-90"><Diagram /></div> : <Diagram />}</div>
        <h1 className="mt-6 text-[clamp(26px,3.4vw,38px)] font-semibold leading-tight tracking-tight text-ink">{intro.title}</h1>
        <p className="mt-2 max-w-lg text-[15px] leading-relaxed text-ink-2">{intro.line}</p>
        <button type="button" onClick={close} autoFocus className="mt-8 inline-flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-[14px] font-semibold text-white shadow-lg transition-transform hover:-translate-y-0.5">
          Let's go <ArrowRight size={16} />
        </button>
        <label className="mt-4 flex cursor-pointer items-center gap-1.5 text-[11.5px] text-mute">
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} className="accent-[#829b82]" /> Skip these intros from now on
        </label>
      </motion.div>
    </motion.div>
  );
}
