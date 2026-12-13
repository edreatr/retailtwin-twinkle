import { describe, expect, it } from 'vitest';
import { makeObject } from '../domain/sample';
import { besideFace, buildFixtureIndex } from '../sim/fixtures';
import { buildSimGrid, cellCentre } from '../sim/grid';
import { createSimulation } from '../sim/engine';
import { buildTargets } from '../sim/targets';
import { room, roomGondolas, roomScenario, ROOM_CATS } from './simFixtures';

/** Position of p in the fixture's own frame (x along its width, y along its depth). */
const local = (p: { x: number; y: number }, o: { x: number; y: number; rotation: number }) => {
  const r = (-o.rotation * Math.PI) / 180;
  const dx = p.x - o.x, dy = p.y - o.y;
  return { lx: dx * Math.cos(r) - dy * Math.sin(r), ly: dx * Math.sin(r) + dy * Math.cos(r) };
};

describe('shoppers stand beside fixture faces', () => {
  it('gondolas and shelves: long faces only, never the ends or corners; tables: every side but no corners', () => {
    const g0 = makeObject('gondola', 3.3, 7.5, { width: 2.4 }); // zone d
    const g90 = makeObject('gondola', 16.5, 2.8, { width: 2.4, rotation: 90 }); // zone c
    const tbl = makeObject('table', 6, 10, { width: 1.6, depth: 1.6 });
    expect(besideFace({ x: 3.3, y: 7.5 + g0.depth / 2 + 0.3 }, g0)).toBe(true); // in front of a long face
    expect(besideFace({ x: 3.3 + 1.2 + 0.3, y: 7.5 }, g0)).toBe(false); // off the end
    expect(besideFace({ x: 3.3 + 1.2 + 0.3, y: 7.5 + g0.depth / 2 + 0.3 }, g0)).toBe(false); // corner
    expect(besideFace({ x: 16.5 + g90.depth / 2 + 0.3, y: 2.8 }, g90)).toBe(true); // rotated: its long face runs north-south
    expect(besideFace({ x: 6 + 0.8 + 0.3, y: 10 }, tbl)).toBe(true); // a table's side
    expect(besideFace({ x: 6 + 0.8 + 0.3, y: 10 + 0.8 + 0.3 }, tbl)).toBe(false); // a table's corner

    const fp = room([g0, g90]);
    const grid = buildSimGrid(fp, 0.25, 0.25);
    const fx = buildFixtureIndex(fp, grid, ROOM_CATS, buildTargets(fp, grid).entranceCells);
    for (const o of [g0, g90]) {
      const f = fx.fixtures.find((x) => x.id === o.id)!;
      expect(f, o.id).toBeDefined();
      expect(f.spots.length).toBeGreaterThan(4);
      // Both long faces get spots (a gondola is browsed from either side).
      expect(new Set(f.spots.map((c) => Math.sign(local(cellCentre(grid, c), o).ly))).size).toBe(2);
      for (const c of f.spots) {
        const { lx, ly } = local(cellCentre(grid, c), o);
        expect(Math.abs(lx)).toBeLessThan(o.width / 2); // within the gondola's length: not at an end
        expect(Math.abs(ly)).toBeGreaterThan(o.depth / 2); // beside a long face
      }
    }
  });

  it('in a run, browsing time is spent beside the faces, not at gondola ends', () => {
    const gs = roomGondolas();
    const fp = room(gs);
    const s = createSimulation({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(2, 150, 5), checkoutRate: 0 });
    s.runToEnd();
    const r = s.result();
    const { cols, cell } = r.grids;
    let ends = 0, total = 0;
    r.grids.dwell.forEach((v, i) => {
      if (!v) return;
      total += v;
      const p = { x: ((i % cols) + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell };
      for (const o of gs) {
        const { lx, ly } = local(p, o);
        if (Math.abs(lx) > o.width / 2 + 0.25 && Math.abs(lx) < o.width / 2 + 0.9 && Math.abs(ly) < o.depth / 2 + 0.9) ends += v;
      }
    });
    expect(total).toBeGreaterThan(0);
    expect(ends / total).toBeLessThan(0.05); // almost no browsing time off the ends of the gondolas
  });
});

describe('reachability without walking maps', () => {
  it('fields: false finds the same fronts and spots as the full index, without the per-fixture maps', () => {
    const fp = room([makeObject('gondola', 3.3, 7.5, { width: 2.4 }), makeObject('gondola', 16.5, 2.8, { width: 2.4, rotation: 90 })]);
    const grid = buildSimGrid(fp, 0.25, 0.25);
    const ent = buildTargets(fp, grid).entranceCells;
    const full = buildFixtureIndex(fp, grid, ROOM_CATS, ent);
    const quick = buildFixtureIndex(fp, grid, ROOM_CATS, ent, { fields: false });
    expect(quick.fixtures.map((f) => [f.id, f.front, f.spots])).toEqual(full.fixtures.map((f) => [f.id, f.front, f.spots]));
    expect(quick.fixtures.every((f) => f.cost.length === 0 && f.metres.length === 0)).toBe(true);
    expect(quick.categoryMetres).toEqual([]);
  });
});
