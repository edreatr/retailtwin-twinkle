import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { CATEGORY_COLORS, leftoverDefaults, ownCategories, categoriesFromNames, normaliseWeights, uid, zoneNameSuggestions } from '../domain/categories';
import { createScenario, MISSION_ORDER, normaliseMix, withBuiltInMix, withSiteCrowd } from '../domain/missions';
import { keepOnPlan } from '../domain/bounds';
import { withZoneCategories } from '../domain/zoneCategories';
import { applyEstimate, categoriesRequest, estimateSignature } from '../domain/categoryEstimate';
import { applyClientForm, EDIT_KEYS, matchFormZone, withEdits, type ApplyFormResult, type ClientFormRead } from '../domain/clientForm';
import { migrateProject, migrateV13, migrateV14, withCheckouts } from '../domain/migrate';
import { newCheckoutZones, withDetectedCheckouts } from '../domain/checkoutArea';
import { withoutExitOnly } from '../domain/doorTypes';
import { addResultTo } from '../domain/results';
import { buildBlankProject, buildSampleProject } from '../domain/sample';
import { SCHEMA_VERSION } from '../domain/types';
import { useEditor } from './editorStore';
import { saveWithin } from './storageFit';
import type { Category, FloorPlan, MissionType, Project, RetailType, Scenario, ScenarioPreset, SensitivityReport, SimulationResult, MixSuggestion, WeightSuggestion, ContextSuggestion, CategoriesSuggestion } from '../domain/types';

type Layout = Pick<FloorPlan, 'objects' | 'zones' | 'walkpaths' | 'widthM' | 'depthM' | 'storeOutline'>;
const snap = (fp: FloorPlan): Layout => ({ objects: fp.objects, zones: fp.zones, walkpaths: fp.walkpaths, widthM: fp.widthM, depthM: fp.depthM, storeOutline: fp.storeOutline ?? null });
const HISTORY_LIMIT = 100;

// Autosave within the localStorage quota: see storageFit.ts (audit finding 4).
const jsonStorage = createJSONStorage<{ project: Project }>(() => localStorage)!;
const warned = new Set<string>();
const NOTICE = {
  underlay: 'The reference image is too large to autosave. It stays until you reload and is included in Export.',
  results: 'Browser storage is full, so the oldest saved simulation results are no longer autosaved. They stay until you reload; use Export to keep everything.',
};
const projectStorage: typeof jsonStorage = {
  ...jsonStorage,
  setItem: (name, value) =>
    saveWithin(value.state.project, (project) => jsonStorage.setItem(name, { ...value, state: { ...value.state, project } }), (kind) => {
      if (!warned.has(kind)) window.alert(NOTICE[kind]);
      warned.add(kind);
    }),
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
  /** `labelsOnly`: the edit changes names or notes only, which the simulation never reads, so the layout version (and
   *  with it every result's and scenario's up-to-date status) stays as it is. Still one undo step. */
  editLayout: (fn: (l: Layout) => Layout, opts?: { history?: boolean; labelsOnly?: boolean }) => void;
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

  /**
   * Accept the category names the imported drawing gave its zones: assign zones to existing categories with the same
   * name, or, if some names are new, make the drawing's names the store's categories (replacing the old ones).
   */
  adoptZoneCategories: () => void;
  /** Add a category the designer typed in; returns its id (or the id of an existing one with that name). Weights stay at
   *  100 %: the new one gets an equal share and the others shrink in proportion. */
  addCategoryNamed: (name: string, color?: string) => string | null;
  /** Continue to Scenario on the Design page: marks Design as done (its tab tick). */
  markDesignDone: () => void;
  /** Remove built-in categories that no zone uses, sharing their weight among the rest. */
  removeUnusedBuiltIns: () => void;
  /** Apply AI weights for custom categories (or the equal-weight fallback); the suggestion is kept for reproducibility. */
  applyWeightSuggestion: (s: WeightSuggestion) => void;
  /** Apply an AI mix for a custom scenario (or the survey-proxy fallback) to that scenario, keeping the suggestion. */
  applyMixSuggestion: (scenarioId: string, s: MixSuggestion) => void;
  /** Apply the chosen parts of a Context suggestion: the mix and arrival rate to the given scenario, the category properties to the store. */
  applyContextSuggestion: (scenarioId: string, s: ContextSuggestion, parts: { mix: boolean; categories: boolean; arrivals: boolean }) => void;
  /** Apply the AI estimate of every category (Design page), keeping values the designer typed; `signature` = what it was made from. */
  applyCategoryEstimate: (s: CategoriesSuggestion, signature: string) => void;
  /** The designer checked the category estimate ("Confirm zone demand"). */
  confirmCategoryEstimate: () => void;
  /** Fill the project from a read client form (one update; the newest form wins, the user's own values stay). Returns
   *  what matched, what did not (for the user to match or leave) and the warnings to show. */
  applyClientForm: (form: ClientFormRead, file: string) => Omit<ApplyFormResult, 'project'>;
  /** The user matched a form zone row that matched nothing to a plan zone (rows of the last form applied). */
  /** `replace`: the user confirmed replacing the values another form row gave the zone. */
  matchFormZone: (formRow: number, zoneId: string, replace?: boolean) => void;
  /** The last client form applied in this visit (not saved), for matching its leftover rows. */
  clientFormRead: ClientFormRead | null;
  /** What the Scenario page says about the last form read in this project (not saved): an error (not a usable form),
   *  or what matched nothing and the warnings. Opening another project clears it. */
  formNotice: FormNotice;
  setFormNotice: (n: Partial<FormNotice>) => void;

  // results
  /** Save a finished simulation. Replaces an earlier result of the same run; keeps the latest MAX_SAVED_RESULTS. */
  addResult: (r: SimulationResult) => void;
  setSensitivity: (r: SensitivityReport | null) => void;
}

