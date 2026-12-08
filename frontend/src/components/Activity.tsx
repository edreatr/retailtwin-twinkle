import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check } from 'lucide-react';
import { create } from 'zustand';

/* ------------------------------------------------------------------ */
/* Pixel loader                                                        */
/* ------------------------------------------------------------------ */

/** Order the 3×3 cells light up in: a small snake that sweeps the grid. */
const SNAKE = [0, 1, 2, 5, 4, 3, 6, 7, 8];

/**
 * The loading mark used everywhere something is in progress: a 3×3 pixel grid whose squares light up in turn with a
 * warm glow. `tone="dark"` for dark grounds (the activity island), `"light"` for panels and buttons.
 */
export function PixelLoader({ size = 'sm', tone = 'light', className }: { size?: 'xs' | 'sm' | 'md'; tone?: 'light' | 'dark'; className?: string }) {
  return (
    <span className={['pixel-loader', `pixel-loader-${size}`, `pixel-loader-${tone}`, className].filter(Boolean).join(' ')} role="presentation" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => <i key={i} style={{ animationDelay: `${SNAKE.indexOf(i) * 110}ms` }} />)}
    </span>
  );
}

/** A determinate progress bar in the same style: a warm, glowing fill on a quiet track. */
export function ProgressTrack({ fraction, done = false, className, label }: { fraction: number; done?: boolean; className?: string; label?: string }) {
  const pct = Math.max(0, Math.min(100, fraction * 100));
  return (
    <div className={['progress-track', done && 'is-done', className].filter(Boolean).join(' ')} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Activity tracking                                                   */
/* ------------------------------------------------------------------ */

interface Act { id: number; label: string; progress: number | null; started: number; /** The step before this one within the same task. */ prev?: string }
interface ActivityState {
  acts: Act[];
  /** The step that finished most recently, shown dimmed above the current one. */
  last: { label: string; secs: number; at: number } | null;
}
const useActivityStore = create<ActivityState>(() => ({ acts: [], last: null }));
let seq = 0;

/**
 * Show a task in the activity island while `active` is true. `progress` (0-1) adds a bar and a percentage; leave it
 * null for tasks whose length isn't known. When the task ends it moves to the island's "previous step" line.
 */
export function useActivity(active: boolean, label: string, progress: number | null = null, prev?: string) {
  const id = useRef<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const me = ++seq;
    id.current = me;
    useActivityStore.setState((s) => ({ acts: [...s.acts, { id: me, label, progress, prev, started: Date.now() }] }));
    return () => {
      id.current = null;
      useActivityStore.setState((s) => {
        const act = s.acts.find((a) => a.id === me);
        return {
          acts: s.acts.filter((a) => a.id !== me),
          last: act ? { label: act.label, secs: (Date.now() - act.started) / 1000, at: Date.now() } : s.last,
        };
      });
    };
    // label and progress are kept current by the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => {
    const me = id.current;
    if (!active || me == null) return;
    useActivityStore.setState((s) => ({ acts: s.acts.map((a) => (a.id === me ? { ...a, label, progress, prev } : a)) }));
  }, [active, label, progress, prev]);
}

const secsText = (s: number) => (s < 10 ? `${s.toFixed(1)} s` : s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);
/** How long the island stays down after the last task ends, showing that it finished. */
const LINGER_MS = 1600;

/**
 * The activity island: a black notch that drops from the top of the screen while anything is loading. The current
 * task is bright with the pixel loader (and its percentage and bar when known); the step before it sits dimmed above.
 */
export function ActivityIsland() {
  const acts = useActivityStore((s) => s.acts);
  const last = useActivityStore((s) => s.last);
  const reduce = useReducedMotion();
  const [, tick] = useState(0);
  const now = Date.now();
  const lingering = !acts.length && !!last && now - last.at < LINGER_MS;
  useEffect(() => {
    if (!lingering || !last) return;
    const t = window.setTimeout(() => tick((n) => n + 1), LINGER_MS - (Date.now() - last.at) + 20);
    return () => window.clearTimeout(t);
  }, [lingering, last]);

  const current = acts[acts.length - 1];
  const open = !!current || lingering;
  // Above the current task: another task still running, else the step that just finished.
  const other = acts.length > 1 ? acts[acts.length - 2] : null;
  const prev = current?.prev ?? (other ? other.label : last && (current || lingering) ? `${last.label}  ·  ${secsText(last.secs)}` : null);
  const pct = current?.progress != null ? Math.round(current.progress * 100) : null;

  return (
    <div className="activity-island-anchor" aria-live="polite">
      <AnimatePresence>
        {open && (
          <motion.div
            key="island"
            className="activity-island"
            role="status"
            initial={reduce ? { opacity: 0 } : { y: '-110%' }}
            animate={reduce ? { opacity: 1 } : { y: 0 }}
            exit={reduce ? { opacity: 0 } : { y: '-110%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.8 }}
            layout
          >
            {prev && <div className="activity-island-prev">{current ? prev : `${last!.label}`}</div>}
            <div className="activity-island-now">
              {current ? <PixelLoader size="md" tone="dark" /> : <Check size={15} strokeWidth={3} className="activity-island-done" />}
              <span>{current ? current.label : `Done  ·  ${secsText(last!.secs)}`}</span>
              {pct != null && <b className="tnum">{pct}%</b>}
            </div>
            {current?.progress != null && <div className="activity-island-bar"><i style={{ width: `${pct}%` }} /></div>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
