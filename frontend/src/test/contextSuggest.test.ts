import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { fallbackContext } from '../api/contextApi';
import { selectActiveScenario, useProject } from '../store/projectStore';
import { stopMultiplier, dwellForVariant } from '../sim/inputs';
import type { ContextSuggestion } from '../domain/types';

const project = () => useProject.getState().project;

const suggestion = (): ContextSuggestion => {
  const names = project().context.categories.map((c) => c.name);
  return {
    status: 'ai-suggested',
    missionMix: { quick: { base: 20, low: 15, high: 25 }, considered: { base: 40, low: 35, high: 45 }, exploratory: { base: 25, low: 20, high: 30 }, social: { base: 15, low: 10, high: 20 } },
    mixRationale: 'Mall setting.',
    categories: names.map((name, i) => ({ name, weight: 100 / names.length, low: 5, high: 50, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 40 + i, low: 20, high: 80 }, stopMultiplier: i === 0 ? 1.5 : 1 })),
    arrivalsPerHour: { base: 140, low: 100, high: 180 },
    arrivalsRationale: 'Busy.',
    model: 'claude-opus-5-5', generatedAt: '2026-11-23T00:00:00Z',
    inputs: { location: 'Orchard MRT, Singapore', storeSetting: null, storeType: 'Beauty', categories: names, openingHours: null },
    error: null,
  };
};

describe('Suggest from context', () => {
  beforeEach(() => useProject.getState().loadSample());

  it('applies only the ticked parts, labelled ai-suggested', () => {
    const sc = selectActiveScenario(project());
    const before = project().context.categories.map((c) => c.weight);
    useProject.getState().applyContextSuggestion(sc.id, suggestion(), { mix: true, categories: false, arrivals: true });
    const after = selectActiveScenario(project());
    expect(after.missionMix).toEqual({ quick: 20, considered: 40, exploratory: 25, social: 15 });
    expect(after.missionMixSource).toBe('ai-suggested');
    expect(after.crowd).toMatchObject({ arrivalsPerHour: 140, source: 'ai-suggested', range: { low: 100, high: 180 } });
    expect(project().context.categories.map((c) => c.weight)).toEqual(before); // categories not ticked
  });

  it('category properties carry dwell, range and stop multiplier with their status', () => {
    const sc = selectActiveScenario(project());
    useProject.getState().applyContextSuggestion(sc.id, suggestion(), { mix: false, categories: true, arrivals: false });
    const [c0, c1] = project().context.categories;
    expect(c0.dwellBaseline).toMatchObject({ value: 40, status: 'ai-suggested' });
    expect(c0.dwellRange).toEqual({ low: 20, high: 80 });
    expect(c0.stopMultiplier).toMatchObject({ value: 1.5, status: 'ai-suggested' });
    expect(c1.stopMultiplier?.status).toBe('assumption'); // ×1 is the neutral default
    expect(dwellForVariant(c0, 'low')).toBe(20);
    expect(stopMultiplier(c0)).toBe(1.5);
  });

  it('the fallback is neutral: 30 s dwell with no range, multiplier 1, still assumptions', () => {
    const sc = selectActiveScenario(project());
    const fb = fallbackContext({ location: null, storeSetting: null, storeType: 'Beauty', categories: project().context.categories.map((c) => c.name), openingHours: null }, 'offline');
    useProject.getState().applyContextSuggestion(sc.id, fb, { mix: false, categories: true, arrivals: false });
    for (const c of project().context.categories) {
      expect(c.dwellBaseline).toMatchObject({ value: 30, status: 'assumption' });
      expect(c.dwellRange).toBeUndefined();
      expect(stopMultiplier(c)).toBe(1);
    }
  });
});
