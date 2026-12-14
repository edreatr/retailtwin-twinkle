import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { categoriesRequest, demandState, estimateSignature } from '../domain/categoryEstimate';
import { designProgress, stageComplete } from '../domain/progress';
import { addZoneRect, patchZone, placeObject } from '../editor/actions';
import { useProject } from '../store/projectStore';

const project = () => useProject.getState().project;

function estimate(status: 'ai-suggested' | 'default-fallback' = 'ai-suggested') {
  const ctx = project().context;
  const req = categoriesRequest(ctx);
  useProject.getState().applyCategoryEstimate({
    status, model: 'm', generatedAt: '2026-11-27', warnings: [], error: null, inputs: req,
    categories: ctx.categories.map((c) => ({ name: c.name, weight: 6, low: 4, high: 8, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 30, low: 20, high: 40 }, stopMultiplier: 1 })),
  }, estimateSignature(req));
}

describe('Design steps (header guidance and Continue to Scenario)', () => {
  it('a new project starts at the checkout counter, then zones (store type and demand are on Set Up Simulation)', () => {
    useProject.getState().newBlank();
    let p = designProgress(project());
    expect(p).toMatchObject({ storeType: false, zoneCount: 0, zones: false, demand: false, ready: false, next: 'layout' });

    useProject.getState().setRetailType('beauty');
    p = designProgress(project());
    expect(p.next).toBe('layout'); // the floor plan needs a checkout counter
    expect(p.checkout).toBe(false);

    placeObject('checkout', { x: 8, y: 8 });
    p = designProgress(project());
    expect(p.checkout).toBe(true);
    expect(p.next).toBe('zones');
    expect(p.zoneCount).toBe(0);

    addZoneRect({ x: 1, y: 1 }, { x: 4, y: 4 });
    p = designProgress(project());
    expect(p.next).toBe('zones'); // drawn, but only "Zone 1"
    expect(p.untoldZones.map((z) => z.id)).toEqual([project().floorPlan.zones[0].id]);

    patchZone(project().floorPlan.zones[0].id, { name: 'Skincare wall' });
    p = designProgress(project());
    expect(p.untoldZones).toEqual([]);
    expect(p.zones).toBe(true);
    expect(p).toMatchObject({ ready: true, next: null, demand: false });
  });

  it('the sample store: zones already named, so Design is ready; demand is checked later', () => {
    useProject.getState().loadSample();
    let p = designProgress(project());
    expect(p).toMatchObject({ storeType: true, zones: true, demand: false, ready: true, next: null });
    estimate();
    expect(designProgress(project()).demand).toBe(false); // estimated is not reviewed
    useProject.getState().confirmCategoryEstimate();
    p = designProgress(project());
    expect(p).toMatchObject({ demand: true, ready: true, next: null });
    // Continue to Scenario then ticks Design, by the same rule as before.
    useProject.getState().markDesignDone();
    expect(stageComplete(project()).editor).toBe(true);
  });

  it('ready agrees with the Design tick for a project that pressed Continue', () => {
    useProject.getState().loadSample();
    useProject.getState().markDesignDone();
    estimate();
    useProject.getState().confirmCategoryEstimate();
    expect(designProgress(project()).ready).toBe(stageComplete(project()).editor);
    // a new, unnamed zone turns Continue off again (as the old button did) and points back to naming it
    addZoneRect({ x: 20, y: 13 }, { x: 22, y: 15 });
    expect(designProgress(project()).ready).toBe(false);
    expect(designProgress(project()).next).toBe('zones');
    // naming it needs a fresh estimate, reviewed again on Set Up Simulation
    patchZone(project().floorPlan.zones.at(-1)!.id, { name: 'Gift wrap' });
    expect(designProgress(project()).demand).toBe(false);
    expect(stageComplete(project()).scenario).toBe(false);
  });
});

describe('zone demand states (estimated vs reviewed)', () => {
  it('waiting → estimated → your value → reviewed', () => {
    useProject.getState().loadSample();
    const first = () => project().context.categories[0];
    expect(demandState(first(), project().context)).toBe('waiting');
    estimate();
    expect(demandState(first(), project().context)).toBe('estimated');
    const cats = project().context.categories;
    useProject.getState().setCategories(cats.map((c, i) => (i === 0 ? { ...c, weight: 9, weightEdited: true } : c)), project().context.weightSource);
    expect(demandState(first(), project().context)).toBe('edited');
    expect(demandState(project().context.categories[1], project().context)).toBe('estimated');
    useProject.getState().confirmCategoryEstimate();
    expect(demandState(first(), project().context)).toBe('reviewed');
    expect(demandState(project().context.categories[1], project().context)).toBe('reviewed');
  });

  it('a placeholder (AI unavailable) is its own state until reviewed', () => {
    useProject.getState().loadSample();
    estimate('default-fallback');
    expect(demandState(project().context.categories[0], project().context)).toBe('placeholder');
  });
});

describe('which Design step opens first', () => {
  it('store type on a new project, then the empty floor plan, then zones, then demand', async () => {
    const { firstStep } = await import('../editor/DesignFlow');
    const base = { storeType: true, checkout: true, zoneCount: 2, untoldZones: [], zones: true, demand: false, ready: false, next: 'demand' as const };
    expect(firstStep({ ...base, storeType: false, next: 'storeType' }, 'todo')).toBe('storeType');
    expect(firstStep({ ...base, zoneCount: 0, zones: false, next: 'zones' }, 'todo')).toBe('layout');
    expect(firstStep({ ...base, zones: false, next: 'zones' }, 'warn')).toBe('zones'); // an unfinished plan is not forced
    expect(firstStep(base, 'done')).toBe('demand'); // the sample store
    expect(firstStep({ ...base, demand: true, ready: true, next: null }, 'done')).toBeNull();
    expect(firstStep({ ...base, checkout: false, next: 'layout' }, 'warn')).toBe('layout'); // no checkout counter yet
  });
});
