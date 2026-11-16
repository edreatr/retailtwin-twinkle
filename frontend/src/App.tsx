import { useEffect } from 'react';
import { AppShell } from './components/AppShell';
import { LandingTransition } from './components/LandingTransition';
import { ContextPage } from './pages/ContextPage';
import { EditorPage } from './pages/EditorPage';
import { ImportPage } from './pages/ImportPage';
import { ResultsPage } from './pages/ResultsPage';
import { ScenarioPage } from './pages/ScenarioPage';
import { SimulationPage } from './pages/SimulationPage';
import { STAGES } from './domain/progress';
import type { StageId } from './domain/types';
import { useEditor } from './store/editorStore';

const PAGES: Record<StageId, () => JSX.Element> = {
  import: ImportPage,
  editor: EditorPage,
  context: ContextPage,
  scenario: ScenarioPage,
  simulation: SimulationPage,
  results: ResultsPage,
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

  const Page = PAGES[stage];
  return (
    <>
      <LandingTransition />
      {stage === 'import' ? <Page /> : <AppShell><Page /></AppShell>}
    </>
  );
}
