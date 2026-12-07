import { Box, Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useProject } from '../store/projectStore';
import { loadModel } from '../store/modelAssets';

const ENTER_EVENT = 'retail-twin:enter-workspace';

interface Detail { go: () => void; x: number; y: number }

/**
 * Plays the landing → workspace transition: covers the screen, calls `go` once it is fully covered,
 * shows what is loading until the workspace has drawn (and an imported 3D model is read), then reveals it.
 * `origin` is where the wipe grows from (usually the clicked control); defaults to screen centre.
 */
export function enterWorkspace(go: () => void, origin?: { x: number; y: number }) {
  const detail: Detail = { go, x: origin?.x ?? window.innerWidth / 2, y: origin?.y ?? window.innerHeight * 0.52 };
  window.dispatchEvent(new CustomEvent<Detail>(ENTER_EVENT, { detail }));
}

/** Centre of an element, for use as a transition origin. */
export const originOf = (element: Element) => {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
};

const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** Shortest time the loading card stays up, so it reads instead of flashing. */
const MIN_LOADING_MS = 650;
/** Longest wait for the workspace before revealing anyway (a slow model shows its own loading in 3D). */
const MAX_LOADING_MS = 9000;

type Step = { label: string; done: boolean };

const frames = (n: number) => new Promise<void>((resolve) => {
  const tick = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => tick(left - 1)));
  tick(n);
});
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function LandingTransition() {
  const reduceMotion = useReducedMotion();
  const [run, setRun] = useState<Detail | null>(null);
  const [phase, setPhase] = useState<'cover' | 'loading' | 'reveal'>('cover');
  const [steps, setSteps] = useState<Step[]>([]);
  const handedOff = useRef(false);
  const runRef = useRef<Detail | null>(null);
  runRef.current = run;

  useEffect(() => {
    const begin = (event: Event) => {
      if (runRef.current) return; // ignore double clicks while a transition is running
      handedOff.current = false;
      setSteps([]);
      setPhase('cover');
      setRun((event as CustomEvent<Detail>).detail);
      document.documentElement.dataset.leaving = 'true';
    };
    window.addEventListener(ENTER_EVENT, begin);
    return () => window.removeEventListener(ENTER_EVENT, begin);
  }, []);

  const handoff = async () => {
    if (handedOff.current || !runRef.current) return;
    handedOff.current = true;
    const started = performance.now();
    setPhase('loading');

    const plan = () => useProject.getState().project.floorPlan;
    const mark = (index: number) => setSteps((list) => list.map((step, i) => (i === index ? { ...step, done: true } : step)));
    const initial: Step[] = [{ label: 'Reading your floor plan', done: false }, { label: 'Laying out walls, fixtures and zones', done: false }];
    setSteps(initial);
    await frames(2); // let the card paint before the heavy page mounts

    runRef.current.go(); // may replace the plan (sample, blank), so read it afterwards
    delete document.documentElement.dataset.leaving;
    mark(0);
    const asset = plan().model3d?.asset;
    if (asset) setSteps((list) => [...list, { label: 'Loading the 3D model', done: false }]);

    const work = (async () => {
      await frames(3); // the Design page has mounted and drawn its first frames
      mark(1);
      if (asset) { await loadModel(asset); mark(2); }
    })();
    await Promise.race([work, wait(MAX_LOADING_MS)]);
    const left = MIN_LOADING_MS - (performance.now() - started);
    if (left > 0 && !reduceMotion) await wait(left);
    await wait(reduceMotion ? 0 : 180); // a beat on the finished checklist
    setPhase('reveal');
  };

  const finish = () => {
    delete document.documentElement.dataset.leaving;
    setRun(null);
    setPhase('cover');
  };

  // Safety net: a throttled background tab can pause animation callbacks, so never get stuck covering the app.
  useEffect(() => {
    if (!run) return;
    const timer = window.setTimeout(() => { void handoff(); }, 1800);
    const hard = window.setTimeout(finish, MAX_LOADING_MS + 3000);
    return () => { window.clearTimeout(timer); window.clearTimeout(hard); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  if (!run) return null;
  const origin = `${run.x}px ${run.y}px`;
  const covering = phase === 'cover';
  const revealing = phase === 'reveal';
  const doneCount = steps.filter((s) => s.done).length;
  const progress = steps.length ? doneCount / steps.length : 0;

  return (
    <motion.div
      key={revealing ? 'reveal' : 'cover'}
      className="landing-transition"
      role="status"
      aria-live="polite"
      aria-label={revealing ? 'Design is ready' : 'Opening Design'}
      style={{ pointerEvents: revealing ? 'none' : 'auto' }}
      initial={revealing ? { opacity: 1 } : reduceMotion ? { opacity: 0 } : { clipPath: `circle(0% at ${origin})` }}
      animate={revealing ? { opacity: 0 } : reduceMotion ? { opacity: 1 } : { clipPath: `circle(150% at ${origin})` }}
      transition={reduceMotion ? { duration: 0.12 } : revealing ? { duration: 0.5, ease: EASE_OUT } : { duration: 0.62, ease: EASE_IN_OUT }}
      onAnimationComplete={() => { if (covering) void handoff(); else if (revealing) finish(); }}
    >
      <motion.div
        className="landing-transition-card"
        initial={revealing ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: reduceMotion ? 0 : 8, scale: reduceMotion ? 1 : 0.96 }}
        animate={revealing ? { opacity: 0, y: reduceMotion ? 0 : -6, scale: reduceMotion ? 1 : 1.03 } : { opacity: 1, y: 0, scale: 1 }}
        transition={revealing ? { duration: 0.32, ease: EASE_OUT } : { duration: 0.36, delay: reduceMotion ? 0 : 0.24, ease: EASE_OUT }}
      >
        <span className="landing-transition-mark">
          {!reduceMotion && <span className="landing-transition-ring" aria-hidden="true" />}
          <Box size={22} />
        </span>
        <p className="landing-transition-title">Opening Design</p>
        <div className="landing-transition-bar" aria-hidden="true">
          <motion.span
            initial={{ scaleX: 0.06 }}
            animate={{ scaleX: Math.max(0.06, revealing ? 1 : progress * 0.92 + 0.06) }}
            transition={{ duration: reduceMotion ? 0 : 0.45, ease: EASE_OUT }}
          />
        </div>
        <ul className="landing-transition-steps">
          <AnimatePresence initial={false}>
            {steps.map((step) => (
              <motion.li
                key={step.label}
                className={step.done ? 'is-done' : undefined}
                initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: EASE_OUT }}
              >
                <span className="landing-transition-tick" aria-hidden="true">
                  {step.done ? <Check size={10} strokeWidth={3} /> : <span className="landing-transition-dot" />}
                </span>
                {step.label}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </motion.div>
    </motion.div>
  );
}
