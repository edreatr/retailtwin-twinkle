import { describe, expect, it } from 'vitest';
import { createScenario } from '../domain/missions';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { Category, FloorPlan, FloorPlanObject, Scenario } from '../domain/types';
import { createSimulation, PERSONAL_SPACE, type AgentSnapshot, type SimulationInput } from '../sim/engine';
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

const gondolas = () => [makeObject('gondola', 3.3, 2.6), makeObject('gondola', 10, 2.6), makeObject('gondola', 16.7, 2.6), makeObject('gondola', 3.3, 7.8)];

const CATS: Category[] = [
  { id: 'a', name: 'A', color: '#111', weight: 40 },
  { id: 'b', name: 'B', color: '#222', weight: 30 },
  { id: 'c', name: 'C', color: '#333', weight: 20 },
  { id: 'd', name: 'D', color: '#444', weight: 10 },
];

function scenario(hours: number, arrivals: number): Scenario {
  const s = createScenario('normal', 1);
  return { ...s, id: 'scn-move', duration: { kind: 'custom', hours }, crowd: { level: 'custom', arrivalsPerHour: arrivals }, maxConcurrent: 200, seed: 11 };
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

describe('browsing', () => {
  it(`browsing shoppers never stand closer than ${PERSONAL_SPACE} m while free spots remain`, () => {
    let closest = Infinity;
    let browsingSamples = 0;
    watch({ floorPlan: room(gondolas()), categories: CATS, scenario: scenario(1, 120) }, (agents) => {
      const b = agents.filter((a) => a.status === 'browsing');
      browsingSamples += b.length;
      for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) closest = Math.min(closest, Math.hypot(b[i].x - b[j].x, b[i].y - b[j].y));
    });
    expect(browsingSamples).toBeGreaterThan(5000);
    expect(closest).toBeGreaterThanOrEqual(PERSONAL_SPACE - 1e-9);
  });

  it('shoppers browse from many different places along the fixtures, not one spot per category', () => {
    const places = new Map<number, Set<string>>();
    watch({ floorPlan: room(gondolas()), categories: CATS, scenario: scenario(1, 120) }, (agents) => {
      for (const a of agents) {
        if (a.status !== 'browsing') continue;
        if (!places.has(a.target)) places.set(a.target, new Set());
        places.get(a.target)!.add(`${a.x.toFixed(2)},${a.y.toFixed(2)}`);
      }
    });
    for (let ci = 0; ci < CATS.length; ci++) expect(places.get(ci)?.size ?? 0, CATS[ci].id).toBeGreaterThanOrEqual(8);
  });

  it('some visits move along the shelf to a second stop in the same category', () => {
    const last = new Map<number, AgentSnapshot>();
    let moves = 0;
    watch({ floorPlan: room(gondolas()), categories: CATS, scenario: scenario(1, 120) }, (agents) => {
      for (const a of agents) {
        const p = last.get(a.id);
        if (p && p.status === 'browsing' && a.status === 'moving' && a.target === p.target) moves++;
        last.set(a.id, a);
      }
    });
    expect(moves).toBeGreaterThan(20);
  });
});

describe('walking', () => {
  it('separation reduces how often walkers overlap in a busy store', () => {
    const p = buildSampleProject();
    const s = { ...p.scenarios[0], duration: { kind: 'custom' as const, hours: 1 }, crowd: { level: 'custom' as const, arrivalsPerHour: 300 } };
    const rate = (separation: boolean) => {
      let walkers = 0;
      let close = 0;
      watch({ floorPlan: p.floorPlan, categories: p.context.categories, scenario: s, separation }, (agents) => {
        const w = agents.filter((a) => a.status === 'moving' || a.status === 'exiting');
        walkers += w.length;
        for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) if (Math.hypot(w[i].x - w[j].x, w[i].y - w[j].y) < 0.4) close++;
      });
      return close / walkers;
    };
    expect(rate(true)).toBeLessThan(rate(false));
  });

  it('shoppers do not all walk at the same pace', () => {
    const p = buildSampleProject();
    const s = { ...p.scenarios[0], duration: { kind: 'custom' as const, hours: 0.5 }, missionMix: { quick: 100, considered: 0, exploratory: 0, social: 0 } };
    const r = (() => {
      const sim = createSimulation({ floorPlan: p.floorPlan, categories: p.context.categories, scenario: s });
      sim.runToEnd();
      return sim.result();
    })();
    expect(r.meta.params.constants.SPEED_SPREAD).toBeGreaterThan(0);
    expect(r.counts.finished).toBe(r.counts.entered);
  });
});
