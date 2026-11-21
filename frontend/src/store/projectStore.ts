import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { normaliseWeights, suggestedCategories, uid } from '../domain/categories';
import { createScenario, normaliseMix } from '../domain/missions';
import { addResultTo } from '../domain/results';
import { buildBlankProject, buildSampleProject } from '../domain/sample';
import { SCHEMA_VERSION } from '../domain/types';
import { useEditor } from './editorStore';
import type { Category, FloorPlan, Project, RetailType, Scenario, ScenarioPreset, SimulationResult } from '../domain/types';

type Layout = Pick<FloorPlan, 'objects' | 'zones' | 'walkpaths' | 'widthM' | 'depthM'>;
const snap = (fp: FloorPlan): Layout => ({ objects: fp.objects, zones: fp.zones, walkpaths: fp.walkpaths, widthM: fp.widthM, depthM: fp.depthM });
const HISTORY_LIMIT = 100;

// A large reference image can exceed the ~5 MB localStorage quota; then autosave the project without it (audit finding 4).
const jsonStorage = createJSONStorage<{ project: Project }>(() => localStorage)!;
let warnedQuota = false;
const projectStorage: typeof jsonStorage = {
  ...jsonStorage,
  setItem: (name, value) => {
    try {
      return jsonStorage.setItem(name, value);
    } catch (e) {
      const fp = value.state.project.floorPlan;
      if (!/quota/i.test((e as Error).name) || !fp.underlay) throw e; // QuotaExceededError, or NS_ERROR_DOM_QUOTA_REACHED in Firefox
      if (!warnedQuota) window.alert('The reference image is too large to autosave. It stays until you reload and is included in Export.');
      warnedQuota = true;
      return jsonStorage.setItem(name, { ...value, state: { project: { ...value.state.project, floorPlan: { ...fp, underlay: null } } } });
    }
  },
};

interface ProjectState {
  project: Project;
  past: Layout[];
  future: Layout[];

  // project-level
  setName: (name: string) => void;
  save: () => void;
  loadSample: () => void;
  newBlank: () => void;
  exportJson: () => string;
  importJson: (text: string) => { ok: true } | { ok: false; error: string };

  // layout (undoable)
  /** Apply a layout mutation. Pushes undo history unless `history` is false (e.g. live drags). */
  editLayout: (fn: (l: Layout) => Layout, opts?: { history?: boolean }) => void;
  undo: () => void;
  redo: () => void;
  /** Resize the plan outline only (walls stay put). Undoable. */
  resizePlan: (widthM: number, depthM: number) => void;
  /** Non-layout floor-plan metadata ( wall height, source, underlay …). Not undoable. */
  patchFloorPlan: (patch: Partial<FloorPlan>) => void;
  replaceFloorPlan: (fp: FloorPlan) => void;

  // context
  setRetailType: (t: RetailType) => void;
  patchContext: (patch: Partial<Project['context']>) => void;
  setCategories: (cats: Category[], source?: Project['context']['weightSource']) => void;
  removeCategory: (id: string) => void;
  normaliseCategoryWeights: () => void;

  // scenarios
  addScenario: (preset: ScenarioPreset) => void;
  duplicateScenario: (id: string) => void;
  removeScenario: (id: string) => void;
  patchScenario: (id: string, patch: Partial<Scenario>) => void;
  setActiveScenario: (id: string) => void;
  normaliseScenarioMix: (id: string) => void;

  // results
  /** Save a finished simulation. Replaces an earlier result of the same run; keeps the latest MAX_SAVED_RESULTS. */
  addResult: (r: SimulationResult) => void;
}

const touch = (p: Project): Project => ({ ...p, updatedAt: new Date().toISOString(), isDemo: p.isDemo });

