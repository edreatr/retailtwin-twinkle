import { Box } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

const ENTER_EVENT = 'retail-twin:enter-workspace';

interface Detail { go: () => void; x: number; y: number }

/**
 * Plays the landing → workspace transition, then calls `go` once the screen is fully covered.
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

export function LandingTransition() {
  const reduceMotion = useReducedMotion();
  const [run, setRun] = useState<Detail | null>(null);
  const [phase, setPhase] = useState<'cover' | 'reveal'>('cover');
  const handedOff = useRef(false);
  const runRef = useRef<Detail | null>(null);
  runRef.current = run;

  useEffect(() => {
    const begin = (event: Event) => {
      if (runRef.current) return; // ignore double clicks while a transition is running
      handedOff.current = false;
      setPhase('cover');
      setRun((event as CustomEvent<Detail>).detail);
      document.documentElement.dataset.leaving = 'true';
    };
    window.addEventListener(ENTER_EVENT, begin);
    return () => window.removeEventListener(ENTER_EVENT, begin);
  }, []);

  const handoff = () => {
    if (handedOff.current || !runRef.current) return;
    handedOff.current = true;
    runRef.current.go();
    delete document.documentElement.dataset.leaving;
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
    const timer = window.setTimeout(() => { handoff(); window.setTimeout(finish, 700); }, 1800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  if (!run) return null;
  const origin = `${run.x}px ${run.y}px`;
  const covering = phase === 'cover';

  return (
    <motion.div
      key={phase}
      className="landing-transition"
      aria-hidden="true"
      initial={covering ? (reduceMotion ? { opacity: 0 } : { clipPath: `circle(0% at ${origin})` }) : { opacity: 1 }}
      animate={covering ? (reduceMotion ? { opacity: 1 } : { clipPath: `circle(150% at ${origin})` }) : { opacity: 0 }}
      transition={reduceMotion ? { duration: 0.12 } : covering ? { duration: 0.62, ease: EASE_IN_OUT } : { duration: 0.55, delay: 0.12, ease: EASE_OUT }}
      onAnimationComplete={covering ? handoff : finish}
    >
      {!reduceMotion && (
        <motion.span
          className="landing-transition-mark"
          initial={covering ? { opacity: 0, scale: 0.7, y: 6 } : { opacity: 1, scale: 1, y: 0 }}
          animate={covering ? { opacity: 1, scale: 1, y: 0 } : { opacity: 0, scale: 1.25, y: -4 }}
          transition={covering ? { duration: 0.34, delay: 0.26, ease: EASE_OUT } : { duration: 0.4, ease: EASE_OUT }}
        >
          <Box size={22} />
        </motion.span>
      )}
    </motion.div>
  );
}
