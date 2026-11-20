import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3 } from 'three';
import { dimLines, facingEdges, lineShown, LABEL_OFF } from '../editor/DimLabels3D';

const W = 20;
const D = 15;

describe('T2 facingEdges (B1)', () => {
  // iso camera direction rotated by the orbit angle about the plan centre (orbit 0 = the Iso preset, front-right)
  const cam = (deg: number) => {
    const a = ((45 + deg) * Math.PI) / 180;
    return new Vector3(W / 2 + 30 * Math.sin(a), 20, D / 2 + 30 * Math.cos(a));
  };
  it('picks the two plan edges nearer the camera at orbit 0/90/180/270', () => {
    expect(facingEdges(cam(0), W, D)).toEqual({ x: 'right', z: 'front' });
    expect(facingEdges(cam(90), W, D)).toEqual({ x: 'right', z: 'back' });
    expect(facingEdges(cam(180), W, D)).toEqual({ x: 'left', z: 'back' });
    expect(facingEdges(cam(270), W, D)).toEqual({ x: 'left', z: 'front' });
  });
});

describe('T2 dimension lines and labels (B2, G11)', () => {
  it('each label sits at its line midpoint, outside the plan and >= 0.5 m beyond its line, away from the room', () => {
    for (const e of [{ x: 'left', z: 'back' }, { x: 'right', z: 'front' }] as const) {
      const [w, d] = dimLines(W, D, e);
      expect(w.text).toBe('20.0 m');
      expect(d.text).toBe('15.0 m');
      // width line runs along x on the z edge
      expect(w.label[0]).toBeCloseTo(W / 2);
      const wz = w.a[2];
      expect(w.label[2] - wz).toBeCloseTo(e.z === 'back' ? -LABEL_OFF : LABEL_OFF);
      expect(e.z === 'back' ? w.label[2] < 0 : w.label[2] > D).toBe(true);
      expect(e.z === 'back' ? wz < 0 : wz > D).toBe(true);
      // depth line runs along z on the x edge
      expect(d.label[2]).toBeCloseTo(D / 2);
      expect(d.label[0] - d.a[0]).toBeCloseTo(e.x === 'left' ? -LABEL_OFF : LABEL_OFF);
      expect(e.x === 'left' ? d.label[0] < 0 : d.label[0] > W).toBe(true);
      expect(LABEL_OFF).toBeGreaterThanOrEqual(0.5);
    }
  });
});

describe('T2 lineShown: hidden only when every sample is covered or off-screen (B3, G11)', () => {
  const camera = new PerspectiveCamera(42, 1.5, 0.1, 600);
  camera.position.set(W / 2, 6, D + 20);
  camera.lookAt(W / 2, 0, D / 2);
  camera.updateMatrixWorld();
  const [line] = dimLines(W, D, { x: 'right', z: 'front' });
  const a = new Vector3(...line.a);
  const b = new Vector3(...line.b);
  const box = (w: number, x: number) => {
    const m = new Mesh(new BoxGeometry(w, 20, 0.2), new MeshBasicMaterial());
    m.position.set(x, 0, D + 8);
    m.updateMatrixWorld();
    return m;
  };

  it('shown with nothing in the way', () => expect(lineShown(camera, a, b, [])).toBe(true));
  it('hidden when a wall covers the whole line', () => expect(lineShown(camera, a, b, [box(400, W / 2)])).toBe(false));
  it('still shown when only part of the line is covered', () => expect(lineShown(camera, a, b, [box(4, W / 2)])).toBe(true));
  it('an object behind the line does not hide it', () => {
    const m = box(400, W / 2);
    m.position.z = D / 2;
    m.updateMatrixWorld();
    expect(lineShown(camera, a, b, [m])).toBe(true);
  });
  it('hidden when the label itself would draw over a wall, even if an end of its line shows (B4, decision 1)', () => {
    // the camera looks along the side line: its near end shows, its midpoint label sits behind the side wall
    const c = new PerspectiveCamera(42, 1.5, 0.1, 600);
    c.position.set(W / 2 + 0.01, 12, D + 25);
    c.lookAt(W / 2, 0, D / 2);
    c.updateMatrixWorld();
    const [, side] = dimLines(W, D, { x: 'right', z: 'front' });
    const wall = new Mesh(new BoxGeometry(0.2, 3.2, D), new MeshBasicMaterial());
    wall.position.set(W, 1.6, D / 2);
    wall.updateMatrixWorld();
    const [sa, sb, lab] = [side.a, side.b, side.label].map((v) => new Vector3(...v));
    expect(lineShown(c, sa, sb, [wall])).toBe(true);
    expect(lineShown(c, sa, sb, [wall], { at: lab, half: [0, 0] })).toBe(false);
  });
  it("hidden when the label's text box (not just its anchor) would overlap a wall in front of it", () => {
    const lab = new Vector3(...line.label);
    const low = new Mesh(new BoxGeometry(400, 2, 0.2), new MeshBasicMaterial()); // top 1.0 m: just under the anchor's ray (~1.09 m there)
    low.position.set(W / 2, 0, D + 5);
    low.updateMatrixWorld();
    expect(lineShown(camera, a, b, [low], { at: lab, half: [0, 0] })).toBe(true);
    expect(lineShown(camera, a, b, [low], { at: lab, half: [0.05, 0.05] })).toBe(false);
  });
  it('hidden when the line is off-screen (panned away)', () => {
    const c = camera.clone();
    c.lookAt(W / 2 + 200, 0, D / 2);
    c.updateMatrixWorld();
    expect(lineShown(c, a, b, [])).toBe(false);
  });
});
