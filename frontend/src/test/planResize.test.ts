import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { useProject } from '../store/projectStore';

describe('resizePlan (option B: outline only)', () => {
  it('is one undoable step and leaves the walls alone', () => {
    const st = () => useProject.getState();
    st().loadSample();
    const walls = () => st().project.floorPlan.objects.filter((o) => o.kind === 'wall');
    const before = structuredClone(walls());
    expect(before.length).toBeGreaterThan(0);
    const pastLen = st().past.length;

    st().resizePlan(30, 20);
    expect(st().project.floorPlan.widthM).toBe(30);
    expect(st().project.floorPlan.depthM).toBe(20);
    expect(st().past.length).toBe(pastLen + 1);
    expect(walls()).toEqual(before);

    st().undo();
    expect(st().project.floorPlan.widthM).toBe(24);
    expect(st().project.floorPlan.depthM).toBe(16);
    expect(st().past.length).toBe(pastLen);
    expect(walls()).toEqual(before);

    st().redo();
    expect(st().project.floorPlan.widthM).toBe(30);
    expect(st().project.floorPlan.depthM).toBe(20);
    expect(walls()).toEqual(before);

    st().undo();
    expect(st().project.floorPlan.widthM).toBe(24);
  });
  it('undo of an object edit after a resize keeps the new size', () => {
    const st = () => useProject.getState();
    st().loadSample();
    st().resizePlan(28, 18);
    const id = st().project.floorPlan.objects.find((o) => o.kind !== 'wall')!.id;
    st().editLayout((l) => ({ ...l, objects: l.objects.map((o) => (o.id === id ? { ...o, x: o.x + 1 } : o)) }));
    st().undo();
    expect(st().project.floorPlan.widthM).toBe(28);
    expect(st().project.floorPlan.depthM).toBe(18);
  });
});
