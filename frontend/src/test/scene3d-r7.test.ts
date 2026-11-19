import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { MOUSE, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { makeObject } from '../domain/sample';
import { clickSelect, DIM_LABEL_CLASS, FADE_MATS, hitCentreY, isoPose, ISO_FOV, orbitButtons, setWallFade, WALL_MAT, wallOpacity } from '../editor/Scene3D';
import { pathBand } from '../editor/Walkpath3D';
import { useEditor } from '../store/editorStore';

const ed = () => useEditor.getState();

describe('T2 window volume and 3D labels (D2, D3)', () => {
  it('the window hit/outline/halo box is centred on the frame, other kinds on the floor box', () => {
    expect(hitCentreY({ kind: 'window', height: 1.8 })).toBeCloseTo(0.9 + 0.9);
    expect(hitCentreY({ kind: 'gondola', height: 1.5 })).toBeCloseTo(0.75);
    expect(hitCentreY({ kind: 'door', height: 2.1 })).toBeCloseTo(1.05);
  });
  it('dimension labels are plain bold dark grey text at the same size: no background, border, pill or shadow', () => {
    expect(DIM_LABEL_CLASS).toMatch(/\btext-ink-2\b/);
    expect(DIM_LABEL_CLASS).toMatch(/\bfont-bold\b/);
    expect(DIM_LABEL_CLASS).toMatch(/text-\[11px\]/);
    expect(DIM_LABEL_CLASS).not.toMatch(/\b(bg-|rounded|shadow|border|ring|drop-shadow|px-|py-)/);
  });
});

describe('T3 Pan and the click rule (B1, G11)', () => {
  beforeEach(() => useEditor.setState({ tool: 'select', selection: { kind: 'object', ids: [] } }));
  it('Pan: left-drag pans, right orbits; other tools keep the default buttons', () => {
    expect(orbitButtons('pan')).toEqual({ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE });
    expect(orbitButtons('move')).toEqual({ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN });
    expect(orbitButtons('select')).toEqual({ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN });
  });
  it('the end of a drag never selects (walls too); a click does; Shift toggles', () => {
    clickSelect('object', 'w1', { delta: 5, shiftKey: false });
    expect(ed().selection.ids).toEqual([]);
    clickSelect('object', 'w1', { delta: 0, shiftKey: false });
    expect(ed().selection).toEqual({ kind: 'object', ids: ['w1'] });
    clickSelect('object', 'w2', { delta: 1, shiftKey: true });
    expect(ed().selection.ids).toEqual(['w1', 'w2']);
    clickSelect('object', 'w1', { delta: 0, shiftKey: true });
    expect(ed().selection.ids).toEqual(['w2']);
  });
  it('Pan never selects objects, zones or paths', () => {
    useEditor.setState({ tool: 'pan' });
    for (const k of ['object', 'zone', 'path'] as const) clickSelect(k, 'x', { delta: 0, shiftKey: false });
    expect(ed().selection).toEqual({ kind: 'object', ids: [] });
  });
});

describe('T4 true isometric preset (B2)', () => {
  const size = { width: 1100, height: 760 };
  const W = 20;
  const D = 15;
  const view = (ortho: boolean) => {
    const p = isoPose(W, D, size, ortho);
    const cam = ortho ? new OrthographicCamera(-size.width / 2, size.width / 2, size.height / 2, -size.height / 2, -300, 600) : new PerspectiveCamera(ISO_FOV, size.width / size.height, 0.1, 600);
    cam.position.set(...p.position);
    cam.zoom = p.zoom;
    cam.lookAt(...p.target);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const px = (x: number, y: number, z: number) => {
      const v = new Vector3(x, y, z).project(cam);
      return [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height];
    };
    return { p, px };
  };
  it('the camera sits along (1,1,1) from the plan centre: azimuth 45°, elevation 35.26°', () => {
    for (const ortho of [true, false]) {
      const { position, target } = isoPose(W, D, size, ortho);
      const d = new Vector3(...position).sub(new Vector3(...target));
      if (ortho) expect(target).toEqual([10, 0, 7.5]);
      else expect(d.dot(new Vector3(...target).sub(new Vector3(10, 0, 7.5)))).toBeCloseTo(0); // shifted in the screen plane only
      expect((Math.atan2(d.x, d.z) * 180) / Math.PI).toBeCloseTo(45, 1);
      expect((Math.asin(d.y / d.length()) * 180) / Math.PI).toBeCloseTo(35.264, 1);
    }
  });
  it('orthographic: edges in a W:D ratio, the centre in the middle, the room inside the canvas', () => {
    const { px } = view(true);
    const len = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const ratio = len(px(0, 0, 0), px(W, 0, 0)) / len(px(0, 0, 0), px(0, 0, D));
    expect(Math.abs(ratio / (W / D) - 1)).toBeLessThan(0.03);
    const c = px(W / 2, 0, D / 2);
    expect(Math.abs(c[0] / size.width - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(c[1] / size.height - 0.5)).toBeLessThan(0.02);
    for (const [x, y, z] of [[0, 0, 0], [W, 0, 0], [0, 0, D], [W, 0, D], [0, 3, 0], [W, 3, 0], [0, 3, D], [W, 3, D]]) {
      const [sx, sy] = px(x, y, z);
      expect(sx).toBeGreaterThan(0);
      expect(sx).toBeLessThan(size.width);
      expect(sy).toBeGreaterThan(0);
      expect(sy).toBeLessThan(size.height);
    }
    const [l, r] = [px(0, 0, D)[0], px(W, 0, 0)[0]]; // left and right corners: the room fills most of the width
    expect((r - l) / size.width).toBeGreaterThan(0.6);
  });
  it('perspective: the room (mean of its projected floor corners) is in the middle and the room fits', () => {
    const { px } = view(false);
    const fc = [px(0, 0, 0), px(W, 0, 0), px(0, 0, D), px(W, 0, D)];
    const c = [fc.reduce((s, q) => s + q[0], 0) / 4, fc.reduce((s, q) => s + q[1], 0) / 4];
    expect(Math.abs(c[0] / size.width - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(c[1] / size.height - 0.5)).toBeLessThan(0.02);
    for (const [x, y, z] of [[0, 0, 0], [W, 0, 0], [0, 0, D], [W, 0, D], [0, 3, 0], [W, 3, 0], [0, 3, D], [W, 3, D]]) {
      const [sx, sy] = px(x, y, z);
      expect(sx).toBeGreaterThan(0);
      expect(sx).toBeLessThan(size.width);
      expect(sy).toBeGreaterThan(0);
      expect(sy).toBeLessThan(size.height);
    }
  });
});

describe('T5 3D walkpath band (C2)', () => {
  it('the path width along its nodes, in the type colour at 10%, above the floor and under the line', () => {
    const b = pathBand({ mode: 'restricted', width: 1.6, nodes: [{ x: 1, y: 1 }, { x: 4, y: 1 }, { x: 4, y: 3 }] });
    expect(b.color).toBe('#d17a00');
    expect(b.opacity).toBe(0.1);
    expect(b.width).toBe(1.6);
    expect(b.strips.map((s) => s.len)).toEqual([3, 2]);
    expect(b.discs).toEqual([{ x: 1, y: 1 }, { x: 4, y: 1 }, { x: 4, y: 3 }]);
    expect(b.y).toBeGreaterThan(0.012); // over zone tints
    expect(b.y).toBeLessThan(0.05); // under the path line, and fixtures stand on the floor above it
    expect(pathBand({ mode: 'preferred', width: 2, nodes: [] }).color).toBe('#1f8a5b');
    expect(pathBand({ mode: 'blocked', width: 2, nodes: [] }).color).toBe('#c0392b');
  });
});

describe('T8 wall fade in ortho (B3, G8)', () => {
  const objs = [makeObject('gondola', 3, 3, { id: 'g' }), makeObject('wall', 0, 0, { id: 'w' }), makeObject('pillar', 5, 5, { id: 'p' }), makeObject('table', 8, 3, { id: 't' })];
  const sel = (...ids: string[]) => ({ kind: 'object' as const, ids });
  it('0.25 only in ortho with a fixture selected', () => {
    expect(wallOpacity('orthographic', sel('g'), objs)).toBe(0.25);
    expect(wallOpacity('orthographic', sel('w', 't'), objs)).toBe(0.25);
    expect(wallOpacity('orthographic', sel('w', 'p'), objs)).toBe(1);
    expect(wallOpacity('orthographic', sel(), objs)).toBe(1);
    expect(wallOpacity('orthographic', { kind: 'zone', ids: ['g'] }, objs)).toBe(1);
    expect(wallOpacity('perspective', sel('g'), objs)).toBe(1);
  });
  it('one shared material set: walls go to 0.25 and back, windows/doors scale their own opacity', () => {
    const base = FADE_MATS.map((m) => m.opacity);
    setWallFade(0.25);
    expect(WALL_MAT.opacity).toBe(0.25);
    expect(WALL_MAT.transparent).toBe(true);
    expect(WALL_MAT.depthWrite).toBe(false);
    FADE_MATS.forEach((m, i) => expect(m.opacity).toBeCloseTo(base[i] * 0.25));
    setWallFade(1);
    expect(WALL_MAT.opacity).toBe(1);
    expect(WALL_MAT.transparent).toBe(false);
    expect(WALL_MAT.depthWrite).toBe(true);
    FADE_MATS.forEach((m, i) => expect(m.opacity).toBeCloseTo(base[i]));
  });
});
