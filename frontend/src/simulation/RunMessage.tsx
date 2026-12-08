import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { JobProgress } from '../sim/ensemble';

/** What a full run is doing, in turn, so the wait reads as progress rather than a frozen line. */
const MESSAGES = [
  'Opening the doors…',
  'Letting shoppers in…',
  'Shoppers are browsing the shelves…',
  'Someone stopped for a closer look…',
  'Walking the aisles, day after day…',
  'Queuing at the checkout…',
  'Counting who stopped where…',
];
/** Each message stays this long. */
const MESSAGE_MS = 3500;
/** After this long the run is clearly a slow one: suggest a break instead. */
const SLOW_MS = 45_000;
const COFFEE = 'Seems like this is taking some time. Get a coffee and come back to see the result.';

/** The changing message under a running full simulation, with the replication count and percentage below it. */
export function RunMessage({ progress }: { progress: JobProgress | null }) {
  const reduce = useReducedMotion();
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  const elapsed = now - started;
  const fraction = progress?.fraction ?? 0;
  const text = fraction >= 0.97 ? 'Averaging the days together…' : elapsed >= SLOW_MS ? COFFEE : MESSAGES[Math.floor(elapsed / MESSAGE_MS) % MESSAGES.length];
  return (
    <span className="block">
      <span className="relative block min-h-[1.6em] font-medium text-ink-2" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={text}
            className="block"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.25 }}
          >
            {text}
          </motion.span>
        </AnimatePresence>
      </span>
      <span className="tnum block">{progress?.label ?? 'Starting'} · {Math.round(fraction * 100)}%. Computed in the background, not animated.</span>
    </span>
  );
}
