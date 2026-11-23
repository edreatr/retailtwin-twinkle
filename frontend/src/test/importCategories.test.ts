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