export const useProject = create<ProjectState>()(
  persist(
    (set, get) => ({
      project: buildSampleProject(),
      past: [],
      future: [],

      setName: (name) => set((s) => ({ project: touch({ ...s.project, name }) })),
      save: () => set((s) => ({ project: { ...s.project, savedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } })),
      loadSample: () => set({ project: buildSampleProject(), past: [], future: [] }),
      newBlank: () => set({ project: buildBlankProject(), past: [], future: [] }),
      exportJson: () => JSON.stringify({ format: 'retail-twin-project', schemaVersion: SCHEMA_VERSION, project: get().project }, null, 2),
      importJson: (text) => {
        try {
          const data = JSON.parse(text);
          if (data?.format !== 'retail-twin-project' || !data.project) return { ok: false, error: 'Not a Retail Twin project file.' };
          if (typeof data.schemaVersion !== 'number' || data.schemaVersion > SCHEMA_VERSION)
            return { ok: false, error: `Unsupported schema version ${data.schemaVersion} (this build supports ≤ ${SCHEMA_VERSION}).` };
          const p = data.project as Project;
          if (!p.floorPlan?.objects || !p.context?.categories || !p.scenarios?.length) return { ok: false, error: 'Project file is missing required sections.' };
          set({ project: { ...p, schemaVersion: SCHEMA_VERSION }, past: [], future: [] });
          return { ok: true };
        } catch (e) {
          return { ok: false, error: `Could not parse JSON: ${(e as Error).message}` };
        }
      },

      editLayout: (fn, opts) =>
        set((s) => {
          const before = snap(s.project.floorPlan);
          const after = fn(before);
          if (after === before) return s;
          const fp = { ...s.project.floorPlan, ...after, layoutVersion: s.project.floorPlan.layoutVersion + (opts?.history === false ? 0 : 1) };
          const project = touch({ ...s.project, floorPlan: fp });
          if (opts?.history === false) return { project };
          return { project, past: [...s.past, before].slice(-HISTORY_LIMIT), future: [] };
        }),
      undo: () =>
        set((s) => {
          const prev = s.past[s.past.length - 1];
          if (!prev) return s;
          const fp = { ...s.project.floorPlan, ...prev, layoutVersion: s.project.floorPlan.layoutVersion + 1 };
          return { project: touch({ ...s.project, floorPlan: fp }), past: s.past.slice(0, -1), future: [snap(s.project.floorPlan), ...s.future] };
        }),
      redo: () =>
        set((s) => {
          const next = s.future[0];
          if (!next) return s;
          const fp = { ...s.project.floorPlan, ...next, layoutVersion: s.project.floorPlan.layoutVersion + 1 };
          return { project: touch({ ...s.project, floorPlan: fp }), past: [...s.past, snap(s.project.floorPlan)], future: s.future.slice(1) };
        }),
      resizePlan: (widthM, depthM) => get().editLayout((l) => (l.widthM === widthM && l.depthM === depthM ? l : { ...l, widthM, depthM })),
      patchFloorPlan: (patch) => set((s) => ({ project: touch({ ...s.project, floorPlan: { ...s.project.floorPlan, ...patch } }) })),
      replaceFloorPlan: (fp) => set((s) => ({ project: touch({ ...s.project, floorPlan: fp, isDemo: false }), past: [], future: [] })),

      setRetailType: (t) =>
        set((s) => {
          const cats = suggestedCategories(t);
          // Categories are replaced, so assignments to removed categories are cleared.
          const fp = clearCategoryRefs(s.project.floorPlan, new Set(s.project.context.categories.map((c) => c.id)));
          return {
            project: touch({
              ...s.project,
              floorPlan: fp,
              context: { ...s.project.context, retailType: t, categories: cats, weightSource: 'illustrative-default', weightNote: 'Suggested defaults for this retail type. Illustrative, not verified market data.' },
            }),
          };
        }),
      patchContext: (patch) => set((s) => ({ project: touch({ ...s.project, context: { ...s.project.context, ...patch } }) })),
      setCategories: (cats, source) =>
        set((s) => ({
          project: touch({
            ...s.project,
            context: { ...s.project.context, categories: cats, weightSource: source ?? (s.project.context.weightSource === 'illustrative-default' ? 'manual' : s.project.context.weightSource) },
          }),
        })),
      removeCategory: (id) =>
        set((s) => ({
          project: touch({
            ...s.project,
            floorPlan: clearCategoryRefs(s.project.floorPlan, new Set([id])),
            context: { ...s.project.context, categories: s.project.context.categories.filter((c) => c.id !== id), weightSource: 'manual' },
          }),
        })),
      normaliseCategoryWeights: () =>
        set((s) => ({ project: touch({ ...s.project, context: { ...s.project.context, categories: normaliseWeights(s.project.context.categories) } }) })),

      addScenario: (preset) =>
        set((s) => {
          const sc = createScenario(preset, s.project.floorPlan.layoutVersion);
          return { project: touch({ ...s.project, scenarios: [...s.project.scenarios, sc], activeScenarioId: sc.id }) };
        }),
      duplicateScenario: (id) =>
        set((s) => {
          const src = s.project.scenarios.find((x) => x.id === id);
          if (!src) return s;
          const copy: Scenario = { ...JSON.parse(JSON.stringify(src)), id: uid('scn'), name: `${src.name} (copy)` };
          return { project: touch({ ...s.project, scenarios: [...s.project.scenarios, copy], activeScenarioId: copy.id }) };
        }),
      removeScenario: (id) =>
        set((s) => {
          if (s.project.scenarios.length <= 1) return s;
          const scenarios = s.project.scenarios.filter((x) => x.id !== id);
          return { project: touch({ ...s.project, scenarios, activeScenarioId: s.project.activeScenarioId === id ? scenarios[0].id : s.project.activeScenarioId }) };
        }),
      patchScenario: (id, patch) =>
        set((s) => ({ project: touch({ ...s.project, scenarios: s.project.scenarios.map((x) => (x.id === id ? { ...x, ...patch } : x)) }) })),
      setActiveScenario: (id) => set((s) => ({ project: { ...s.project, activeScenarioId: id } })),
      normaliseScenarioMix: (id) =>
        set((s) => ({
          project: touch({ ...s.project, scenarios: s.project.scenarios.map((x) => (x.id === id ? { ...x, missionMix: normaliseMix(x.missionMix) } : x)) }),
        })),

      addResult: (r) => set((s) => ({ project: touch({ ...s.project, results: addResultTo(s.project.results, r) }) })),
    }),
    {
      name: 'retail-twin-project-v1',
      version: 1,
      storage: projectStorage,
      partialize: (s) => ({ project: s.project }),
    },
  ),
);

function clearCategoryRefs(fp: FloorPlan, ids: Set<string>): FloorPlan {
  return {
    ...fp,
    zones: fp.zones.map((z) => (z.categoryId && ids.has(z.categoryId) ? { ...z, categoryId: null } : z)),
  };
}

export const selectActiveScenario = (p: Project): Scenario => p.scenarios.find((s) => s.id === p.activeScenarioId) ?? p.scenarios[0];
export const isDirty = (p: Project) => !p.savedAt || p.updatedAt > p.savedAt;

// Undo, redo or delete can remove a selected item; keep the selection pointing at things that exist (PLAN-7 G10).
useProject.subscribe((s, prev) => {
  if (s.project.floorPlan !== prev.project.floorPlan) useEditor.getState().pruneSelection(s.project.floorPlan);
});
