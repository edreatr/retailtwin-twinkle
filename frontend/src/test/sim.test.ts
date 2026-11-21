import { describe, expect, it } from 'vitest';
import { createScenario, MISSION_ORDER } from '../domain/missions';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { Category, FloorPlan, FloorPlanObject, Scenario, SimulationResult, Zone } from '../domain/types';
import { attractiveness } from '../sim/attractiveness';
import { softmaxPick, travelTerm, utility } from '../sim/choice';
import { createSimulation, DT, type Simulation } from '../sim/engine';
import { mulberry32 } from '../sim/rng';

// ---------------------------------------------------------------------------------------------------------------
// Test plan: 20 m × 12 m room, entrance (x 6) and exit (x 14) in the south wall, four category zones each with one
// gondola. Weights 40 / 30 / 20 / 10.
// ---------------------------------------------------------------------------------------------------------------
const W = 20;
const D = 12;

function wall(x: number, y: number, len: number, rotation: number): FloorPlanObject {
  return makeObject('wall', x, y, { width: len, depth: 0.2, rotation });
}

function zone(cat: string, x0: number, y0: number, x1: number, y1: number): Zone {
  return { id: `z-${cat}`, name: cat, categoryId: cat, x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0, depth: y1 - y0 };
}

function testPlan(opts: { extra?: FloorPlanObject[]; enclose?: boolean } = {}): FloorPlan {
  const objects: FloorPlanObject[] = [
    wall(W / 2, 0, W + 0.2, 0),
    wall(0, D / 2, D, 90),
    wall(W, D / 2, D, 90),
    wall(2.25, D, 4.5, 0),
    wall(10.15, D, 5.3, 0),
    wall(17.6, D, 4.8, 0),
    makeObject('entrance', 6, D, { width: 3 }),
    makeObject('exit', 14, D, { width: 2.4 }),
    makeObject('gondola', 3.3, 2.6),
    makeObject('gondola', 10, 2.6),
    makeObject('gondola', 16.7, 2.6),
    makeObject('gondola', 3.3, 7.8),
    ...(opts.extra ?? []),
  ];
  if (opts.enclose) {
    // Seal zone "a" (0.3–6.5 × 0.3–5) with walls on its open sides.
    objects.push(wall(6.6, 2.65, 5, 90), wall(3.4, 5.1, 6.6, 0));
  }
  return {
    id: 'fp-test', name: 'Test room', widthM: W, depthM: D, wallHeight: 3, objects,
    zones: [zone('a', 0.3, 0.3, 6.5, 5), zone('b', 6.8, 0.3, 13.2, 5), zone('c', 13.5, 0.3, 19.7, 5), zone('d', 0.3, 5.5, 6.5, 10)],
    walkpaths: [], underlay: null,
    source: { type: 'blank', fileName: null, status: 'confirmed', scaleConfirmed: true, notes: [] },
    layoutVersion: 3,
  };
}

const CATS: Category[] = [
  { id: 'a', name: 'A', color: '#111', weight: 40 },
  { id: 'b', name: 'B', color: '#222', weight: 30 },
  { id: 'c', name: 'C', color: '#333', weight: 20 },
  { id: 'd', name: 'D', color: '#444', weight: 10 },
];

function scenario(patch: { hours?: number; arrivals?: number; maxConcurrent?: number; seed?: number } = {}): Scenario {
  const s = createScenario('normal', 3);
  return {
    ...s,
    id: 'scn-test',
    duration: { kind: 'custom', hours: patch.hours ?? 1 },
    crowd: { level: 'custom', arrivalsPerHour: patch.arrivals ?? 120 },
    maxConcurrent: patch.maxConcurrent ?? 60,
    seed: patch.seed ?? 42,
  };
}

/** Set the same parameter overrides on every mission. */
function withParams(s: Scenario, patch: Partial<Scenario['missionParams']['quick']>): Scenario {
  const missionParams = { ...s.missionParams };
  for (const m of MISSION_ORDER) missionParams[m] = { ...missionParams[m], ...patch };
  return { ...s, missionParams };
}

