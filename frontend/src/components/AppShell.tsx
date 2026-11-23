import { Box, Check, Download, FolderOpen, Save, Sparkles } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { stageComplete, STAGES } from '../domain/progress';
import { staleReasons } from '../domain/results';
import type { StageId } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject, isDirty } from '../store/projectStore';
import { Button, cx } from './ui';

const NAV_LABELS: Record<StageId, string> = {
  import: 'Import',
  editor: 'Design',
  context: 'Store Context',
  scenario: 'Scenario',
  simulation: 'Simulation',
  results: 'Analysis',
};

export const goto = (s: StageId) => {
  window.location.hash = `#/${s}`;
};

export function AppShell({ children }: { children: ReactNode }) {
  const project = useProject((s) => s.project);
  const { setName, save, exportJson, importJson } = useProject.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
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
  const done = stageComplete(project, !!latest && staleReasons(latest, project).length === 0);
  const dirty = isDirty(project);

  const flash = (tone: 'ok' | 'bad', text: string) => {
    setMsg({ tone, text });
    setTimeout(() => setMsg(null), 3500);
  };

  const doExport = () => {
    const blob = new Blob([exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${project.name.replace(/[^\w-]+/g, '_') || 'project'}.retailtwin.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const loadSample = () => {
    useProject.getState().loadSample();
    flash('ok', 'Sample layout loaded');
  };

  return (
    <div className="flex h-full min-w-0 flex-col gap-2.5 bg-canvas p-3">
      <motion.header {...enter(0)} className="soft-panel flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[20px] px-3 py-2 sm:px-4">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] bg-accent text-white shadow-panel">
            <Box size={15} />
          </div>
          <span className="shrink-0 text-[13px] font-semibold">Retail Twin</span>
          <span className="hidden text-[11px] text-faint sm:block">/</span>
          <input
            value={project.name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Project title"
            className="soft-control h-8 min-w-[120px] max-w-[300px] flex-1 px-2.5 text-[12px] text-ink-2"
          />
          <div className="ml-auto flex min-w-0 items-center gap-2">
            {msg ? <span className={cx('hidden text-[11px] sm:inline', msg.tone === 'ok' ? 'text-ok' : 'text-bad')}>{msg.text}</span> : <span className={cx('hidden items-center gap-1 text-[11px] sm:flex', dirty ? 'text-warn' : 'text-mute')}><Check size={12} />{dirty ? 'Unsaved changes' : 'No problems'}</span>}
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                const r = importJson(await f.text());
                r.ok ? flash('ok', 'Project loaded') : flash('bad', r.error);
              }}
            />
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <FolderOpen size={13} /> <span className="hidden sm:inline">Open JSON</span>
            </Button>
            <Button size="sm" onClick={doExport}>
              <Download size={13} /> <span className="hidden sm:inline">Save JSON</span>
            </Button>
            <Button
              size="sm"
              onClick={() => {
                save();
                flash('ok', 'Saved to this browser');
              }}
            >
              <Save size={13} /> <span className="hidden sm:inline">Save</span>
            </Button>
            <Button size="sm" variant="primary" onClick={loadSample}>
              <Sparkles size={13} /> <span className="hidden sm:inline">Load sample</span>
            </Button>
          </div>
      </motion.header>
      <motion.nav {...enter(1)} aria-label="Main workflow" className="soft-panel flex shrink-0 items-center overflow-x-auto rounded-[18px] p-1">
        {STAGES.map((s) => {
          const active = stage === s.id;
          return (
            <button
              key={s.id}
              onClick={() => goto(s.id)}
              aria-current={active ? 'page' : undefined}
              title={s.blurb}
              className={cx(
                'relative flex h-8 shrink-0 items-center gap-1.5 rounded-[12px] px-3 text-[12px] font-medium transition-colors sm:px-4',
                active ? 'soft-inset text-accent-ink' : 'text-mute hover:bg-sunken/45 hover:text-ink',
              )}
            >
              {done[s.id] && (
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#2f8f5b] text-white" aria-label="completed" title="Completed">
                  <Check size={10} strokeWidth={3.5} />
                </span>
              )}
              {NAV_LABELS[s.id]}
            </button>
          );
        })}
      </motion.nav>
      {project.isDemo && <div className="sr-only">Seeded demo data. Values are illustrative, not observed.</div>}
      <motion.main {...enter(2)} className="min-h-0 min-w-0 flex-1">{children}</motion.main>
    </div>
  );
}
