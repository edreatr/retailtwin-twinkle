import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { categoriesRequest, estimateSignature } from '../domain/categoryEstimate';
import { blockingStage, stagesOpen } from '../domain/progress';
import { CITATIONS } from '../domain/model';
import { useProject } from '../store/projectStore';

const p = () => useProject.getState().project;

describe('steps go in order', () => {
  it('Import and Design are always open; Scenario waits for Design, Simulation for Scenario, Results for a run', () => {
    useProject.getState().newBlank();
    expect(stagesOpen(p())).toMatchObject({ import: true, editor: true, scenario: false, simulation: false, results: false });
    expect(blockingStage(p(), 'results')).toBe('editor');

    useProject.getState().loadSample();
    useProject.getState().markDesignDone();
    expect(stagesOpen(p()).scenario).toBe(true); // Set Up Simulation opens once the plan is set up…
    expect(stagesOpen(p()).simulation).toBe(false); // …and zone demand, checked there, comes before a run
    const req = categoriesRequest(p().context);
    useProject.getState().applyCategoryEstimate({
      status: 'ai-suggested', model: 'm', generatedAt: '2026-11-26', warnings: [], error: null, inputs: req,
      categories: p().context.categories.map((c) => ({ name: c.name, weight: 20, low: 10, high: 30, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 30, low: 20, high: 40 }, stopMultiplier: 1 })),
    }, estimateSignature(req));
    useProject.getState().confirmCategoryEstimate();
    const open = stagesOpen(p());
    expect(open.scenario).toBe(true);
    expect(open.simulation).toBe(true); // the sample's scenario is complete
    expect(open.results).toBe(false); // no run yet
    expect(blockingStage(p(), 'results')).toBe('simulation');
    expect(stagesOpen(p(), true).results).toBe(true);
  });

  it('every source the explainer cites is in the reference list', async () => {
    const src = (await import('../simulation/HowItWorks.tsx?raw')).default;
    const keys = [...src.matchAll(/'([a-z]+\d{4})'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(8);
    for (const k of keys) expect(CITATIONS).toHaveProperty(k);
  });
});
