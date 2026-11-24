import { describe, expect, it } from 'vitest';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { FloorPlan, FloorPlanObject } from '../domain/types';
import { createSimulation, type AgentSnapshot, type SimulationInput } from '../sim/engine';
import { buildSimGrid } from '../sim/grid';
import { lineOfSight, planRoute, walkableAt } from '../sim/path';
import { mulberry32 } from '../sim/rng';

// Room 20 × 12 m: entrance and exit in the south wall, one gondola per category zone (as in sim.test.ts).
const W = 20;
const D = 12;
const wall = (x: number, y: number, len: number, rotation: number) => makeObject('wall', x, y, { width: len, depth: 0.2, rotation });
const zone = (cat: string, x0: number, y0: number, x1: number, y1: number) => ({ id: `z-${cat}`, name: cat, categoryId: cat, x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0, depth: y1 - y0 });

function room(objects: FloorPlanObject[] = []): FloorPlan {
  return {
    id: 'fp-move', name: 'Movement room', widthM: W, depthM: D, wallHeight: 3,
    objects: [
      wall(W / 2, 0, W + 0.2, 0), wall(0, D / 2, D, 90), wall(W, D / 2, D, 90),
      wall(2.25, D, 4.5, 0), wall(10.15, D, 5.3, 0), wall(17.6, D, 4.8, 0),
      makeObject('entrance', 6, D, { width: 3 }), makeObject('exit', 14, D, { width: 2.4 }),
      ...objects,
    ],
    zones: [zone('a', 0.3, 0.3, 6.5, 5), zone('b', 6.8, 0.3, 13.2, 5), zone('c', 13.5, 0.3, 19.7, 5), zone('d', 0.3, 5.5, 6.5, 10)],
    walkpaths: [], underlay: null,
    source: { type: 'blank', fileName: null, status: 'confirmed', scaleConfirmed: true, notes: [] },
    layoutVersion: 1,
  };
}

/** Run to the end, calling `each` with the in-store shoppers after every step. */
function watch(input: SimulationInput, each: (agents: AgentSnapshot[]) => void) {
  const sim = createSimulation(input);
  while (!sim.done) {
    sim.step(1);
    each(sim.snapshot());
  }
  return sim;
}

describe('routes', () => {
  it('on open floor a route is one straight segment, as long as the straight-line distance', () => {
    const g = buildSimGrid(room(), 0.25, 0.2);
    const from = { x: 2.125, y: 6.125 };
    const goalCell = Math.floor(9.6 / 0.25) * g.cols + Math.floor(17.4 / 0.25);
    const route = planRoute(g, from, goalCell)!;
    expect(route).toHaveLength(1);
    const end = route[0];
    expect(Math.hypot(end.x - from.x, end.y - from.y)).toBeCloseTo(Math.hypot(17.375 - 2.125, 9.625 - 6.125), 6);
  });

  it('around an obstacle, every segment has a clear line of sight and the route bends only where needed', () => {
    const block = makeObject('gondola', 10, 6, { width: 6, depth: 2, rotation: 90 });
    const g = buildSimGrid(room([block]), 0.25, 0.2);
    const from = { x: 6.125, y: 6.125 };
    const goalCell = Math.floor(6 / 0.25) * g.cols + Math.floor(14 / 0.25);
    const route = planRoute(g, from, goalCell)!;
    expect(route.length).toBeGreaterThan(1);
    expect(route.length).toBeLessThanOrEqual(4);
    let prev = from;
    for (const p of route) {
      expect(lineOfSight(g, prev, p)).toBe(true);
      prev = p;
    }
  });

  it('a clear line of sight never crosses a blocked cell (2,000 random segments on the sample store)', () => {
    const p = buildSampleProject();
    const g = buildSimGrid(p.floorPlan, 0.25, 0.2);
    const rng = mulberry32(5);
    let clear = 0;
    for (let k = 0; k < 2000; k++) {
      const a = { x: rng() * p.floorPlan.widthM, y: rng() * p.floorPlan.depthM };
      const b = { x: a.x + (rng() - 0.5) * 8, y: a.y + (rng() - 0.5) * 8 };
      if (!walkableAt(g, a.x, a.y) || !lineOfSight(g, a, b)) continue;
      clear++;
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.01);
      for (let i = 0; i <= n; i++) expect(walkableAt(g, a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n)).toBe(true);
    }
    expect(clear).toBeGreaterThan(200);
  });
});

describe('walking', () => {
  it('personal space reduces overlaps in a busy store (walker pairs may brush past a little more)', () => {
    const p = buildSampleProject();
    const s = { ...p.scenarios[0], duration: { kind: 'custom' as const, hours: 1 }, crowd: { level: 'custom' as const, arrivalsPerHour: 300 } };
    const rate = (separation: boolean) => {
      let walkers = 0;
      let close = 0;
      let frames = 0;
      let withOverlap = 0;
      watch({ floorPlan: p.floorPlan, categories: p.context.categories, scenario: s, separation }, (agents) => {
        frames++;
        let any = false;
        for (let i = 0; i < agents.length; i++) for (let j = i + 1; j < agents.length; j++) if (Math.hypot(agents[i].x - agents[j].x, agents[i].y - agents[j].y) < 0.4) any = true;
        if (any) withOverlap++;
        const w = agents.filter((a) => a.status === 'moving' || a.status === 'exiting');
        walkers += w.length;
        for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) if (Math.hypot(w[i].x - w[j].x, w[i].y - w[j].y) < 0.4) close++;
      });
      return { any: withOverlap / frames, walkers: close / walkers };
    };
    const on = rate(true);
    const off = rate(false);
    expect(on.any).toBeLessThan(off.any * 0.75); // far fewer moments with anyone overlapping
    // Stepping round people browsing funnels walkers together a little in aisles: allowed, but kept small.
    expect(on.walkers).toBeLessThan(off.walkers * 2);
  });

  it('shoppers do not all walk at the same pace', () => {
    const p = buildSampleProject();
    const s = { ...p.scenarios[0], duration: { kind: 'custom' as const, hours: 0.5 }, missionMix: { quick: 100, considered: 0, exploratory: 0, social: 0 } };
    const r = (() => {
      const sim = createSimulation({ floorPlan: p.floorPlan, categories: p.context.categories, scenario: s });
      sim.runToEnd();
      return sim.result();
    })();
    expect(r.meta.params.model.global.speedSpread.value).toBeGreaterThan(0);
    expect(r.counts.finished).toBe(r.counts.entered);
  });
});