const run = (fp: FloorPlan, s: Scenario, cats = CATS, seed?: number): SimulationResult => {
  const sim = createSimulation({ floorPlan: fp, categories: cats, scenario: s, seed });
  sim.runToEnd();
  return sim.result();
};

const share = (r: SimulationResult, id: string) => r.categories.find((c) => c.categoryId === id)!.trafficSharePct;

function expectBalanced(sim: Simulation) {
  const c = sim.counts();
  expect(c.balked + c.finished + c.inStore + c.waiting + c.stuck).toBe(c.arrived);
}

// ---------------------------------------------------------------------------------------------------------------

describe('rng and choice primitives', () => {
  it('mulberry32 is reproducible and seed-dependent', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const c = mulberry32(8);
    const xs = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c())).not.toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('travel term is 0 at distance 0, 1 − 1/e at the tolerance, 1 when unreachable', () => {
    expect(travelTerm(0, 20)).toBe(0);
    expect(travelTerm(20, 20)).toBeCloseTo(1 - Math.exp(-1));
    expect(travelTerm(Infinity, 20)).toBe(1);
  });

  it('softmax over β·ln(pref) with β = 1, T = 1 reproduces the preference shares', () => {
    const prefs = [0.4, 0.3, 0.2, 0.1];
    const p = { alpha: 0, beta: 1, gamma: 0, delta: 0, eta: 0 };
    const u = prefs.map((pref) => utility({ pref, attr: 0, disc: 0, travel: 0, cong: 0 }, p));
    const rng = mulberry32(1);
    const hits = [0, 0, 0, 0];
    for (let i = 0; i < 40000; i++) hits[softmaxPick(rng, u, 1)]++;
    hits.forEach((h, i) => expect(Math.abs(h / 40000 - prefs[i])).toBeLessThan(0.01));
  });

  it('a category with zero preference is never chosen', () => {
    const p = { alpha: 1, beta: 1, gamma: 0, delta: 1, eta: 0 };
    expect(utility({ pref: 0, attr: 1, disc: 1, travel: 0, cong: 0 }, p)).toBe(-Infinity);
  });
});

describe('src/sim stays deterministic', () => {
  it('never calls Math.random', () => {
    const src = import.meta.glob('../sim/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(src).length).toBeGreaterThan(3);
    for (const [file, text] of Object.entries(src)) expect(text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), file).not.toMatch(/Math\.random/);
  });
});

