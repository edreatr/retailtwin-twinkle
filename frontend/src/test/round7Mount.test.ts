import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { CATALOGUE } from '../domain/catalogue';
import { makeObject } from '../domain/sample';
import { previewItem } from '../editor/Inspector';

const pick = { size: 'S', finish: 'graphite' } as const;
const sh = makeObject('shelf', 1, 1, { id: 's' });
const wall = makeObject('wall', 2, 2, { id: 'w' });
const g = makeObject('gondola', 3, 3, { id: 'g' });
const objs = [sh, wall, g];
const sel = (ids: string[], kind: 'object' | 'zone' | 'path' = 'object') => ({ kind, ids });

describe('previewItem', () => {
  it('placing a gondola shows the picked size and finish', () => {
    expect(previewItem('gondola', sel([]), objs, pick)).toEqual({ kind: 'gondola', width: 1.2, depth: 0.6, height: 1.2, rotation: 0, finish: 'graphite' });
  });
  it('placing a shelf shows the catalogue item at rotation 0', () => {
    expect(previewItem('shelf', sel(['g']), objs, pick)).toMatchObject({ kind: 'shelf', width: CATALOGUE.shelf.width, rotation: 0 });
  });
  it('one selected shelf is passed straight from the store', () => {
    expect(previewItem('select', sel(['s']), objs, pick)).toBe(sh);
  });
  it('multi-selection, a wall, a zone and nothing give null', () => {
    expect(previewItem('select', sel(['s', 'g']), objs, pick)).toBeNull();
    expect(previewItem('select', sel(['w']), objs, pick)).toBeNull();
    expect(previewItem('select', sel(['s'], 'zone'), objs, pick)).toBeNull();
    expect(previewItem('select', sel([]), objs, pick)).toBeNull();
  });
});

