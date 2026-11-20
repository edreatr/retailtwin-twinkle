import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { PreviewSection as FixturePreview, previewFraming } from '../editor/FixturePreview';

describe('FixturePreview (T10, D5)', () => {
  it('null hides the card but keeps its one canvas mounted (no WebGL context churn on select/deselect)', () => {
    type El = { type: (p: unknown) => El; props: { hidden?: boolean; o?: unknown } };
    const el = FixturePreview({ o: null }) as unknown as El;
    expect(el.props.o).toBeNull();
    expect(el.type(el.props).props.hidden).toBe(true);
    const shown = FixturePreview({ o: { kind: 'gondola', width: 2.4, depth: 0.9, height: 1.5, rotation: 0 } }) as unknown as El;
    expect(shown.type(shown.props).props.hidden).toBe(false);
  });
  it('a fixed 3/4 angle, aimed at the item', () => {
    for (const [w, d, h] of [[2.4, 0.9, 1.5], [1.2, 0.6, 1.2], [0.4, 0.4, 2.2]]) {
      const f = previewFraming(w, d, h);
      // round 8 (decision 2): aimed on the item's vertical axis a little below mid-height so the 3/4 view sits centred in the section (C2)
      expect([f.target[0], f.target[2]]).toEqual([0, 0]);
      expect(f.target[1]).toBeGreaterThan(0.4 * h);
      expect(f.target[1]).toBeLessThanOrEqual(h / 2);
      const v = f.position.map((p, i) => p - f.target[i]);
      // round 8 (decision 2): the sphere-in-vertical-fov fit is replaced by the box-corner fit in round8Preview.test.ts (C2)
      // 3/4: from the front-right and above
      expect(v[0]).toBeGreaterThan(0);
      expect(v[1]).toBeGreaterThan(0);
      expect(v[2]).toBeGreaterThan(0);
    }
  });
  it('the same angle for every size (scale only)', () => {
    const a = previewFraming(2.4, 0.9, 1.5);
    const b = previewFraming(1.2, 0.45, 0.75);
    const dir = (f: typeof a) => { const v = f.position.map((p, i) => p - f.target[i]); const n = Math.hypot(...v); return v.map((x) => x / n); };
    dir(a).forEach((x, i) => expect(x).toBeCloseTo(dir(b)[i]));
  });
});
