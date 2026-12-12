import { useEffect } from 'react';
import { AppShell } from './components/AppShell';
import { LandingTransition } from './components/LandingTransition';
import { StageIntro } from './components/StageIntro';
import { EditorPage } from './pages/EditorPage';
import { ImportPage } from './pages/ImportPage';
import { ResultsPage } from './pages/ResultsPage';
import { ScenarioPage } from './pages/ScenarioPage';
import { SimulationPage } from './pages/SimulationPage';
import { STAGES, stagesOpen } from './domain/progress';
import { staleReasons } from './domain/results';
import { useProject } from './store/projectStore';
import { GeneratePage } from './pages/GeneratePage';
import { PageErrorBoundary } from './components/PageErrorBoundary';
import { goto } from './components/AppShell';
import type { StageId } from './domain/types';
import { useEditor } from './store/editorStore';
import { ActivityIsland, useActivity } from './components/Activity';
import { stepText, useEstimateSteps, useEstimating } from './editor/useCategoryEstimate';

/** Background work that outlives any one page, shown in the activity island wherever you are. */
function GlobalActivities() {
  // The zone estimate shows its real steps: each web search the AI sends and each page it finds, as they happen.
  const steps = useEstimateSteps();
  const now = steps[steps.length - 1];
  const before = steps[steps.length - 2];
  useActivity(useEstimating(), now ? stepText(now) : 'Starting the zone-demand estimate', null, before ? stepText(before) : undefined);
  return null;
}

const PAGES: Record<StageId, () => JSX.Element> = {
  import: ImportPage,
  editor: EditorPage,
  context: ScenarioPage, // Store Context is part of the Scenario page now
  scenario: ScenarioPage,
  simulation: SimulationPage,
  results: ResultsPage,
  generate: GeneratePage,
};

const fromHash = (): StageId => {
  const h = window.location.hash.replace('#/', '') as StageId;
  return STAGES.some((s) => s.id === h) ? h : 'import';
};

export default function App() {
  const stage = useEditor((s) => s.stage);
  const setStage = useEditor((s) => s.setStage);

  useEffect(() => {
    setStage(fromHash());
    const on = () => setStage(fromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, [setStage]);

  // Steps go in order: a link or typed address to a step that is not open yet lands on the furthest open one.
  const project = useProject((s) => s.project);
  const latest = project.results[project.results.length - 1];
  const open = stagesOpen(project, !!latest && staleReasons(latest, project).length === 0);
  useEffect(() => {
    if (open[stage]) return;
    const furthest = [...STAGES].reverse().find((s) => open[s.id]);
    if (furthest) goto(furthest.id);
  }, [stage, open[stage]]); // eslint-disable-line react-hooks/exhaustive-deps

  const Page = PAGES[stage];
  return (
    <>
      <LandingTransition />
      <ActivityIsland />
      <GlobalActivities />
      <StageIntro />
      {stage === 'import' ? (
        <PageErrorBoundary resetKey={stage}><Page /></PageErrorBoundary>
      ) : (
        <AppShell><PageErrorBoundary resetKey={stage}><Page /></PageErrorBoundary></AppShell>
      )}
    </>
  );
}
