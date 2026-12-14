import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { useProject } from '../store/projectStore';

describe('honest progress ticks', () => {
  it('a tab is ticked only when its stage is really done', async () => {
    const { stageComplete } = await import('../domain/progress');
    useProject.getState().newBlank();
    let done = stageComplete(useProject.getState().project);
    expect(done.import).toBe(false); // a blank plan has nothing on it yet
    expect(done.editor).toBe(false);
    useProject.getState().loadSample();
    expect(stageComplete(useProject.getState().project).editor).toBe(false); // not until Continue to Scenario is pressed
    useProject.getState().markDesignDone();
    expect(stageComplete(useProject.getState().project).editor).toBe(true); // zone demand is now part of Set Up Simulation
    expect(stageComplete(useProject.getState().project).scenario).toBe(false); // …which waits for it to be checked
    const { categoriesRequest, estimateSignature } = await import('../domain/categoryEstimate');
    const ctx = useProject.getState().project.context;
    const req = categoriesRequest(ctx);
    useProject.getState().applyCategoryEstimate({
      status: 'ai-suggested', model: 'm', generatedAt: '2026-11-24', warnings: [], error: null, inputs: req,
      categories: ctx.categories.map((c) => ({ name: c.name, weight: 10, low: 5, high: 15, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 30, low: 20, high: 40 }, stopMultiplier: 1 })),
    }, estimateSignature(req));
    expect(stageComplete(useProject.getState().project).scenario).toBe(false); // estimated is not reviewed
    useProject.getState().confirmCategoryEstimate(); // "Confirm zone demand"
    done = stageComplete(useProject.getState().project);
    expect(done.editor).toBe(true);
    expect(done.scenario).toBe(true);
    expect(done.simulation).toBe(false); // no up-to-date result yet
    expect(stageComplete(useProject.getState().project, true).simulation).toBe(true);
    // a new zone needs the AI's estimate checked again, so the Set Up Simulation tick goes until then…
    const { addZoneRect, patchZone } = await import('../editor/actions');
    addZoneRect({ x: 20, y: 13 }, { x: 22, y: 15 });
    patchZone(useProject.getState().project.floorPlan.zones.at(-1)!.id, { name: 'Gift wrap' });
    expect(stageComplete(useProject.getState().project).scenario).toBe(false);
    // …a layout with no zone at all is not done, and an import starts over
    useProject.getState().replaceFloorPlan({ ...useProject.getState().project.floorPlan });
    expect(useProject.getState().project.designDone).toBe(false);
    useProject.getState().markDesignDone();
    useProject.getState().editLayout((l) => ({ ...l, zones: [] }));
    expect(stageComplete(useProject.getState().project).editor).toBe(false);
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