/** What was said about the last client form read. `where` is the page it was uploaded on: Persona then lists every
 *  note; after an upload in set-up it lists only its own (where, when and who comes). */
export interface FormNotice { error: string; review: Omit<ApplyFormResult, 'project'> | null; where?: 'setup' | 'persona' }
/** Opening another project (sample, blank, a file) drops what was said about the last project's form. */
const NO_FORM = { clientFormRead: null, formNotice: { error: '', review: null } };

/** The project with its categories matched to its zones (the same object when they already match). */
export function syncProject(p: Project): Project {
  const { fp, ctx } = withZoneCategories(p.floorPlan, p.context);
  return fp === p.floorPlan && ctx === p.context ? p : { ...p, floorPlan: fp, context: ctx };
}

const touch = (p: Project): Project => ({ ...p, updatedAt: new Date().toISOString(), isDemo: p.isDemo });

export const useProject = create<ProjectState>()(
  persist(
    (rawSet, get) => {
      // Every update keeps the categories in step with the zones (domain/zoneCategories.ts): a zone's name, colour and
      // description are its category's, so the designer only ever names and describes zones.
      const set = ((partial: unknown, replace?: boolean) =>
        (rawSet as (p: unknown, r?: boolean) => void)((s: ProjectState) => {
          const r = (typeof partial === 'function' ? (partial as (x: ProjectState) => Partial<ProjectState>)(s) : partial) as Partial<ProjectState>;
          if (!r || r === s || !r.project) return r;
          // The store is named as the project is (a client form's store name, a rename): the saved store.name follows.
          const named = r.project.name !== s.project.name && r.project.store.name !== r.project.name ? { ...r.project, store: { ...r.project.store, name: r.project.name } } : r.project;
          // A zone that has just become a checkout area (named Cashier, Checkout, Till…, or read from a client form)
          // gets a checkout counter if it has none: once, so a counter the designer deletes or moves stays their call.
          const fresh = named.floorPlan.zones === s.project.floorPlan.zones ? null : newCheckoutZones(s.project.floorPlan.zones, named.floorPlan.zones);
          const paid = fresh?.size ? { ...named, floorPlan: withDetectedCheckouts(named.floorPlan, fresh) } : named;
          return { ...r, project: syncProject(paid) };
        }, replace)) as typeof rawSet;
      return ({
      project: sampleProject(),
      past: [],
      future: [],
      ...NO_FORM,
      setFormNotice: (n) => rawSet((s) => ({ formNotice: { ...s.formNotice, ...n } })),

      setName: (name) => set((s) => ({ project: touch({ ...s.project, name, ...(s.project.nameFrom && s.project.nameFrom.kind !== 'user' && { nameFrom: { kind: 'user' as const } }) }) })),
      save: () => set((s) => ({ project: { ...s.project, savedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } })),
      loadSample: () => set({ project: sampleProject(), past: [], future: [], ...NO_FORM }),
      newBlank: () => set({ project: buildBlankProject(), past: [], future: [], ...NO_FORM }),
      exportJson: () => JSON.stringify({ format: 'retail-twin-project', schemaVersion: SCHEMA_VERSION, project: get().project }, null, 2),
      importJson: (text) => {
        try {
          const data = JSON.parse(text);
          if (data?.format !== 'retail-twin-project' || !data.project) return { ok: false, error: 'Not a Retail Twin project file.' };
          if (typeof data.schemaVersion !== 'number' || data.schemaVersion > SCHEMA_VERSION)
            return { ok: false, error: `Unsupported schema version ${data.schemaVersion} (this build supports ≤ ${SCHEMA_VERSION}).` };
          const p = data.project as Project;
          if (!p.floorPlan?.objects || !p.context?.categories || !p.scenarios?.length) return { ok: false, error: 'Project file is missing required sections.' };
          set({ project: migrateProject(p), past: [], future: [], ...NO_FORM });
          return { ok: true };
        } catch (e) {
          return { ok: false, error: `Could not parse JSON: ${(e as Error).message}` };
        }
      },

      editLayout: (fn, opts) =>
        set((s) => {
          const before = snap(s.project.floorPlan);
          const raw = fn(before);
          if (raw === before) return s;
          // Whatever this edit placed, moved or drew stays on the plan's grid (domain/bounds.ts).
          const after = keepOnPlan(before, raw);
          const fp = { ...s.project.floorPlan, ...after, layoutVersion: s.project.floorPlan.layoutVersion + (opts?.history === false || opts?.labelsOnly ? 0 : 1) };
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
      // An imported (custom) layout does not inherit the sample's or a store type's untouched categories.
      replaceFloorPlan: (fp) => set((s) => {
        const ctx = s.project.context;
        // ...unless the drawing names its zones with them (e.g. a zone labelled "Skincare" in a beauty store).
        const named = zoneNameSuggestions(fp.zones).map((n) => n.toLowerCase());
        const usedByDrawing = ctx.categories.some((c) => named.includes(c.name.trim().toLowerCase()));
        // Replacing the demo's plan starts the designer's own store: its store type is asked again.
        const own = (leftoverDefaults(ctx, fp.zones) && !usedByDrawing) || s.project.isDemo ? ownCategories(ctx) : ctx;
        // ...and the sample's location goes with its plan, so a client form (or the designer) fills it in.
        const context = s.project.isDemo ? { ...own, mrtStation: null, areaType: null, siteType: undefined, openingHours: undefined } : own;
        // ...and so does its name: the store is no longer the sample.
        const name = s.project.isDemo && !s.project.nameFrom ? 'Untitled project' : s.project.name;
        return { project: touch({ ...s.project, name, floorPlan: withDetectedCheckouts(withCheckouts(withoutExitOnly(fp))), context, isDemo: false, designDone: false }), past: [], future: [] };
      }),

      // Edits below turn a pre-filled value (client form, zoning plan) into the user's own: its chip reads "Your numbers".
      setRetailType: (t) =>
        // The store type is context for the AI only; zones (and so categories) are the designer's own.
        set((s) => ({ project: touch({ ...s.project, context: withEdits(s.project.context, { ...s.project.context, retailType: t, retailTypeChosen: true, aiSuggestion: null }, EDIT_KEYS.context), scenarios: s.project.scenarios.map((sc) => withBuiltInMix(sc, t)) }) })),
      patchContext: (patch) => set((s) => {
        const before = s.project.context;
        let after = withEdits(before, { ...before, ...patch }, EDIT_KEYS.context);
        // Where the store is and its hours, once the designer sets them, are theirs: a client form or sheet uploaded
        // later does not replace them (values the app started with, e.g. the sample's, it does replace).
        for (const k of ['mrtStation', 'siteType', 'openingHours'] as const) {
          if (k in patch && JSON.stringify(before[k]) !== JSON.stringify(after[k]) && after.from?.[k]?.kind !== 'user') after = { ...after, from: { ...after.from, [k]: { kind: 'user' } } };
        }
        // A built-in starting crowd follows the store setting (domain/baseRate.ts).
        const scenarios = before.siteType === after.siteType ? s.project.scenarios : s.project.scenarios.map((sc) => withSiteCrowd(sc, after.siteType));
        return { project: touch({ ...s.project, context: after, scenarios }) };
      }),
      setCategories: (cats, source) =>
        set((s) => {
          const before = new Map(s.project.context.categories.map((c) => [c.id, c]));
          const categories = cats.map((c) => (before.has(c.id) ? withEdits(before.get(c.id)!, c, EDIT_KEYS.category) : c));
          return {
            project: touch({
              ...s.project,
              context: { ...s.project.context, categories, weightSource: source ?? (s.project.context.weightSource === 'illustrative-default' ? 'manual' : s.project.context.weightSource) },
            }),
          };
        }),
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
          const sc = withBuiltInMix(withSiteCrowd(createScenario(preset, s.project.floorPlan.layoutVersion), s.project.context.siteType), s.project.context.retailType);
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
        set((s) => ({ project: touch({ ...s.project, scenarios: s.project.scenarios.map((x) => (x.id === id ? withEdits(x, { ...x, ...patch }, EDIT_KEYS.scenario) : x)) }) })),
      setActiveScenario: (id) => set((s) => ({ project: { ...s.project, activeScenarioId: id } })),
      normaliseScenarioMix: (id) =>
        set((s) => ({
          project: touch({ ...s.project, scenarios: s.project.scenarios.map((x) => (x.id === id ? { ...x, missionMix: normaliseMix(x.missionMix) } : x)) }),
        })),

      markDesignDone: () => set((s) => (s.project.designDone ? s : { project: { ...s.project, designDone: true } })),
      removeUnusedBuiltIns: () =>
        set((s) => {
          const zones = s.project.floorPlan.zones;
          const keep = s.project.context.categories.filter((c) => !c.builtIn || zones.some((z) => z.categoryId === c.id));
          return { project: touch({ ...s.project, context: { ...s.project.context, categories: keep.length ? normaliseWeights(keep) : [], ...(keep.length ? {} : { retailType: 'custom' as const }), weightSource: 'manual' } }) };
        }),
      addCategoryNamed: (name, color) => {
        const n = name.trim();
        if (!n) return null;
        const cats = get().project.context.categories;
        const same = cats.find((c) => c.name.trim().toLowerCase() === n.toLowerCase());
        if (same) return same.id;
        const share = 100 / (cats.length + 1);
        const total = cats.reduce((t, c) => t + c.weight, 0);
        const used = new Set(cats.map((c) => c.color));
        const id = uid('cat');
        const next = [
          ...cats.map((c) => ({ ...c, weight: Math.round((total > 0 ? (c.weight / total) * (100 - share) : share) * 10) / 10 })),
          { id, name: n, color: color && !used.has(color) ? color : (CATEGORY_COLORS.find((c) => !used.has(c)) ?? CATEGORY_COLORS[cats.length % CATEGORY_COLORS.length]), weight: 0 },
        ];
        next[next.length - 1].weight = Math.round((100 - next.slice(0, -1).reduce((t, c) => t + c.weight, 0)) * 10) / 10;
        set((s) => ({ project: touch({ ...s.project, context: { ...s.project.context, categories: next, weightSource: 'manual' } }) }));
        return id;
      },
      adoptZoneCategories: () => {
        const { project } = get();
        const names = zoneNameSuggestions(project.floorPlan.zones);
        if (!names.length) return;
        const known = (n: string) => project.context.categories.find((c) => c.name.trim().toLowerCase() === n.toLowerCase());
        let cats = project.context.categories;
        if (!names.every(known)) {
          const { retailType, categories } = categoriesFromNames(names);
          cats = categories;
          set((s) => ({
            project: touch({
              ...s.project,
              context: {
                ...s.project.context, retailType, categories, aiSuggestion: null,
                weightSource: retailType === 'custom' ? 'manual' : 'illustrative-default',
                weightNote: retailType === 'custom'
                  ? 'Categories read from the imported drawing, with equal weights. Ask the AI for weights, or enter your own numbers.'
                  : 'Categories read from the imported drawing; weights from the lookup table for this store type.',
              },
            }),
          }));
        }
        const byName = new Map(cats.map((c) => [c.name.trim().toLowerCase(), c.id]));
        const ids = new Set(cats.map((c) => c.id));
        get().editLayout((l) => ({
          ...l,
          zones: l.zones.map((z) => {
            const id = z.suggestedCategory ? byName.get(z.suggestedCategory.trim().toLowerCase()) : undefined;
            if (id) return { ...z, categoryId: id };
            return z.categoryId && !ids.has(z.categoryId) ? { ...z, categoryId: null } : z; // old categories are gone
          }),
        }));
      },

      applyWeightSuggestion: (sg) =>
        set((s) => {
          const byName = new Map(sg.categories.map((c) => [c.name.trim().toLowerCase(), c]));
          const categories = normaliseWeights(s.project.context.categories.map((c) => {
            const x = byName.get(c.name.trim().toLowerCase());
            if (!x) return c;
            return { ...c, weight: x.weight, range: { low: x.low, high: x.high }, role: x.type, rationale: x.rationale, sources: x.sources, confidence: x.confidence };
          }));
          const note = sg.status === 'default-fallback'
            ? `Equal weights (AI suggestion unavailable: ${sg.error ?? 'unknown error'}). Replace with measured counts.`
            : `AI-suggested for custom categories (${sg.model ?? 'model'}, ${sg.generatedAt.slice(0, 10)}). Editable; replace with measured counts when available.`;
          return { project: touch({ ...s.project, context: { ...s.project.context, categories, weightSource: sg.status, weightNote: note, aiSuggestion: sg } }) };
        }),

      applyMixSuggestion: (scenarioId, sg) =>
        set((s) => {
          const mix = Object.fromEntries(MISSION_ORDER.map((m) => [m, sg.missionMix[m].base])) as Record<MissionType, number>;
          const range = Object.fromEntries(MISSION_ORDER.map((m) => [m, { low: sg.missionMix[m].low, high: sg.missionMix[m].high }])) as Record<MissionType, { low: number; high: number }>;
          const scenarios = s.project.scenarios.map((x) =>
            x.id === scenarioId ? { ...x, missionMix: normaliseMix(mix), missionMixRange: range, missionMixSource: sg.status, aiSuggestion: sg } : x,
          );
          return { project: touch({ ...s.project, scenarios }) };
        }),

      applyContextSuggestion: (scenarioId, sg, parts) =>
        set((s) => {
          const ai = sg.status === 'ai-suggested';
          const tag = ai ? `AI-suggested (${sg.model ?? 'model'}, ${sg.generatedAt.slice(0, 10)})` : `Default (AI unavailable: ${sg.error ?? 'unknown error'})`;
          let context = { ...s.project.context, contextSuggestion: sg };
          if (parts.categories) {
            const byName = new Map(sg.categories.map((c) => [c.name.trim().toLowerCase(), c]));
            const categories = normaliseWeights(context.categories.map((c) => {
              const x = byName.get(c.name.trim().toLowerCase());
              if (!x) return c;
              const d = x.dwellSec;
              return {
                ...c, weight: x.weight, range: { low: x.low, high: x.high }, role: x.type, rationale: x.rationale, sources: x.sources, confidence: x.confidence,
                // Neutral fallback values (30 s, ×1) stay assumptions; an AI value is labelled as such.
                dwellBaseline: { value: d.base, status: ai ? 'ai-suggested' as const : 'assumption' as const, cite: null, note: `${tag}. Replace with the median stop time observed at this category.` },
                dwellRange: d.low < d.high ? { low: d.low, high: d.high } : undefined,
                stopMultiplier: { value: x.stopMultiplier, status: ai && x.stopMultiplier !== 1 ? 'ai-suggested' as const : 'assumption' as const, note: tag },
              };
            }));
            context = { ...context, categories, weightSource: sg.status, weightNote: `${tag}: weights, dwell and stop multipliers. Editable; replace with measured counts when available.` };
          }
          const scenarios = s.project.scenarios.map((x) => {
            if (x.id !== scenarioId) return x;
            let y = x;
            if (parts.mix) {
              const mix = Object.fromEntries(MISSION_ORDER.map((m) => [m, sg.missionMix[m].base])) as Record<MissionType, number>;
              const range = Object.fromEntries(MISSION_ORDER.map((m) => [m, { low: sg.missionMix[m].low, high: sg.missionMix[m].high }])) as Record<MissionType, { low: number; high: number }>;
              y = { ...y, missionMix: normaliseMix(mix), missionMixRange: range, missionMixSource: sg.status };
            }
            if (parts.arrivals) {
              const a = sg.arrivalsPerHour;
              y = { ...y, crowd: { level: 'custom', arrivalsPerHour: Math.max(1, Math.round(a.base)), source: ai ? 'ai-suggested' : 'assumption', range: { low: a.low, high: a.high } } };
            }
            return y;
          });
          return { project: touch({ ...s.project, context, scenarios }) };
        }),

      applyCategoryEstimate: (sg, signature) =>
        set((s) => {
          const ctx = s.project.context;
          // Only if the categories are still what was asked about (the designer may have edited them meanwhile).
          if (estimateSignature(categoriesRequest(ctx)) !== signature) return s; // brands are not in the signature
          const categories = applyEstimate(ctx.categories, sg); // 1-10 pulls, each its own: nothing to normalise
          const ai = sg.status === 'ai-suggested';
          return {
            project: touch({
              ...s.project,
              context: {
                ...ctx, categories, weightSource: ai ? 'ai-suggested' : 'default-fallback',
                weightNote: ai ? `AI estimate (${sg.model}) from each category, the store type and location${sg.inputs.categories.some((c) => c.notes) || sg.inputs.notes ? ', and your own information' : ''}. Editable.` : `Placeholders: ${sg.error ?? 'AI unavailable'}.`,
                categoryEstimate: { checked: false, signature, status: sg.status, model: sg.model, generatedAt: sg.generatedAt, warnings: sg.warnings ?? [], error: sg.error, checkoutPct: sg.checkoutPct ?? null, checkoutRationale: sg.checkoutRationale ?? null },
              },
            }),
          };
        }),

      confirmCategoryEstimate: () =>
        set((s) => {
          const e = s.project.context.categoryEstimate;
          return e ? { project: touch({ ...s.project, context: { ...s.project.context, categoryEstimate: { ...e, checked: true } } }) } : s;
        }),

      applyClientForm: (form, file) => {
        const { project: filled, ...rest } = applyClientForm(get().project, form, file);
        // A setting the form gave moves built-in starting crowds with it (a crowd the form gave is the client's).
        const project = { ...filled, scenarios: filled.scenarios.map((sc) => withBuiltInMix(withSiteCrowd(sc, filled.context.siteType), filled.context.retailType)) };
        set({ project: touch(project), clientFormRead: form });
        return rest;
      },
      matchFormZone: (formRow, zoneId, replace) =>
        set((s) => (s.clientFormRead ? { project: touch(matchFormZone(s.project, s.clientFormRead, formRow, zoneId, replace).project) } : s)),

      addResult: (r) =>
        set((s) => {
          const fp = s.project.floorPlan;
          // Keep the geometry the run used, so it can still be drawn after the plan is edited (layout comparison).
          const layout = r.layout ?? (r.meta.layoutVersion === fp.layoutVersion
            ? { layoutVersion: fp.layoutVersion, widthM: fp.widthM, depthM: fp.depthM, objects: fp.objects, zones: fp.zones, walkpaths: fp.walkpaths }
            : undefined);
          return { project: touch({ ...s.project, results: addResultTo(s.project.results, layout ? { ...r, layout } : r) }) };
        }),
      setSensitivity: (r) => set((s) => ({ project: touch({ ...s.project, sensitivity: r }) })),
    });
    },
    {
      name: 'retail-twin-project-v1',
      version: 15,
      storage: projectStorage,
      partialize: (s) => ({ project: s.project }),
      // v1 → v2: TwinKle model replaces the softmax parameters; v2 → v3: AI suggestion split; v3 → v5: category palette; v5 → v6: low / high input switch removed, every scenario back to base (domain/migrate.ts).
      migrate: (state, version) => {
        const st = state as { project: Project };
        if (!st?.project) return st;
        // below 13: the full migration (includes v13 door types and v14 checkouts); v13 saves: doors + checkouts only
        return version < 13 ? { project: migrateProject(st.project) } : version < 14 ? { project: migrateV13(st.project) } : version < 15 ? { project: migrateV14(st.project) } : st;
      },
    },
  ),
);

/** The sample store as the app opens it: its separate exit (kept in the sample's data, which also generates the import
 *  test fixtures) becomes an entrance & exit, like any plan opened or imported. */
function sampleProject(): Project {
  const p = buildSampleProject();
  return { ...p, floorPlan: withoutExitOnly(p.floorPlan) };
}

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
