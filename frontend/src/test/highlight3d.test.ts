import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import type { ImportResult } from '../api/importApi';
import { planFromImport } from '../domain/importers';
import { haloArgs, outlineColor } from '../editor/Scene3D';
import { hoverTileFill, pathLineStyle } from '../editor/Walkpath3D';
import { useProject } from '../store/projectStore';
import A102 from './fixtures/A102.import.json';

const fp = () => useProject.getState().project.floorPlan;
beforeEach(() => useProject.getState().replaceFloorPlan(planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!));

describe('3D hovered tile (PLAN-6 T2, G3, G5)', () => {
  const free = { x: 1.25, y: 12.25 };
  const gondola = { x: 10.25, y: 5.25 };
  it('takes the current path type colour on a pickable tile', () => {
    expect(hoverTileFill(free, fp(), 'preferred')).toBe('#1f8a5b');
    expect(hoverTileFill(free, fp(), 'restricted')).toBe('#d17a00');
    expect(hoverTileFill(free, fp(), 'blocked')).toBe('#c0392b');
  });
  it('shows nothing on an unpickable tile or with no tile; a gondola tile is red in Blocked', () => {
    expect(hoverTileFill(gondola, fp(), 'preferred')).toBeNull();
    expect(hoverTileFill(gondola, fp(), 'blocked')).toBe('#c0392b');
    expect(hoverTileFill(null, fp(), 'blocked')).toBeNull();
  });
});

describe('3D path line (PLAN-6 T3, G4)', () => {
  it('always the path type colour; selected is wider', () => {
    expect(pathLineStyle('restricted', true)).toEqual({ color: '#d17a00', lineWidth: 5 });
    expect(pathLineStyle('restricted', false)).toEqual({ color: '#d17a00', lineWidth: 3 });
    expect(pathLineStyle('preferred', false)).toEqual({ color: '#1f8a5b', lineWidth: 3 });
  });
});

describe('3D object highlight (PLAN-6 T5)', () => {
  it('invalid wins, then selected or hovered is green, else none', () => {
    expect(outlineColor(true, true, true)).toBe('#c0392b');
    expect(outlineColor(false, false, true)).toBe('#c0392b');
    expect(outlineColor(true, false, false)).toBe('#547a65');
    expect(outlineColor(false, true, false)).toBe('#547a65');
    expect(outlineColor(false, false, false)).toBeNull();
  });
  it('the halo box is 4 cm larger on every side', () => {
    const [w, h, d] = haloArgs(1, 2, 0.5);
    expect(w).toBeCloseTo(1.08);
    expect(h).toBeCloseTo(2.08);
    expect(d).toBeCloseTo(0.58);
  });
});
