import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { DRAG_DISTANCE, measureLabelProps, toolCaps } from '../editor/Canvas2D';

describe('2D Pan, drag distance and Measure label', () => {
  it('Pan drags the stage and edits nothing; Move/Select edit', () => {
    expect(toolCaps('pan')).toEqual({ stageDrag: true, edit: false });
    expect(toolCaps('move')).toEqual({ stageDrag: true, edit: true });
    expect(toolCaps('select')).toEqual({ stageDrag: true, edit: true });
    expect(toolCaps('wall')).toEqual({ stageDrag: false, edit: false });
  });
  it('drag starts after 3 px', () => expect(DRAG_DISTANCE).toBe(3));
  it('Measure label: plain bold #4a4f57 text, same text and place', () => {
    const p = measureLabelProps({ a: { x: 0, y: 0 }, b: { x: 3, y: 4 } }, 0.5, 11);
    expect(p).toMatchObject({ text: '5.00 m', fill: '#4a4f57', fontStyle: 'bold' });
    expect(p.x).toBeCloseTo(1.5 * 50 + 10 * 0.5 + 0, 6);
    expect(p).not.toHaveProperty('stroke');
    expect(p).not.toHaveProperty('shadowColor');
  });
});
