import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { applyEstimate, categoriesRequest, estimateSignature, needsEstimate } from '../domain/categoryEstimate';
import type { CategoriesSuggestion, Category } from '../domain/types';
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

  it('is needed again only when what it was made from changes: names, your information, store type or location', () => {
    const st = useProject.getState();
    st.patchContext({ retailType: 'custom', retailTypeChosen: true, customStoreType: 'Matcha shop' });
    st.setCategories([cat('Powder'), cat('Whisks')]);
    let ctx = useProject.getState().project.context;
    expect(needsEstimate(ctx)).toBe(true);
    const sig = estimateSignature(categoriesRequest(ctx));
    st.applyCategoryEstimate(answer(['Powder', 'Whisks']), sig);
    ctx = useProject.getState().project.context;
    expect(needsEstimate(ctx)).toBe(false);
    expect(ctx.categories[0].weight).toBe(70);

    st.setCategories(ctx.categories.map((c) => (c.name === 'Powder' ? { ...c, userInfo: 'half of sales' } : c)));
    expect(needsEstimate(useProject.getState().project.context)).toBe(true);
    // A colour change is not an input of the estimate.
    st.applyCategoryEstimate(answer(['Powder', 'Whisks']), estimateSignature(categoriesRequest(useProject.getState().project.context)));
    st.setCategories(useProject.getState().project.context.categories.map((c) => ({ ...c, color: '#123456' })));
    expect(needsEstimate(useProject.getState().project.context)).toBe(false);
  });

  it('an answer for categories that changed in the meantime is dropped', () => {
    const st = useProject.getState();
    st.patchContext({ retailType: 'custom', retailTypeChosen: true, customStoreType: 'Matcha shop' });
    st.setCategories([cat('Powder'), cat('Whisks')]);
    const old = estimateSignature(categoriesRequest(useProject.getState().project.context));
    st.setCategories([cat('Powder'), cat('Bowls')]);
    st.applyCategoryEstimate(answer(['Powder', 'Whisks']), old);
    expect(useProject.getState().project.context.categoryEstimate ?? null).toBeNull();
  });

  it('a store type gives its usual category names only, with no lookup-table numbers', () => {
    useProject.getState().setRetailType('beauty');
    const cats = useProject.getState().project.context.categories;
    expect(cats.length).toBeGreaterThan(1);
    for (const c of cats) {
      expect(c.dwellBaseline).toBeUndefined();
      expect(c.stopMultiplier).toBeUndefined();
      expect(c.rationale).toBeUndefined();
    }
    expect(new Set(cats.map((c) => c.weight)).size).toBe(1);
  });
});
