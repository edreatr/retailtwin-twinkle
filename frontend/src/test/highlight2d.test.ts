import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { drawHalo, objectLook, pathWidth2d } from '../editor/Canvas2D';

describe('2D highlight looks', () => {
  it('object: invalid wins, selected/hovered outline 3 px in the selection colour, else kind stroke', () => {
    expect(objectLook(true, true, true, '#111')).toEqual({ stroke: '#c0392b', strokeWidth: 3 });
    expect(objectLook(false, true, true, '#111')).toEqual({ stroke: '#c0392b', strokeWidth: 3 });
    expect(objectLook(true, false, false, '#111')).toEqual({ stroke: '#4f617f', strokeWidth: 3 });
    expect(objectLook(false, true, false, '#111')).toEqual({ stroke: '#4f617f', strokeWidth: 3 });
    expect(objectLook(false, false, true, '#111')).toEqual({ stroke: '#c0392b', strokeWidth: 2 });
    expect(objectLook(false, false, false, '#111')).toEqual({ stroke: '#111', strokeWidth: 1 });
  });
  it('path width 2 normal, 4 selected', () => {
    expect([pathWidth2d(false), pathWidth2d(true)]).toEqual([2, 4]);
  });
  it('halo adds one rotated rectangle per object and fills the one shape', () => {
    const calls: string[] = [];
    const ctx = { save: () => calls.push('save'), restore: () => calls.push('restore'), translate: () => calls.push('translate'), rotate: () => calls.push('rotate'), rect: () => calls.push('rect'), beginPath: () => {}, fillStrokeShape: () => calls.push('fill') };
    drawHalo(ctx as never, { fillStrokeShape: () => calls.push('fill') } as never, [{ x: 1, y: 1, width: 2, depth: 1, rotation: 30 }, { x: 3, y: 3, width: 1, depth: 1, rotation: 0 }] as never);
    expect(calls.filter((c) => c === 'rect').length).toBe(2);
    expect(calls.filter((c) => c === 'fill').length).toBe(1);
  });
});
