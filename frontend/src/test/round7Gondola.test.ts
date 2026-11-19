import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GONDOLA_FINISH, GONDOLA_RAIL, GONDOLA_SIZES } from '../domain/gondola';
import { gondolaGeometries, gondolaMaterials, gondolaParts, type GondolaPart } from '../editor/GondolaModel';
import { GondolaOptions } from '../editor/GondolaOptions';
import { drawGondola2d } from '../editor/gondola2d';
import { PPM } from '../editor/viewTransform';

const key = (p: GondolaPart) => [p.kind, ...p.pos, ...p.size].map((v) => (typeof v === 'number' ? (Math.round(v * 1e6) / 1e6 || 0).toFixed(6) : v)).join('|');

describe('oval gondola parts (T9, D4/G2/G5)', () => {
  for (const [name, s] of Object.entries(GONDOLA_SIZES)) {
    const parts = gondolaParts(s.width, s.depth, s.height);
    it(`${name}: mirrored across local z gives the same part set (double-sided, symmetric about the spine)`, () => {
      const mirrored = parts.map((p) => ({ ...p, pos: [p.pos[0], p.pos[1], -p.pos[2]] as [number, number, number] }));
      expect(mirrored.map(key).sort()).toEqual(parts.map(key).sort());
    });
    it(`${name}: fits W×D×H`, () => {
      for (const p of parts) {
        expect(Math.abs(p.pos[0]) + p.size[0] / 2).toBeLessThanOrEqual(s.width / 2 + 1e-9);
        expect(Math.abs(p.pos[2]) + p.size[2] / 2).toBeLessThanOrEqual(s.depth / 2 + 1e-9);
        expect(p.pos[1] - p.size[1] / 2).toBeGreaterThanOrEqual(-1e-9);
        expect(p.pos[1] + p.size[1] / 2).toBeLessThanOrEqual(s.height + 1e-9);
      }
    });
    it(`${name}: 3 oval shelves of increasing size upward, each railed, products on both faces, none on the base`, () => {
      const shelves = parts.filter((p) => p.kind === 'shelf').sort((a, b) => a.pos[1] - b.pos[1]);
      expect(shelves).toHaveLength(3);
      expect(shelves[0].size[0]).toBeLessThan(shelves[1].size[0]);
      expect(shelves[1].size[0]).toBeLessThan(shelves[2].size[0]);
      expect(parts.filter((p) => p.kind === 'rail')).toHaveLength(3);
      const products = parts.filter((p) => p.kind === 'product');
      for (const sh of shelves) {
        const on = products.filter((p) => Math.abs(p.pos[1] - p.size[1] / 2 - (sh.pos[1] + sh.size[1] / 2)) < 1e-9);
        expect(on.some((p) => p.pos[2] > 0) && on.some((p) => p.pos[2] < 0)).toBe(true);
      }
      const base = parts.find((p) => p.kind === 'base')!;
      for (const p of products) expect(p.pos[1] - p.size[1] / 2).toBeGreaterThan(base.size[1]);
      // the top products sit below H
      expect(Math.max(...products.map((p) => p.pos[1] + p.size[1] / 2))).toBeLessThan(s.height);
    });
    it(`${name}: two flat doors per face, fluting on both rounded ends, a centre back panel`, () => {
      const doors = parts.filter((p) => p.kind === 'door');
      expect(doors.filter((p) => p.pos[2] > 0)).toHaveLength(2);
      expect(doors.filter((p) => p.pos[2] < 0)).toHaveLength(2);
      const flutes = parts.filter((p) => p.kind === 'flute');
      expect(flutes.filter((p) => p.pos[0] > 0).length).toBeGreaterThan(4);
      expect(flutes.filter((p) => p.pos[0] < 0).length).toBe(flutes.filter((p) => p.pos[0] > 0).length);
      const panel = parts.filter((p) => p.kind === 'panel');
      expect(panel).toHaveLength(1);
      expect(panel[0].pos[2]).toBe(0);
    });
  }
});

describe('gondola performance (T9, E3)', () => {
  it('geometries are memoised per W/D/H and merged to ≤ 12 draw calls', () => {
    const a = gondolaGeometries(2.4, 0.9, 1.5);
    expect(gondolaGeometries(2.4, 0.9, 1.5)).toBe(a);
    expect(gondolaGeometries(1.2, 0.6, 1.2)).not.toBe(a);
    expect(Object.keys(a).length).toBeLessThanOrEqual(12);
  });
  it('materials are shared per finish and use the G1 colours', () => {
    const m = gondolaMaterials('graphite');
    expect(gondolaMaterials('graphite')).toBe(m);
    expect('#' + m.body.color.getHexString()).toBe(GONDOLA_FINISH.graphite.body);
    expect('#' + m.shelf.color.getHexString()).toBe(GONDOLA_FINISH.graphite.shelf);
    expect('#' + m.rail.color.getHexString()).toBe(GONDOLA_RAIL);
    expect(gondolaMaterials('light').rail).toBe(m.rail);
  });
});

describe('GondolaOptions (T9)', () => {
  const html = (size: 'S' | 'M' | 'L' | 'custom') => renderToStaticMarkup(createElement(GondolaOptions, { value: { size, finish: 'mid' }, onChange: () => {} }));
  it('S/M/L with the current one pressed, and three labelled finish swatches', () => {
    const h = html('M');
    for (const s of ['>S<', '>M<', '>L<', 'Light grey', 'Mid grey', 'Graphite']) expect(h).toContain(s);
    expect(h).not.toContain('Custom');
    expect(h.match(/aria-pressed="true"/g)).toHaveLength(2); // M and Mid grey
  });
  it('shows Custom only when the size is custom', () => {
    expect(html('custom')).toContain('Custom');
  });
});

describe('drawGondola2d (T9)', () => {
  it('draws a pill (two semicircular ends) plus a centre spine', () => {
    const calls: [string, ...number[]][] = [];
    const rec = (n: string) => (...a: number[]) => void calls.push([n, ...a]);
    const ctx = { beginPath: rec('beginPath'), moveTo: rec('moveTo'), lineTo: rec('lineTo'), arc: rec('arc'), closePath: rec('closePath'), stroke: rec('stroke'), fillStrokeShape: rec('fill'), setAttr: () => {} };
    const shape = { getAbsoluteScale: () => ({ x: 1, y: 1 }) };
    drawGondola2d(ctx as never, shape as never, { width: 2.4, depth: 0.9 }, { fill: '#cfd5de', stroke: '#8a93a1' });
    const arcs = calls.filter((c) => c[0] === 'arc');
    expect(arcs).toHaveLength(2);
    for (const a of arcs) expect(a[3]).toBeCloseTo((0.9 * PPM) / 2);
    expect(calls.some((c) => c[0] === 'fill')).toBe(true);
    // spine along the long axis at mid-depth
    const spine = calls.filter((c) => (c[0] === 'moveTo' || c[0] === 'lineTo') && Math.abs(c[2] - (0.9 * PPM) / 2) < 1e-9);
    expect(spine.length).toBeGreaterThanOrEqual(2);
  });
});
