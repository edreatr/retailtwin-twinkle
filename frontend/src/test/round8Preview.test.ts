import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { GONDOLA_SIZES } from '../domain/gondola';
import { PREVIEW_H, PreviewSection, previewFraming, previewOutline } from '../editor/FixturePreview';

/** NDC x/y of the gondola's outline points (rotated like the preview group) through the framing's perspective camera. */
function ndc(w: number, d: number, h: number, aspect: number, rotation = 0) {
  const f = previewFraming(w, d, h, { aspect, kind: 'gondola', rotation });
  const v = f.position.map((p, i) => p - f.target[i]);
  const n = Math.hypot(...v);
  const back = v.map((x) => x / n); // camera looks along -back
  const right = [back[2], 0, -back[0]].map((x, _, a) => x / Math.hypot(a[0], a[2]));
  const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const t = Math.tan(((f.fov / 2) * Math.PI) / 180);
  const th = (-rotation * Math.PI) / 180;
  return previewOutline('gondola', w, d, h).map(([x, y, z]): [number, number] => {
    const c = [x * Math.cos(th) + z * Math.sin(th) - f.target[0], y - f.target[1], -x * Math.sin(th) + z * Math.cos(th) - f.target[2]];
    const dot = (a: number[]) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
    const depth = n - dot(back);
    return [dot(right) / (depth * t * aspect), dot(up) / (depth * t)];
  });
}

describe('PreviewSection (T3, R2 C1–C3)', () => {
  it('C1/C3: a full-width 160 px section with no card (no border, background box or inset), one canvas kept mounted', () => {
    type El = { type: (p: unknown) => El; props: { hidden?: boolean; className?: string; style?: { height?: number } } };
    const shown = PreviewSection({ o: { kind: 'gondola', width: 2.4, depth: 0.9, height: 1.5, rotation: 0 } }) as unknown as El;
    const div = shown.type(shown.props);
    expect(div.props.hidden).toBe(false);
    expect(PREVIEW_H).toBe(160);
    expect(div.props.style?.height).toBe(160);
    expect(div.props.className).toContain('w-full');
    expect(div.props.className).not.toMatch(/border|bg-|rounded|mx-auto|w-\[/);
    const hidden = PreviewSection({ o: null }) as unknown as El;
    expect(hidden.type(hidden.props).props.hidden).toBe(true);
  });
  it('C2: S, M and L take 40–60% of the section width, centred, and fit its height, at any rotation', () => {
    const aspect = 288 / PREVIEW_H;
    for (const s of Object.values(GONDOLA_SIZES))
      for (const rot of [0, 90, 37]) {
        const p = ndc(s.width, s.depth, s.height, aspect, rot);
        const xs = p.map((q) => q[0]);
        const frac = (Math.max(...xs) - Math.min(...xs)) / 2;
        if (rot === 0) {
          expect(frac).toBeGreaterThanOrEqual(0.4);
          expect(frac).toBeLessThanOrEqual(0.6);
        }
        for (const [x, y] of p) {
          expect(Math.abs(x)).toBeLessThan(0.6 + 1e-9);
          expect(Math.abs(y)).toBeLessThan(0.95);
        }
        expect(Math.abs(Math.max(...xs) + Math.min(...xs)) / 2).toBeLessThan(0.1);
      }
  });
  it('the outline covers every gondola part and bounds the item box', () => {
    const pts = previewOutline('gondola', 2.4, 0.9, 1.5);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(1.5);
    expect(Math.min(...pts.map((p) => p[1]))).toBeCloseTo(0);
    for (const [x, , z] of pts) expect(Math.abs(x) <= 1.2 + 1e-9 && Math.abs(z) <= 0.45 + 1e-9).toBe(true);
    expect(previewOutline('shelf', 1, 0.5, 2)).toHaveLength(8);
  });
});
