import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { categoriesFromNames, zoneNameSuggestions } from '../domain/categories';
import { layoutChecks } from '../domain/progress';
import type { Zone } from '../domain/types';
import { useProject } from '../store/projectStore';

/** The sample project with its zones replaced by uncategorised zones named as an imported drawing would name them. */
function importedWith(names: string[]) {
  useProject.getState().loadSample();
  const fp = useProject.getState().project.floorPlan;
  const zones: Zone[] = fp.zones.slice(0, names.length).map((z, i) => ({ ...z, categoryId: null, suggestedCategory: names[i] }));
  useProject.getState().replaceFloorPlan({ ...fp, zones });
  return useProject.getState();
}

describe('categories from an imported drawing', () => {
  it('an activewear-style drawing gets Fashion categories, weights from the table, and every zone assigned', () => {
    const st = importedWith(['Footwear', 'Activewear', 'Accessories']);
    expect(zoneNameSuggestions(st.project.floorPlan.zones)).toEqual(['Footwear', 'Activewear', 'Accessories']);
    expect(layoutChecks(st.project).find((c) => c.id === 'zones')!.status).toBe('fail'); // this is what blocked Play
    st.adoptZoneCategories();
    const p = useProject.getState().project;
    expect(p.context.retailType).toBe('fashion');
    expect(p.context.categories.map((c) => c.name)).toEqual(['Footwear', 'Activewear', 'Accessories']);
    expect(p.context.categories.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(100, 1);
    expect(p.context.categories.every((c) => c.rationale)).toBe(true);
    expect(p.floorPlan.zones.every((z) => z.categoryId && p.context.categories.some((c) => c.id === z.categoryId))).toBe(true);
    expect(layoutChecks(p).find((c) => c.id === 'zones')!.status).toBe('pass');
    expect(zoneNameSuggestions(p.floorPlan.zones)).toEqual([]); // the prompt goes away
  });

  it('names outside every lookup table make a Custom store with equal weights', () => {
    expect(categoriesFromNames(['Cafe / Wellness', 'Fragrance']).retailType).toBe('custom');
    const st = importedWith(['Cafe / Wellness', 'Fragrance']);
    st.adoptZoneCategories();
    const p = useProject.getState().project;
    expect(p.context.retailType).toBe('custom');
    expect(p.context.categories.map((c) => c.weight)).toEqual([50, 50]);
  });

  it('names that match the current categories are just assigned; the categories stay', () => {
    const st = importedWith(['skincare', 'Makeup']);
    const before = st.project.context.categories.map((c) => c.id);
    st.adoptZoneCategories();
    const p = useProject.getState().project;
    expect(p.context.categories.map((c) => c.id)).toEqual(before);
    expect(p.floorPlan.zones.map((z) => p.context.categories.find((c) => c.id === z.categoryId)?.name)).toEqual(['Skincare', 'Makeup']);
  });
});

describe('a custom layout does not inherit leftover categories', () => {
  it('importing a drawing without zone names drops the untouched default categories', () => {
    useProject.getState().loadSample();
    const fp = { ...useProject.getState().project.floorPlan, zones: [] };
    useProject.getState().replaceFloorPlan(fp);
    expect(useProject.getState().project.context.categories).toEqual([]);
    expect(useProject.getState().project.context.retailType).toBe('custom');
  });

  it('categories the designer edited are kept', () => {
    useProject.getState().loadSample();
    const st = useProject.getState();
    st.setCategories(st.project.context.categories.map((c, i) => (i === 0 ? { ...c, weight: c.weight + 1 } : c)));
    useProject.getState().replaceFloorPlan({ ...useProject.getState().project.floorPlan, zones: [] });
    expect(useProject.getState().project.context.categories.length).toBeGreaterThan(0);
  });

  it('an old saved custom project with untouched defaults loses them on load; the demo keeps them', async () => {
    const { migrateProject } = await import('../domain/migrate');
    useProject.getState().loadSample();
    const demo = useProject.getState().project;
    expect(migrateProject(demo).context.categories.length).toBeGreaterThan(0);
    const mine = { ...demo, isDemo: false, floorPlan: { ...demo.floorPlan, zones: [] } };
    expect(migrateProject(mine).context.categories).toEqual([]);
  });
});

describe('built-in categories and honest progress ticks', () => {
  it('store-type categories are marked built-in; renaming makes one your own; unused built-ins can be removed', async () => {
    const { suggestedCategories } = await import('../domain/categories');
    expect(suggestedCategories('beauty').every((c) => c.builtIn)).toBe(true);
    useProject.getState().loadSample();
    const st = useProject.getState();
    const cats = st.project.context.categories;
    // keep zones only for the first category, then remove the unused built-ins
    st.patchFloorPlan({ zones: st.project.floorPlan.zones.filter((z) => z.categoryId === cats[0].id) });
    useProject.getState().removeUnusedBuiltIns();
    const left = useProject.getState().project.context.categories;
    expect(left.map((c) => c.id)).toEqual([cats[0].id]);
    expect(left[0].weight).toBeCloseTo(100, 6);
  });

  it('an old save marks table categories as built-in on load', async () => {
    const { migrateProject } = await import('../domain/migrate');
    useProject.getState().loadSample();
    const p = useProject.getState().project;
    const old = { ...p, context: { ...p.context, categories: p.context.categories.map(({ builtIn: _b, ...c }) => c) } };
    expect(migrateProject(old).context.categories.every((c) => c.builtIn)).toBe(true);
  });

  it('a tab is ticked only when its stage is really done', async () => {
    const { stageComplete } = await import('../domain/progress');
    useProject.getState().newBlank();
    let done = stageComplete(useProject.getState().project);
    expect(done.import).toBe(false); // a blank plan has nothing on it yet
    expect(done.editor).toBe(false);
    useProject.getState().loadSample();
    expect(stageComplete(useProject.getState().project).editor).toBe(false); // not until Continue to Scenario is pressed
    useProject.getState().markDesignDone();
    expect(stageComplete(useProject.getState().project).editor).toBe(false); // the AI's category estimate is not checked yet
    const { categoriesRequest, estimateSignature } = await import('../domain/categoryEstimate');
    const ctx = useProject.getState().project.context;
    const req = categoriesRequest(ctx);
    useProject.getState().applyCategoryEstimate({
      status: 'ai-suggested', model: 'm', generatedAt: '2026-11-24', warnings: [], error: null, inputs: req,
      categories: ctx.categories.map((c) => ({ name: c.name, weight: 10, low: 5, high: 15, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 30, low: 20, high: 40 }, stopMultiplier: 1 })),
    }, estimateSignature(req));
    expect(stageComplete(useProject.getState().project).editor).toBe(false);
    useProject.getState().confirmCategoryEstimate(); // "Looks right"
    done = stageComplete(useProject.getState().project);
    expect(done.editor).toBe(true);
    expect(done.simulation).toBe(false); // no up-to-date result yet
    expect(stageComplete(useProject.getState().project, true).simulation).toBe(true);
    // a new category needs the AI's estimate checked again, so the Design tick goes until then…
    useProject.getState().addCategoryNamed('Gift wrap');
    expect(stageComplete(useProject.getState().project).editor).toBe(false);
    // …but a layout with no categorised zone at all is not done (the tick goes), and an import starts over
    useProject.getState().replaceFloorPlan({ ...useProject.getState().project.floorPlan });
    expect(useProject.getState().project.designDone).toBe(false);
    useProject.getState().markDesignDone();
    useProject.getState().patchFloorPlan({ zones: useProject.getState().project.floorPlan.zones.map((z) => ({ ...z, categoryId: null })) });
    expect(stageComplete(useProject.getState().project).editor).toBe(false);
  });
});

