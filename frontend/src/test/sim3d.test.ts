import { describe, expect, it } from 'vitest';
import { FIGURE, followPose, HeadingTracker, markerFor, nextShopper } from '../simulation/sim3dMath';

describe('3D simulation view helpers', () => {
  it('floor markers: amber ring on an unplanned stop, dark ring while browsing, none while walking', () => {
    expect(markerFor({ impulse: true, status: 'browsing' })).toBe('impulse');
    expect(markerFor({ impulse: true, status: 'moving' })).toBe('impulse');
    expect(markerFor({ impulse: false, status: 'browsing' })).toBe('browsing');
    expect(markerFor({ impulse: false, status: 'moving' })).toBe('none');
    expect(markerFor({ impulse: false, status: 'exiting' })).toBe('none');
  });

  it('heading follows movement, is smoothed, and holds while a shopper stands still', () => {
    const t = new HeadingTracker();
    t.update([{ id: 1, x: 5, y: 5 }]);
    expect(t.heading(1)).toEqual({ hx: 0, hy: -1 }); // new shoppers face into the store
    for (let i = 1; i <= 40; i++) t.update([{ id: 1, x: 5 + i * 0.1, y: 5 }]); // walking east
    const h = t.heading(1)!;
    expect(h.hx).toBeGreaterThan(0.99);
    expect(Math.hypot(h.hx, h.hy)).toBeCloseTo(1, 9);
    t.update([{ id: 1, x: 9, y: 5 }]); // standing still
    t.update([{ id: 1, x: 9, y: 5 }]);
    expect(t.heading(1)!.hx).toBeCloseTo(h.hx, 9);
    t.update([]); // left the store
    expect(t.heading(1)).toBeNull();
  });

  it('one step of smoothing turns the heading only part of the way (no snapping)', () => {
    const t = new HeadingTracker();
    t.update([{ id: 1, x: 0, y: 0 }]);
    t.update([{ id: 1, x: 1, y: 0 }]); // first move east, while facing north
    const h = t.heading(1)!;
    expect(h.hx).toBeGreaterThan(0);
    expect(h.hy).toBeLessThan(0);
  });

  it('the follow camera sits behind and above the shopper, looking ahead of them', () => {
    const p = followPose({ x: 10, y: 6 }, { hx: 1, hy: 0 });
    expect(p.position[0]).toBeLessThan(10); // behind (shopper walks towards +x)
    expect(p.position[1]).toBeGreaterThan(FIGURE.headY); // above head height
    expect(p.position[2]).toBe(6);
    expect(p.target[0]).toBeGreaterThan(10); // looking ahead
  });

  it('"next shopper" cycles through shoppers in id order and wraps around', () => {
    const a = [{ id: 7 }, { id: 3 }, { id: 12 }];
    expect(nextShopper(a, null)).toBe(3);
    expect(nextShopper(a, 3)).toBe(7);
    expect(nextShopper(a, 12)).toBe(3);
    expect(nextShopper(a, 9)).toBe(12); // a shopper who left: continue from their id
    expect(nextShopper([], 3)).toBeNull();
  });

  it('the 3D simulation view is read-only: it never touches editor selection or layout edits', () => {
    const src = import.meta.glob('../simulation/Sim3D.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const text = Object.values(src)[0];
    expect(text).toBeTruthy();
    for (const banned of ['useEditor', 'useProject', 'editLayout', 'useDrag3D', 'useZoneEdit3D', 'clickSelect']) expect(text, banned).not.toContain(banned);
    expect(text).toContain('return () => setWallFade(1)'); // the shared wall fade is restored for the editor
  });
});
