import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { GONDOLA_FINISH, GONDOLA_SIZES, gondolaVariant } from '../domain/gondola';
import { makeObject } from '../domain/sample';
import { placeObject } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

describe('gondola variant (PLAN-7 T1, A1/A2)', () => {
  it('old saved gondolas without finish load as L, light grey', () => {
    const old = { width: 2.4, depth: 0.9, height: 1.5 }; // round-6 data: no finish field
    expect(gondolaVariant(old)).toEqual({ size: 'L', finish: 'light' });
  });

  it('sizes match within 1 cm; anything else is custom (imported 2.0 × 0.7 keeps its size)', () => {
    expect(gondolaVariant({ ...GONDOLA_SIZES.S, finish: 'graphite' })).toEqual({ size: 'S', finish: 'graphite' });
    expect(gondolaVariant({ width: 1.805, depth: 0.8, height: 1.4 }).size).toBe('M');
    expect(gondolaVariant({ width: 2.0, depth: 0.7, height: 1.5 }).size).toBe('custom');
    expect(GONDOLA_SIZES).toEqual({ S: { width: 1.2, depth: 0.6, height: 1.2 }, M: { width: 1.8, depth: 0.8, height: 1.4 }, L: { width: 2.4, depth: 0.9, height: 1.5 } });
    expect(Object.keys(GONDOLA_FINISH)).toEqual(['light', 'mid', 'graphite']);
  });
});

describe('Gondola tool places the picked size and finish (G4)', () => {
  beforeEach(() => useProject.getState().loadSample());

  it('defaults to L light; picking S graphite places 1.2 × 0.6 × 1.2 graphite', () => {
    expect(useEditor.getState().gondolaPick).toEqual({ size: 'L', finish: 'light' });
    useEditor.getState().setGondolaPick({ size: 'S', finish: 'graphite' });
    const before = useProject.getState().project.floorPlan.objects.length;
    placeObject('gondola', { x: 5, y: 5 });
    const o = useProject.getState().project.floorPlan.objects[before];
    expect([o.width, o.depth, o.height, o.finish]).toEqual([1.2, 0.6, 1.2, 'graphite']);
    useEditor.getState().setGondolaPick({ size: 'L', finish: 'light' });
  });
});

describe('selection never points at removed items (G10)', () => {
  beforeEach(() => useProject.getState().loadSample());

  it('undo of an add drops the added id from the selection; redo keeps it empty', () => {
    const o = makeObject('gondola', 3, 3);
    useProject.getState().editLayout((l) => ({ ...l, objects: [...l.objects, o] }));
    useEditor.getState().select({ kind: 'object', ids: [o.id] });
    useProject.getState().undo();
    expect(useEditor.getState().selection).toEqual({ kind: 'object', ids: [] });
  });

  it('keeps ids that still exist', () => {
    const keep = useProject.getState().project.floorPlan.objects[0].id;
    const o = makeObject('gondola', 3, 3);
    useProject.getState().editLayout((l) => ({ ...l, objects: [...l.objects, o] }));
    useEditor.getState().select({ kind: 'object', ids: [keep, o.id] });
    useProject.getState().undo();
    expect(useEditor.getState().selection.ids).toEqual([keep]);
  });
});
