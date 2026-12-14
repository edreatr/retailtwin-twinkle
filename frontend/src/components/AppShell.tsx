import { AutoCategoryEstimate } from '../editor/useCategoryEstimate';
import { BarChart3, Check, CirclePlay, Columns2, LayoutGrid, Store, Users } from 'lucide-react';
import logoUrl from '../assets/twinkle-logo.png';
import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { blockingStage, stageComplete, stagesOpen, STAGES } from '../domain/progress';
import { staleReasons } from '../domain/results';
import type { StageId } from '../domain/types';
import { setSetupReturn } from '../editor/flowState';
import { useEditor } from '../store/editorStore';
import { setGenerateView, useGenerateView } from '../store/generateView';
import { useProject } from '../store/projectStore';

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
        <WorkflowNav />
      </motion.header>
      {project.isDemo && <div className="sr-only">Seeded demo data. Values are illustrative, not observed.</div>}
      <motion.main {...enter(2)} className="min-h-0 min-w-0 flex-1">{children}</motion.main>
    </div>
  );
}

/** Each step as an action and what it gets you, building to the two goals: simulate the store, then design a better one. */
const STEP_INFO: Record<string, { label: string; sub: string; icon: ReactNode }> = {
  import: { label: 'Set Up Store', sub: 'Import and verify your layout', icon: <Store size={13} /> },
  scenario: { label: 'Set Up Simulation', sub: 'Store, zone demand and shopper mix', icon: <Users size={13} /> },
  simulation: { label: 'Run Simulation', sub: 'Observe shopper behaviour', icon: <CirclePlay size={14} /> },
  results: { label: 'Review Results', sub: 'Discover what could be improved', icon: <BarChart3 size={13} /> },
  generate: { label: 'Generate Layout', sub: 'Refine or redesign your store', icon: <LayoutGrid size={13} /> },
};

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
/** The logo: back to the start page. */
const goHome = () => {
  try { sessionStorage.removeItem('retail-twin-setup-page'); } catch { /* fine */ }
  setSetupReturn(false);
  window.dispatchEvent(new Event('rt:home'));
  goto('import');
};

export function WorkflowNav({ setup }: { setup?: SetupSteps }) {
  const project = useProject((s) => s.project);
  const stage = useEditor((s) => s.stage);
  // Simulation / Results are done only with a result that is still up to date (domain/results.ts).
  const latest = project.results[project.results.length - 1];
  const fresh = !!latest && staleReasons(latest, project).length === 0;
  const done = stageComplete(project, fresh);
  const open = stagesOpen(project, fresh);
  const hasPlan = project.floorPlan.objects.length > 0;
  const genView = useGenerateView((s) => s.view);
  const canCompare = useGenerateView((s) => s.canCompare);
  const decided = useGenerateView((s) => s.decided);
  type Item = { key: string; label: string; sub: string; icon: ReactNode; state: 'here' | 'done' | 'open' | 'locked'; go?: () => void; title?: string };
  const items: Item[] = [];
  // No Design tab: the plan is checked on the set-up's Overview, and its Edit floor plan / Edit zones open the editor.
  // While the editor is open, the set-up step it was opened from shows as current.
  for (const s of STAGES.filter((x) => x.id !== 'editor' && STEP_INFO[x.id])) {
    const info = STEP_INFO[s.id];
    if (s.id === 'import') {
      // Set-up is one step: its pages (Upload files, Overview, Store details) and the editor opened from them.
      const here = !!setup || stage === 'import' || stage === 'editor';
      const isDone = hasPlan && done.import && done.editor;
      const go = !here && hasPlan ? () => { setSetupReturn(true, 2); goto('import'); } : undefined;
      items.push({ key: s.id, label: info.label, sub: info.sub, icon: info.icon, state: here ? 'here' : isDone ? 'done' : go ? 'open' : 'locked', go });
      continue;
    }
    // Generate Layout and Compare Layouts are the two halves of the generate stage.
    const active = stage === s.id && !(s.id === 'generate' && genView === 'compare');
    const locked = !open[s.id] && !active;
    const need = locked ? blockingStage(project, s.id, fresh) : null;
    items.push({
      key: s.id, label: info.label, sub: info.sub, icon: info.icon,
      state: active ? 'here' : locked ? 'locked' : done[s.id] || (s.id === 'generate' && canCompare) ? 'done' : 'open',
      go: locked ? undefined
        // Set Up Simulation again from inside it: back to its first page (Tell us about the store).
        : active ? (s.id === 'scenario' ? () => window.dispatchEvent(new Event('rt:scenario-start')) : undefined)
        : () => { if (s.id === 'generate') setGenerateView('make'); goto(s.id); },
      title: locked ? `Finish ${need === 'editor' || need === 'import' || !need ? STEP_INFO.import.label : STEP_INFO[need]?.label ?? NAV_LABELS[need]} first` : info.sub,
    });
  }
  {
    const here = stage === 'generate' && genView === 'compare';
    const can = canCompare && open.generate;
    items.push({
      key: 'compare', label: 'Compare Layouts', sub: 'See the new layout against your current one', icon: <Columns2 size={14} />,
      state: here ? 'here' : !can ? 'locked' : decided ? 'done' : 'open',
      go: here || !can ? undefined : () => { setGenerateView('compare'); goto('generate'); },
      title: can ? 'See the new layout against your current one' : 'Generate a layout first',
    });
  }
  // The steps fall into the app's two goals: simulate the store as it is, then design a better one. Each goal is a pill
  // holding its steps.
  const split = Math.max(1, items.findIndex((x) => x.key === 'generate'));
  const groups = [
    { title: 'Simulate your current store', steps: items.slice(0, split) },
    { title: 'Design a better store', steps: items.slice(split) },
  ];
  return (
    <nav aria-label="Main workflow" className="wf">
      <button type="button" className="wf-home" title="Twinkle home" aria-label="Twinkle home" onClick={goHome}>
        <img className="wf-home-mark" src={logoUrl} alt="" />
      </button>
      {groups.map((g) => (
        <div key={g.title} className="wf-group" data-goal={g.title.startsWith('Design') ? 'design' : 'simulate'} data-on={g.steps.some((x) => x.state === 'here') || undefined}>
          <span className="wf-title">{g.title}</span>
          <ol>
            {g.steps.map((it, i) => (
              <li key={it.key} data-state={it.state}>
                {i > 0 && <span className="wf-dash" aria-hidden />}
                <button type="button" onClick={it.go} disabled={!it.go} aria-current={it.state === 'here' ? 'step' : undefined} title={it.title ?? it.sub}>
                  <span className="wf-dot">{it.state === 'done' ? <Check size={13} strokeWidth={3} /> : it.icon}</span>
                  <span className="wf-label">{it.label}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </nav>
  );
}
