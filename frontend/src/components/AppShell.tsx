import { AutoCategoryEstimate } from '../editor/useCategoryEstimate';
import { Box, Check, Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { blockingStage, stageComplete, stagesOpen, STAGES } from '../domain/progress';
import { staleReasons } from '../domain/results';
import type { StageId } from '../domain/types';
import { setSetupReturn, useSetupReturn } from '../editor/flowState';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { cx } from './ui';

const NAV_LABELS: Record<StageId, string> = {
  import: 'Set-up',
  editor: 'Design',
  context: 'Store Context',
  scenario: 'Persona',
  simulation: 'Simulation',
  results: 'Analysis',
  generate: 'New layout',
};

export const goto = (s: StageId) => {
  // Setting the hash it already has fires no hashchange: set the stage as well, so a click is never lost.
  if (window.location.hash === `#/${s}`) useEditor.getState().setStage(s);
  else window.location.hash = `#/${s}`;
};

export function AppShell({ children }: { children: ReactNode }) {
  const project = useProject((s) => s.project);
  const reduceMotion = useReducedMotion();
  // Staggered rise-in on first mount (i.e. arriving from the landing page); AppShell stays mounted between workspace stages.
  const enter = (index: number) => reduceMotion ? {} : {
    initial: { opacity: 0, y: 16, scale: 0.985 },
    animate: { opacity: 1, y: 0, scale: 1 },
    transition: { duration: 0.5, delay: 0.12 + index * 0.08, ease: [0.23, 1, 0.32, 1] as const },
  };
  return (
    <div className="app-ombre flex h-full min-w-0 flex-col gap-2.5 p-3">
      <AutoCategoryEstimate />
      {/* The same bar as on the set-up steps: the logo, then the workflow tabs. */}
      <motion.header {...enter(0)} className="arch-bar arch-shell-bar shrink-0">
        <a className="arch-brand" href="#/import" aria-label="Retail Twin home">
          <span className="arch-brand-mark"><Box size={15} /></span>
          <span>Retail Twin</span>
          <span className="arch-brand-tag">Studio</span>
        </a>
        <WorkflowNav />
      </motion.header>
      {project.isDemo && <div className="sr-only">Seeded demo data. Values are illustrative, not observed.</div>}
      <motion.main {...enter(2)} className="min-h-0 min-w-0 flex-1">{children}</motion.main>
    </div>
  );
}

/** The set-up's steps, each its own tab in the bar. */
export const SETUP_LABELS = ['Upload files', 'Overview', 'Store details'] as const;

/** Where the set-up page is: its current step and the way back to an earlier one. */
export interface SetupSteps {
  labels: string[];
  /** 1-based. */
  current: number;
  /** Go to another step; undefined for a step that cannot be opened from here. */
  goTo?: (n: number) => (() => void) | undefined;
}

/**
 * The workflow tabs in their recessed track, the same on every page. On the set-up pages the Set-up tab opens to show
 * its own steps (Upload files, Overview, …); everywhere else it is one tab like the others.
 */
export function WorkflowNav({ setup }: { setup?: SetupSteps }) {
  const project = useProject((s) => s.project);
  const stage = useEditor((s) => s.stage);
  // Simulation / Results are done only with a result that is still up to date (domain/results.ts).
  const latest = project.results[project.results.length - 1];
  const fresh = !!latest && staleReasons(latest, project).length === 0;
  const done = stageComplete(project, fresh);
  const open = stagesOpen(project, fresh);
  const editing = useSetupReturn();
  const hasPlan = project.floorPlan.objects.length > 0;
  return (
    <nav aria-label="Main workflow" className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-[14px] bg-sunken/70 p-[3px] shadow-[inset_0_1px_2px_rgb(30_40_60/0.1)]">
      {/* No Design tab: the plan is checked on the set-up's Overview, and its Edit floor plan / Edit zones open the editor.
          While the editor is open, the set-up step it was opened from shows as current. */}
      {STAGES.filter((s) => s.id !== 'editor').map((s) => {
        const active = stage === s.id;
        if (s.id === 'import') {
          // The set-up's own steps, each its own tab. On the set-up page they follow its step; elsewhere a saved plan
          // means Upload files and Overview are done, and Overview / Store details open that step again.
          return SETUP_LABELS.map((label, i) => {
            const n = i + 1;
            const here = setup ? setup.current === n : stage === 'editor' && editing.active && editing.page === n;
            const isDone = setup ? n < setup.current || (n === 3 && hasPlan && done.editor) : n < 3 ? hasPlan : done.import && done.editor;
            const go = setup
              ? (n !== setup.current ? setup.goTo?.(n) : undefined)
              : n > 1 && hasPlan && !here ? () => { setSetupReturn(true, n); goto('import'); } : undefined;
            return (
              <button
                key={label}
                type="button"
                onClick={go}
                disabled={!go}
                aria-current={here ? 'step' : undefined}
                className={cx(
                  'relative flex h-7 shrink-0 items-center gap-1.5 rounded-[11px] px-3 text-[12px] font-medium transition-colors sm:px-4',
                  here ? 'bg-white text-accent-ink shadow-[0_1px_3px_rgb(30_40_60/0.14)]' : go ? 'text-mute hover:bg-white/55 hover:text-ink' : isDone ? 'cursor-default text-mute' : 'cursor-default text-faint/70',
                )}
              >
                {isDone && !here && <Check size={12} className="text-ok" strokeWidth={3} />}
                {label}
              </button>
            );
          });
        }
        const locked = !open[s.id] && !active;
        const need = locked ? blockingStage(project, s.id, fresh) : null;
        return (
          <button
            key={s.id}
            onClick={() => !locked && goto(s.id)}
            disabled={locked}
            aria-current={active ? 'page' : undefined}
            title={locked ? `Finish ${need === 'editor' || !need ? 'Store details' : NAV_LABELS[need]} first` : s.blurb}
            className={cx(
              'relative flex h-7 shrink-0 items-center gap-1.5 rounded-[11px] px-3 text-[12px] font-medium transition-colors sm:px-4',
              active ? 'bg-white text-accent-ink shadow-[0_1px_3px_rgb(30_40_60/0.14)]' : locked ? 'cursor-not-allowed text-faint/70' : 'text-mute hover:bg-white/55 hover:text-ink',
            )}
          >
            {locked && <Lock size={11} />}
            {done[s.id] && !active && <Check size={12} className="text-ok" strokeWidth={3} />}
            {NAV_LABELS[s.id]}
          </button>
        );
      })}
    </nav>
  );
}
