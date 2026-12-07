import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadLatestStationVolume } from './api/ltaApi';
import App from './App';
import './index.css';
import { useEditor } from './store/editorStore';
import { useProject } from './store/projectStore';

// Dev-only handle for debugging / automated checks.
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__retail = { project: useProject, editor: useEditor };

// Newer LTA station data from the backend, if it has any, before the first render (at most 2 s; else the snapshot).
loadLatestStationVolume().finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