describe('store type chosen in Design', () => {
  it('gives that type’s categories as your own (offered in the picker) and an import keeps them', () => {
    useProject.getState().newBlank();
    useProject.getState().setRetailType('fashion');
    const cats = useProject.getState().project.context.categories;
    expect(cats.length).toBeGreaterThan(0);
    expect(cats.every((c) => c.builtIn === false)).toBe(true);
    useProject.getState().replaceFloorPlan({ ...useProject.getState().project.floorPlan, zones: [] });
    expect(useProject.getState().project.context.categories.map((c) => c.id)).toEqual(cats.map((c) => c.id));
    useProject.getState().setRetailType('custom');
    expect(useProject.getState().project.context.categories).toEqual([]);
  });
});

describe('the store-type question is required on Design', () => {
  it('a blank store starts unanswered; choosing a type (even Other / Custom) answers it; an import re-opens it', async () => {
    const { storeTypeAnswered } = await import('../domain/progress');
    useProject.getState().newBlank();
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(false);
    useProject.getState().patchContext({ retailTypeChosen: true }); // what picking Other / Custom does on a blank store
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(false); // …it still needs a description
    useProject.getState().patchContext({ customStoreType: '   ' });
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(false);
    useProject.getState().patchContext({ customStoreType: 'Running shoe specialist' });
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(true);
    const { storeTypeLabel } = await import('../domain/categories');
    expect(storeTypeLabel(useProject.getState().project.context)).toBe('Running shoe specialist'); // what the AI is told
    useProject.getState().loadSample();
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(true);
    useProject.getState().replaceFloorPlan({ ...useProject.getState().project.floorPlan, zones: [] });
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(false);
    useProject.getState().setRetailType('grocery');
    expect(storeTypeAnswered(useProject.getState().project.context)).toBe(true);
  });
});

describe('walkpaths are gone', () => {
  it('the sample has none, and an old save drops its walkpaths with a note', async () => {
    const { migrateProject } = await import('../domain/migrate');
    useProject.getState().loadSample();
    const p = useProject.getState().project;
    expect(p.floorPlan.walkpaths).toEqual([]);
    const old = { ...p, floorPlan: { ...p.floorPlan, walkpaths: [{ id: 'w', name: 'Main', mode: 'preferred' as const, width: 2, nodes: [{ x: 1, y: 1 }, { x: 5, y: 1 }] }] } };
    const m = migrateProject(old);
    expect(m.floorPlan.walkpaths).toEqual([]);
    expect(m.floorPlan.layoutVersion).toBe(p.floorPlan.layoutVersion + 1); // results made with the paths go out of date
    expect(m.floorPlan.source.notes.join(' ')).toMatch(/walkpath was removed/);
  });
});
