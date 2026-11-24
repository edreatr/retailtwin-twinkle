import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { applyEstimate, categoriesRequest, estimateSignature, needsEstimate } from '../domain/categoryEstimate';
import type { CategoriesSuggestion, Category } from '../domain/types';
import { addZoneRect, patchZone } from '../editor/actions';
import { useProject } from '../store/projectStore';

const cat = (name: string, extra: Partial<Category> = {}): Category => ({ id: `c-${name}`, name, color: '#888', weight: 50, ...extra });
const answer = (names: string[]): CategoriesSuggestion => ({
  status: 'ai-suggested', model: 'claude-opus-5-5', generatedAt: '2026-11-24T00:00:00Z', warnings: [], error: null,
  inputs: { location: null, storeSetting: null, storeType: 'Matcha shop', categories: names.map((name) => ({ name })) },
  categories: names.map((name, i) => ({ name, weight: i ? 30 : 70, low: 1, high: 99, type: 'destination', rationale: 'why', sources: [], confidence: 'low', dwellSec: { base: 40 + i, low: 30, high: 60 }, stopMultiplier: 1.4 })),
});

describe('category estimate', () => {
  beforeEach(() => useProject.getState().newBlank());

  it('fills popularity, browse time and stop rate from the AI, but never overwrites what the designer typed', () => {
    const mine = cat('Whisks', { weight: 10, weightEdited: true, dwellBaseline: { value: 99, status: 'calibrated', cite: null, note: 'mine' }, stopMultiplier: { value: 0.6, status: 'observed' } });
    const [a, b] = applyEstimate([cat('Powder'), mine], answer(['Powder', 'Whisks']));
    expect(a.weight).toBe(70);
    expect(a.dwellBaseline).toMatchObject({ value: 40, status: 'ai-suggested' });
    expect(a.stopMultiplier).toMatchObject({ value: 1.4, status: 'ai-suggested' });
    expect(b.weight).toBe(10);
    expect(b.dwellBaseline?.value).toBe(99);
    expect(b.stopMultiplier?.value).toBe(0.6);
    expect(b.rationale).toBe('why');
  });

  const zones = (...names: string[]) => {
    names.forEach((n, i) => {
      addZoneRect({ x: 1 + i * 3, y: 1 }, { x: 3 + i * 3, y: 3 });
      patchZone(useProject.getState().project.floorPlan.zones.at(-1)!.id, { name: n });
    });
  };
  const zoneNamed = (n: string) => useProject.getState().project.floorPlan.zones.find((z) => z.name === n)!;

  it('is needed again only when what it was made from changes: a zone name or description, store type or location', () => {
    const st = useProject.getState();
    st.patchContext({ retailType: 'custom', retailTypeChosen: true, customStoreType: 'Matcha shop' });
    zones('Powder', 'Whisks');
    let ctx = useProject.getState().project.context;
    expect(needsEstimate(ctx)).toBe(true);
    st.applyCategoryEstimate(answer(['Powder', 'Whisks']), estimateSignature(categoriesRequest(ctx)));
    ctx = useProject.getState().project.context;
    expect(needsEstimate(ctx)).toBe(false);
    expect(ctx.categories[0].weight).toBe(70);

    patchZone(zoneNamed('Powder').id, { description: 'ceremonial grade, tins' });
    ctx = useProject.getState().project.context;
    expect(needsEstimate(ctx)).toBe(true);
    expect(categoriesRequest(ctx).categories[0]).toEqual({ name: 'Powder', description: 'ceremonial grade, tins' });
    // Moving a zone is not an input of the estimate.
    st.applyCategoryEstimate(answer(['Powder', 'Whisks']), estimateSignature(categoriesRequest(ctx)));
    patchZone(zoneNamed('Whisks').id, { x: 8 });
    expect(needsEstimate(useProject.getState().project.context)).toBe(false);
  });

  it('an answer for zones that changed in the meantime is dropped', () => {
    const st = useProject.getState();
    st.patchContext({ retailType: 'custom', retailTypeChosen: true, customStoreType: 'Matcha shop' });
    zones('Powder', 'Whisks');
    const old = estimateSignature(categoriesRequest(useProject.getState().project.context));
    patchZone(zoneNamed('Whisks').id, { name: 'Bowls' });
    st.applyCategoryEstimate(answer(['Powder', 'Whisks']), old);
    expect(useProject.getState().project.context.categoryEstimate ?? null).toBeNull();
  });

  it('a store type is context only: it adds no categories of its own', () => {
    zones('Powder');
    useProject.getState().setRetailType('beauty');
    expect(useProject.getState().project.context.categories.map((c) => c.name)).toEqual(['Powder']);
  });
});
