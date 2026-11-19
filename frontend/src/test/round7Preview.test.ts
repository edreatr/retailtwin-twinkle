import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { FixturePreview, previewFraming } from '../editor/FixturePreview';

describe('FixturePreview (T10, D5)', () => {
  it('null hides the card but keeps its one canvas mounted (no WebGL context churn on select/deselect)', () => {
    type El = { type: (p: unknown) => El; props: { hidden?: boolean; o?: unknown } };
    const el = FixturePreview({ o: null }) as unknown as El;
    expect(el.props.o).toBeNull();
    expect(el.type(el.props).props.hidden).toBe(true);
    const shown = FixturePreview({ o: { kind: 'gondola', width: 2.4, depth: 0.9, height: 1.5, rotation: 0 } }) as unknown as El;
    expect(shown.type(shown.props).props.hidden).toBe(false);
  });
  it('frames the whole item at a fixed 3/4 angle, centred on its middle', () => {
    for (const [w, d, h] of [[2.4, 0.9, 1.5], [1.2, 0.6, 1.2], [0.4, 0.4, 2.2]]) {
      const f = previewFraming(w, d, h);
      expect(f.target).toEqual([0, h / 2, 0]);
      const v = f.position.map((p, i) => p - f.target[i]);
      const dist = Math.hypot(...v);
      const r = Math.hypot(w, d, h) / 2;
      // bounding sphere fits inside the vertical fov
      expect(r / dist).toBeLessThanOrEqual(Math.sin(((f.fov / 2) * Math.PI) / 180) + 1e-9);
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
