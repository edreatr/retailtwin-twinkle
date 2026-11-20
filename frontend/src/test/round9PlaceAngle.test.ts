import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { placement } from '../editor/actions';
import { makeObject } from '../domain/sample';
import type { FloorPlan } from '../domain/types';
import { useEditor } from '../store/editorStore';

// PLAN-9 contract: one store field read by placement(), reset on every tool change (decision 7).
const fp = { widthM: 20, depthM: 15, objects: [makeObject('wall', 10, 0, { width: 20, depth: 0.2, rotation: 0 })], zones: [], walkpaths: [] } as unknown as FloorPlan;

describe('round 9 place angle (shared store field)', () => {
  beforeEach(() => useEditor.getState().setTool('select'));
  it('defaults to 0 and resets on any tool change', () => {
    useEditor.getState().setTool('shelf');
    expect(useEditor.getState().placeRotation).toBe(0);
    useEditor.getState().setPlaceRotation(315);
    expect(useEditor.getState().placeRotation).toBe(315);
    useEditor.getState().setTool('gondola');
    expect(useEditor.getState().placeRotation).toBe(0);
  });
  it('placement() uses it for shelf, gondola and fixture only', () => {
    useEditor.getState().setTool('shelf');
    useEditor.getState().setPlaceRotation(45);
    for (const k of ['shelf', 'gondola', 'fixture'] as const) expect(placement(k, { x: 5, y: 5 }, fp, true).rotation).toBe(45);
    expect(placement('pillar', { x: 5, y: 5 }, fp, true).rotation).toBe(0);
    expect(placement('window', { x: 5, y: 0.1 }, fp, true).rotation).toBe(0); // the wall's rotation
  });
});
