import { AutoCategoryEstimate } from '../editor/useCategoryEstimate';
import { SourceChip } from './SourceChip';
import { Box, Check, Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { blockingStage, stageComplete, stagesOpen, STAGES } from '../domain/progress';
import { staleReasons } from '../domain/results';
import type { StageId } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { cx } from './ui';

const NAV_LABELS: Record<StageId, string> = {
  import: 'Import',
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
  const { setName } = useProject.getState();
  const stage = useEditor((s) => s.stage);
  const reduceMotion = useReducedMotion();
  // Staggered rise-in on first mount (i.e. arriving from the landing page); AppShell stays mounted between workspace stages.
  const enter = (index: number) => reduceMotion ? {} : {
    initial: { opacity: 0, y: 16, scale: 0.985 },
    animate: { opacity: 1, y: 0, scale: 1 },
    transition: { duration: 0.5, delay: 0.12 + index * 0.08, ease: [0.23, 1, 0.32, 1] as const },
  };
  // Simulation / Results are done only with a result that is still up to date (domain/results.ts).
  const latest = project.results[project.results.length - 1];
  const fresh = !!latest && staleReasons(latest, project).length === 0;
  const done = stageComplete(project, fresh);
  const open = stagesOpen(project, fresh);

  return (
    <div className="app-ombre flex h-full min-w-0 flex-col gap-2.5 p-3">
      <AutoCategoryEstimate />
      {/* One bar: the app and project on the left, the workflow tabs beside them (they wrap below on narrow screens). */}
      <motion.header {...enter(0)} className="soft-panel glass glass-edge flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[18px] py-1 pl-2.5 pr-1">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] bg-accent text-white shadow-panel">
            <Box size={15} />
          </div>
          <span className="shrink-0 text-[13px] font-semibold">Retail Twin</span>
          <span className="text-[12px] text-faint" aria-hidden>/</span>
          <input
            value={project.name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Project title"
            title="Rename the project"
            className="topbar-name h-8 w-[clamp(120px,16vw,240px)] min-w-0 truncate px-2 text-[12.5px] text-ink-2"
          />
          {project.nameFrom && <SourceChip from={project.nameFrom} />}
          {/* Every change autosaves to this browser, so there is nothing to save or open here. */}
        </div>
        <span className="hidden h-6 w-px shrink-0 bg-ink/20 lg:block" aria-hidden />
        {/* The workflow steps sit in their own recessed track, so they read as a separate group from the app and project. */}
        <nav aria-label="Main workflow" className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-[14px] bg-sunken/70 p-[3px] shadow-[inset_0_1px_2px_rgb(30_40_60/0.1)]">
          {STAGES.map((s) => {
            const active = stage === s.id;
            const locked = !open[s.id] && !active;
            const need = locked ? blockingStage(project, s.id, fresh) : null;
            return (
              <button
                key={s.id}
                onClick={() => !locked && goto(s.id)}
                disabled={locked}
                aria-current={active ? 'page' : undefined}
                title={locked ? `Finish ${NAV_LABELS[need ?? 'editor']} first` : s.blurb}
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
      </motion.header>
      {project.isDemo && <div className="sr-only">Seeded demo data. Values are illustrative, not observed.</div>}
      <motion.main {...enter(2)} className="min-h-0 min-w-0 flex-1">{children}</motion.main>
    </div>
  );
}