describe('engine determinism', () => {
  it('the same seed gives an identical result; a different seed gives a different one', () => {
    const fp = testPlan();
    const a = run(fp, scenario());
    const b = run(fp, scenario());
    const c = run(fp, scenario({ seed: 43 }));
    expect(b).toEqual(a);
    expect(c.counts).not.toEqual(a.counts);
  });

  it('stepping in one go, 1 step at a time, 1,000 at a time or in uneven chunks gives identical results', () => {
    const fp = testPlan();
    const s = scenario({ hours: 0.5, arrivals: 150 });
    const whole = run(fp, s);

    const chunked = (sizes: number[]) => {
      const sim = createSimulation({ floorPlan: fp, categories: CATS, scenario: s });
      for (let i = 0; !sim.done; i++) sim.step(sizes[i % sizes.length]);
      return sim.result();
    };
    expect(chunked([1])).toEqual(whole);
    expect(chunked([1000])).toEqual(whole);
    expect(chunked([7, 13, 101, 1, 4999])).toEqual(whole);
  });

  it('records what produced the result', () => {
    const r = run(testPlan(), scenario());
    expect(r.meta.layoutVersion).toBe(3);
    expect(r.meta.scenarioId).toBe('scn-test');
    expect(r.meta.seed).toBe(42);
    expect(r.meta.engineVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(r.meta.params.missionParams.quick.temperature).toBe(1);
    expect(r.meta.params.categoryWeights.map((w) => w.weightPct)).toEqual([40, 30, 20, 10]);
    expect(r.meta.params.affinity.social.a).toBe(1);
    expect(r.meta.params.attractiveness).toHaveLength(4);
  });

  it('reports progress and finishes after the store drains', () => {
    const sim = createSimulation({ floorPlan: testPlan(), categories: CATS, scenario: scenario({ hours: 0.25 }) });
    expect(sim.progress()).toMatchObject({ simSec: 0, durationSec: 900, fraction: 0, done: false });
    sim.step(900 / DT);
    expect(sim.progress().fraction).toBe(1);
    sim.runToEnd();
    expect(sim.progress()).toMatchObject({ done: true, draining: false });
    expect(sim.step(10)).toBe(0);
  });
});

describe('shopper accounting', () => {
  it('balked + finished + in store + waiting = arrived at every checkpoint, and the store drains to empty', () => {
    const sim = createSimulation({ floorPlan: testPlan(), categories: CATS, scenario: scenario({ arrivals: 300, maxConcurrent: 8 }) });
    let checkpoints = 0;
    while (!sim.done) {
      sim.step(50);
      expectBalanced(sim);
      checkpoints++;
    }
    const c = sim.counts();
    expect(checkpoints).toBeGreaterThan(100);
    expect(c.inStore).toBe(0);
    expect(c.waiting).toBe(0);
    expect(c.stuck).toBe(0);
    expect(c.finished).toBe(c.entered);
    expect(c.balked).toBeGreaterThan(0); // 300/h into 8 places must overflow
  });

  it('never exceeds maxConcurrent', () => {
    const sim = createSimulation({ floorPlan: testPlan(), categories: CATS, scenario: scenario({ arrivals: 400, maxConcurrent: 5 }) });
    while (!sim.done) {
      sim.step(20);
      expect(sim.counts().inStore).toBeLessThanOrEqual(5);
    }
    expect(sim.result().peakConcurrent).toBe(5);
  });

  it('arrivals land within 4 standard deviations of expectedVisitors (sample store, 12 h at 90/h)', () => {
    const p = buildSampleProject();
    const s = { ...p.scenarios[0], id: 'scn-sample' };
    const r = run(p.floorPlan, s, p.context.categories);
    const expected = 90 * 12;
    expect(Math.abs(r.counts.arrived - expected)).toBeLessThanOrEqual(4 * Math.sqrt(expected));
  });
});

describe('movement', () => {
  it('no shopper occupies a blocked cell at any step', () => {
    const sim = createSimulation({ floorPlan: testPlan(), categories: CATS, scenario: scenario({ hours: 0.25, arrivals: 240 }) });
    const g = sim.grid;
    let checked = 0;
    while (!sim.done) {
      sim.step(1);
      for (const a of sim.snapshot()) {
        const c = Math.min(g.cols - 1, Math.floor(a.x / g.cell));
        const r = Math.min(g.rows - 1, Math.floor(a.y / g.cell));
        expect(g.blocked[r * g.cols + c], `shopper ${a.id} at ${a.x.toFixed(2)},${a.y.toFixed(2)}`).toBe(0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('everyone leaves through an exit on the sample store, with no route failures or stuck shoppers', () => {
    const p = buildSampleProject();
    const r = run(p.floorPlan, { ...p.scenarios[0], duration: { kind: 'custom', hours: 2 } }, p.context.categories);
    expect(r.counts.stuck).toBe(0);
    expect(r.counts.routeFailures).toBe(0);
    expect(r.counts.finished).toBe(r.counts.entered);
    for (const c of r.categories) expect(c.visits, c.categoryId).toBeGreaterThan(0);
  });
});

describe('unreachable categories', () => {
  it('a shopper whose chosen category is unreachable chooses again, and still exits', () => {
    const r = run(testPlan({ enclose: true }), scenario({ hours: 0.5 }));
    const a = r.categories.find((c) => c.categoryId === 'a')!;
    expect(a.visits).toBe(0);
    expect(a.routeFailures).toBeGreaterThan(0);
    expect(r.counts.routeFailures).toBe(a.routeFailures);
    expect(r.counts.finished).toBe(r.counts.entered);
    expect(r.counts.stuck).toBe(0);
    expect(share(r, 'b') + share(r, 'c') + share(r, 'd')).toBeCloseTo(100);
  });

  it('when nothing reachable is wanted, shoppers exit without visiting anything', () => {
    const only = CATS.map((c) => ({ ...c, weight: c.id === 'a' ? 100 : 0 }));
    const r = run(testPlan({ enclose: true }), scenario({ hours: 0.25 }), only);
    expect(r.counts.entered).toBeGreaterThan(0);
    expect(r.counts.finished).toBe(r.counts.entered);
    expect(r.counts.routeFailures).toBe(r.counts.entered);
    expect(r.avgCategoriesVisited).toBe(0);
  });
});

describe('model behaviour', () => {
  // Tolerance: 3 percentage points. With ~2,400 single-visit trips the standard error of a 40% share is ~1 pp.
  // The arrival rate is kept low enough that shelf space is not the limit (checked via crowdedSkips).
  it('with α = γ = δ = η = 0, uniform affinity and one visit per trip, visit shares match the weights within 3 pp', () => {
    const s = withParams(scenario({ hours: 16, arrivals: 150, maxConcurrent: 1000 }), { alpha: 0, gamma: 0, delta: 0, eta: 0, beta: 1, categoriesMean: 1 });
    const r = run(testPlan(), s);
    expect(r.counts.entered).toBeGreaterThan(2000);
    expect(r.counts.crowdedSkips).toBeLessThan(0.01 * r.counts.entered);
    for (const c of CATS) expect(Math.abs(share(r, c.id) - c.weight), c.id).toBeLessThan(3);
  });

  it('when a category’s browse spots are all taken, shoppers choose another category instead of piling in', () => {
    const s = withParams(scenario({ hours: 2, arrivals: 600, maxConcurrent: 1000 }), { alpha: 0, gamma: 0, delta: 0, eta: 0, beta: 1, categoriesMean: 1 });
    const r = run(testPlan(), s);
    expect(r.counts.crowdedSkips).toBeGreaterThan(0);
    expect(share(r, 'a')).toBeLessThan(40); // the 40% category's single gondola fills up
    expect(r.counts.finished).toBe(r.counts.entered);
  });

  it('more frontage for a category raises its attractiveness and its visit share, all else equal', () => {
    // Category c (zone 13.5–19.7 × 0.3–5) is away from the entrance, so it is not already the best-presented one.
    const base = testPlan();
    const more = testPlan({ extra: [makeObject('gondola', 16.7, 1.2), makeObject('gondola', 16.7, 4.0)] });
    const attrBase = attractiveness(base, CATS).find((a) => a.id === 'c')!;
    const attrMore = attractiveness(more, CATS).find((a) => a.id === 'c')!;
    expect(attrMore.frontageM).toBeGreaterThan(attrBase.frontageM);
    expect(attrMore.score).toBeGreaterThan(attrBase.score);

    const s = scenario({ hours: 4, arrivals: 300, maxConcurrent: 500 });
    const rBase = run(base, s);
    const rMore = run(more, s);
    expect(rMore.counts.arrived).toBe(rBase.counts.arrived); // matched demand: arrivals use their own random stream
    expect(share(rMore, 'c')).toBeGreaterThan(share(rBase, 'c') + 1);
  });

  it('attractiveness falls back to uniform when no fixture stands in a zone', () => {
    const fp = testPlan();
    const bare = { ...fp, objects: fp.objects.filter((o) => o.kind !== 'gondola') };
    expect(attractiveness(bare, CATS).map((a) => a.score)).toEqual([1, 1, 1, 1]);
  });
});
