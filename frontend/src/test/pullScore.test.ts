import { describe, expect, it } from 'vitest';
import { percentToPull, pullLabel } from '../domain/categories';
import { applyEstimate, categoriesRequest } from '../domain/categoryEstimate';
import { buildSampleProject } from '../domain/sample';
import { migrateProject } from '../domain/migrate';
import { effectiveWeights } from '../sim/inputs';
import type { CategoriesSuggestion, Category } from '../domain/types';

describe('zone pull, 1 to 10', () => {
  it('labels read Low, Typical, High, Main draw', () => {
    expect([2, 5, 7, 9].map(pullLabel)).toEqual(['Low', 'Typical', 'High', 'Main draw']);
  });

  it('each zone keeps its own score: the AI estimate is not shared out, and the simulation uses the ratios', () => {
    const cats: Category[] = [{ id: 'a', name: 'A', color: '#1', weight: 5 }, { id: 'b', name: 'B', color: '#2', weight: 5 }];
    const sg: CategoriesSuggestion = {
      status: 'ai-suggested', model: 'm', generatedAt: '2026-11-26', warnings: [], error: null, inputs: { location: null, storeSetting: null, storeType: 's', categories: [] },
      categories: [{ name: 'A', weight: 8, low: 7, high: 9, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 30, low: 20, high: 40 }, stopMultiplier: 1 },
        { name: 'B', weight: 4, low: 3, high: 5, type: 'impulse', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 20, low: 10, high: 30 }, stopMultiplier: 1 }],
    };
    const out = applyEstimate(cats, sg);
    expect(out.map((c) => c.weight)).toEqual([8, 4]);
    const [wa, wb] = effectiveWeights(out, 'base');
    expect(wa / wb).toBeCloseTo(2, 6);
  });

  it('the Design estimate is general demand: no location or setting is sent', () => {
    const p = buildSampleProject();
    const req = categoriesRequest({ ...p.context, mrtStation: 'Orchard', siteType: 'mall' });
    expect(req.location).toBeNull();
    expect(req.storeSetting).toBeNull();
  });

  it('an old save with percentages becomes pulls with the same ratios', () => {
    expect(percentToPull([40, 20, 20, 20])).toEqual([8, 4, 4, 4]);
    const p = buildSampleProject();
    const old = { ...p, schemaVersion: 10, context: { ...p.context, categories: p.context.categories.map((c, i) => ({ ...c, weight: [35, 25, 20, 12, 8][i] })) } };
    const ws = migrateProject(old).context.categories.map((c) => c.weight);
    expect(ws.every((w) => w >= 1 && w <= 10 && Number.isInteger(w))).toBe(true);
    expect(ws[0]).toBeGreaterThan(ws[4]);
  });
});
