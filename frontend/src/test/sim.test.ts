import { describe, expect, it } from 'vitest';
import { MISSION_ORDER } from '../domain/missions';
import { DEFAULT_MIX, defaultModel, deriveMission, roundHalfUp, type MissionKey, type ModelParams } from '../domain/model';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { Category, FloorPlan, MissionType, Scenario, SimulationResult, Walkpath } from '../domain/types';
import { createSimulation, DT, huffWeight, MIN_DRAW_DISTANCE, type Simulation } from '../sim/engine';
import { buildSimGrid, distanceField } from '../sim/grid';
import { effectiveMix, effectiveWeights } from '../sim/inputs';
import { mulberry32 } from '../sim/rng';
import { room, ROOM_CATS as CATS, roomGondolas, roomScenario, wall } from './simFixtures';

// Test room (simFixtures): 20 × 12 m, entrance x 6 and exit x 14 in the south wall, zones a, b, c along the north
// wall and d in the west, one gondola each. Weights 40 / 30 / 20 / 10.
const plan = (extra: Parameters<typeof room>[0] = []) => room([...roomGondolas(), ...extra]);
/** Zone a sealed off by walls on its open sides. */
const sealed = () => plan([wall(6.6, 2.65, 5, 90), wall(3.4, 5.1, 6.6, 0)]);

const run = (fp: FloorPlan, s: Scenario, cats: Category[] = CATS, seed?: number, extra: Partial<Parameters<typeof createSimulation>[0]> = {}): SimulationResult => {
  const sim = createSimulation({ floorPlan: fp, categories: cats, scenario: s, seed, ...extra });
  sim.runToEnd();
  return sim.result();
};

const scen = (hours = 1, arrivals = 120, patch: Partial<Scenario> = {}): Scenario => ({ ...roomScenario(hours, arrivals), ...patch });
/** The model with the unplanned-stop length and crowded-stay cut set. */
const withDwell = (model: ModelParams, unplanned: number, crowdCut: number): ModelParams => ({
  ...model,
  global: { ...model.global, unplannedDwellFactor: { ...model.global.unplannedDwellFactor, value: unplanned }, crowdDwellCut: { ...model.global.crowdDwellCut, value: crowdCut } },
});
const totalDwell = (r: SimulationResult) => r.fixtures.reduce((t, f) => t + f.avgDwellSec * f.stops, 0);
const totalStops = (r: SimulationResult) => r.fixtures.reduce((t, f) => t + f.stops, 0);
const only = (m: MissionType) => Object.fromEntries(MISSION_ORDER.map((x) => [x, x === m ? 100 : 0])) as Record<MissionType, number>;

/** Set one mission parameter on every mission. */
function everyMission(model: ModelParams, key: MissionKey, value: number): ModelParams {
  const out: ModelParams = JSON.parse(JSON.stringify(model));
  for (const m of MISSION_ORDER) out.missions[m][key].value = value;
  return out;
}

const drawShare = (r: SimulationResult, id: string) => {
  const total = r.categories.reduce((s, c) => s + c.targetDraws, 0);
  return (r.categories.find((c) => c.categoryId === id)!.targetDraws / total) * 100;
};

function expectBalanced(sim: Simulation) {
  const c = sim.counts();
  expect(c.balked + c.finished + c.inStore + c.waiting + c.stuck).toBe(c.arrived);
}

// ---------------------------------------------------------------------------------------------------------------

describe('model parameters (TwinKle logic)', () => {
  it('missions have the agreed goal / engagement, decay, tolerance and default mix', () => {
    const m = defaultModel().missions;
    const pick = (k: MissionKey) => MISSION_ORDER.map((x) => m[x][k].value);
    expect(pick('goal')).toEqual([0.9, 0.8, 0.2, 0.25]);
    expect(pick('engagement')).toEqual([0.2, 0.9, 0.4, 0.9]);
    expect(pick('decay')).toEqual([0.2, 0.1, 0.03, 0.15]);
    expect(pick('tolerance')).toEqual([3, 6, 5, 8]);
    expect(DEFAULT_MIX).toEqual({ quick: 18, considered: 24, exploratory: 32, social: 26 });
  });

  it('derives stop chance, speed, dwell multiplier and browsing legs from g and e', () => {
    const model = defaultModel();
    const d = (m: MissionType) => deriveMission(model, m);
    expect(d('quick').stopChance).toBeCloseTo(0.3 - 0.28 * 0.9, 12);
    expect(d('exploratory').stopChance).toBeCloseTo(0.3 - 0.28 * 0.2, 12);
    expect(d('quick').speed).toBeCloseTo(1.0 * (0.85 + 0.3 * 0.9), 12);
    expect(d('considered').dwellMultiplier).toBeCloseTo(0.5 + 1.5 * 0.9, 12);
    // round-half-up(5 (1 − g)): 0.5 → 1, 1.0 → 1, 4.0 → 4, 3.75 → 4
    expect(MISSION_ORDER.map((m) => d(m).browsingLegs)).toEqual([1, 1, 4, 4]);
    expect([roundHalfUp(0.5), roundHalfUp(1.5), roundHalfUp(2.49)]).toEqual([1, 2, 2]);
  });

  it('every parameter carries a status, and the agreed ones are marked as assumptions', () => {
    const m = defaultModel();
    for (const k of ['stopBase', 'stopGoalSlope', 'offPathCost'] as const) expect(m.global[k].status, k).toBe('assumption');
    for (const ms of MISSION_ORDER) expect(m.missions[ms].tolerance.status).toBe('assumption');
    for (const v of Object.values(m.global)) expect(v.note.length).toBeGreaterThan(10);
    expect(m.global.groupSlowdown).toMatchObject({ value: 0.15, status: 'sourced', cite: 'zanlungo2014' });
  });
});

describe('primitives', () => {
  it('mulberry32 is reproducible and seed-dependent', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const c = mulberry32(8);
    const xs = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c())).not.toEqual(xs);
  });

  it('Huff weight is weight / distance^λ, with a minimum distance, and 0 when unreachable', () => {
    expect(huffWeight(40, 10, 0.2)).toBeCloseTo(40 / 10 ** 0.2, 12);
    expect(huffWeight(40, 0.1, 0.2)).toBe(huffWeight(40, MIN_DRAW_DISTANCE, 0.2));
    expect(huffWeight(40, Infinity, 0.2)).toBe(0);
    expect(huffWeight(0, 5, 0.2)).toBe(0);
  });

  it('marked walkpath cells cost 1 per metre, other floor costs offPathCost; distance fields also give path metres', () => {
    const fp = room([]);
    const path: Walkpath = { id: 'w', name: 'w', mode: 'preferred', width: 1, nodes: [{ x: 2, y: 9 }, { x: 18, y: 9 }] };
    const g = buildSimGrid({ ...fp, walkpaths: [path] }, 0.25, 0.2, 1.5);
    const cell = (x: number, y: number) => Math.floor(y / 0.25) * g.cols + Math.floor(x / 0.25);
    expect(g.mult[cell(10, 9)]).toBe(1);
    expect(g.mult[cell(10, 4)]).toBe(1.5);
    const metres = new Float64Array(g.cols * g.rows);
    const cost = distanceField(g, [cell(3, 4)], metres);
    // Straight along open floor: cost = 1.5 × metres.
    expect(cost[cell(13, 4)]).toBeCloseTo(1.5 * metres[cell(13, 4)], 9);
    expect(metres[cell(13, 4)]).toBeCloseTo(10, 0);
  });

  it('path distance goes round walls, not through them', () => {
    const fp = sealed();
    const g = buildSimGrid(fp, 0.25, 0.2, 1.5);
    const cell = (x: number, y: number) => Math.floor(y / 0.25) * g.cols + Math.floor(x / 0.25);
    const metres = new Float64Array(g.cols * g.rows);
    distanceField(g, [cell(9, 7)], metres);
    // (9, 7) → (13, 7): 4 m straight, open floor.
    expect(metres[cell(13, 7)]).toBeCloseTo(4, 0);
    // Inside the sealed zone a (3, 3): unreachable.
    expect(metres[cell(3, 3)]).toBe(Infinity);
  });

  it('low / high variants use the ends of the ranges, renormalised to 100', () => {
    const cats = CATS.map((c, i) => ({ ...c, range: { low: c.weight / 2, high: i === 0 ? 80 : c.weight } }));
    const hi = effectiveWeights(cats, 'high');
    expect(hi.reduce((s, v) => s + v, 0)).toBeCloseTo(100, 9);
    expect(hi[0]).toBeCloseTo((80 / 140) * 100, 9);
    expect(effectiveWeights(cats, 'base')).toEqual(CATS.map((c) => c.weight));
    const s = { missionMix: DEFAULT_MIX, missionMixRange: { quick: { low: 10, high: 50 }, considered: { low: 43, high: 43 }, exploratory: { low: 14, high: 14 }, social: { low: 11, high: 11 } }, inputVariant: 'low' as const };
    expect(effectiveMix(s).quick).toBeCloseTo((10 / 78) * 100, 9);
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
  // Plans are built once per test: makeObject gives every object a fresh random id.
  it('the same seed gives an identical result; a different seed gives a different one', () => {
    const fp = plan();
    const a = run(fp, scen());
    expect(run(fp, scen())).toEqual(a);
    expect(run(fp, scen(), CATS, 43)).not.toEqual(a);
  });

  it('stepping in one go, 1 step at a time or in uneven chunks gives identical results', () => {
    const fp = plan();
    const whole = run(fp, scen(0.5));
    for (const chunks of [[1], [997], [3, 50, 1, 400]]) {
      const sim = createSimulation({ floorPlan: fp, categories: CATS, scenario: scen(0.5) });
      for (let i = 0; !sim.done; i++) sim.step(chunks[i % chunks.length]);
      expect(sim.result()).toEqual(whole);
    }
  });

  it('records what produced the result', () => {
    const r = run(plan(), scen(0.25));
    expect(r.meta.engineVersion).toBe('0.19.0');
    expect(r.meta.dtSec).toBe(DT);
    expect(r.meta.params.model.global.stopBase.value).toBe(0.3);
    expect(r.meta.params.categoryWeights.map((c) => c.weightPct)).toEqual([40, 30, 20, 10]);
    expect(r.meta.params.categoryWeights.every((c) => c.dwellBaselineSec === 30)).toBe(true);
  });

  it('demand comes from its own stream: changing behaviour parameters does not change who arrives', () => {
    const s = scen(1, 200);
    const fp = plan();
    const a = run(fp, s);
    const b = run(fp, { ...s, model: { ...s.model, global: { ...s.model.global, stopBase: { ...s.model.global.stopBase, value: 0.6 } } } });
    expect(b.counts.arrived).toBe(a.counts.arrived);
    expect(MISSION_ORDER.map((m) => b.missions[m].arrived)).toEqual(MISSION_ORDER.map((m) => a.missions[m].arrived));
    expect(b.counts.unplannedStops).toBeGreaterThan(a.counts.unplannedStops);
  });
});

describe('shopper accounting', () => {
  it('balked + finished + in store + waiting + stuck = arrived at every checkpoint, and the store drains to empty', () => {
    const sim = createSimulation({ floorPlan: plan(), categories: CATS, scenario: scen(1, 900, { maxConcurrent: 3 }) });
    while (!sim.done) {
      sim.step(137);
      expectBalanced(sim);
      expect(sim.counts().inStore).toBeLessThanOrEqual(3);
    }
    expect(sim.counts().inStore).toBe(0);
    expect(sim.counts().balked).toBeGreaterThan(0);
  });

  it('everyone leaves through an exit on the sample store, with no route failures, timeouts or stuck shoppers', () => {
    const p = buildSampleProject();
    const r = run(p.floorPlan, { ...p.scenarios[0], duration: { kind: 'custom', hours: 2 } }, p.context.categories);
    expect(r.counts.finished).toBe(r.counts.entered);
    expect(r.counts.routeFailures + r.counts.timeouts + r.counts.stuck).toBe(0);
    expect(r.fixtures.length).toBeGreaterThan(10);
    for (const c of r.categories) expect(c.stops, c.categoryId).toBeGreaterThan(0);
  });
});

describe('target draw (Huff, path distance)', () => {
  it('with λ = 0 and one target per trip, target draws match the category weights within 3 pp', () => {
    const s = scen(10, 300, { maxConcurrent: 1000 });
    const r = run(plan(), { ...s, model: everyMission(everyMission(s.model, 'decay', 0), 'targets', 1) });
    expect(r.categories.reduce((t, c) => t + c.targetDraws, 0)).toBeGreaterThan(2500);
    for (const c of CATS) expect(Math.abs(drawShare(r, c.id) - c.weight), c.id).toBeLessThan(3);
  });

  it('stronger distance decay shifts draws towards the categories nearest the entrance', () => {
    // From the entrance (6, 12), zone d (west, y 5.5–10) is nearest and zone c (north-east) farthest.
    const s = scen(6, 300, { maxConcurrent: 1000 });
    const flat = run(plan(), { ...s, model: everyMission(s.model, 'decay', 0) });
    const steep = run(plan(), { ...s, model: everyMission(s.model, 'decay', 1) });
    expect(drawShare(steep, 'd')).toBeGreaterThan(drawShare(flat, 'd') + 2);
    expect(drawShare(steep, 'c')).toBeLessThan(drawShare(flat, 'c') - 2);
  });

  it('draws are without replacement: a two-target trip never draws the same category twice', () => {
    // With a 97% category, drawing with replacement would give it ~1.9 draws per shopper; without, at most 1.
    const cats = CATS.map((c) => ({ ...c, weight: c.id === 'a' ? 97 : 1 }));
    const r = run(plan(), scen(2, 200, { missionMix: only('considered') }), cats);
    expect(r.categories.reduce((t, c) => t + c.targetDraws, 0)).toBe(2 * r.counts.entered);
    expect(r.categories.find((c) => c.categoryId === 'a')!.targetDraws).toBeLessThanOrEqual(r.counts.entered);
  });

  it('an unreachable category is never drawn and shoppers still exit, with no route failures', () => {
    const r = run(sealed(), scen(0.5));
    const a = r.categories.find((c) => c.categoryId === 'a')!;
    expect(a.unreachable).toBe(true);
    expect(a.targetDraws + a.stops).toBe(0);
    expect(r.counts.routeFailures).toBe(0);
    expect(r.counts.finished).toBe(r.counts.entered);
  });
});

describe('stops', () => {
  it('each pass of a fixture gives at most one unplanned-stop roll: the unplanned rate stays below the stop chance', () => {
    const s = scen(3, 150, { missionMix: only('exploratory') });
    const r = run(plan(), s);
    const chance = deriveMission(s.model, 'exploratory').stopChance;
    const rate = r.counts.unplannedStops / r.counts.passes;
    expect(rate).toBeLessThanOrEqual(chance);
    expect(rate).toBeGreaterThan(0.4 * chance);
  });

  it('a stop chance of 0 means no unplanned stops; planned stops still happen', () => {
    const s = scen(1);
    const r = run(plan(), { ...s, model: { ...s.model, global: { ...s.model.global, stopBase: { ...s.model.global.stopBase, value: 0 } } } });
    expect(r.counts.unplannedStops).toBe(0);
    expect(r.counts.plannedStops).toBeGreaterThan(0);
  });

  it('Quick Trip shoppers make fewer unplanned stops than Exploratory ones', () => {
    const r = run(plan(), scen(4, 200));
    expect(r.missions.quick.avgUnplannedStops).toBeLessThan(r.missions.exploratory.avgUnplannedStops);
  });

  it('dwell per stop = max(5 s, baseline × multiplier × R) with R in [1/1.5, 1.5]', () => {
    const cats = CATS.map((c) => ({ ...c, dwellBaseline: { value: 60, status: 'assumption' as const, cite: null, note: '' } }));
    // The bare formula: unplanned stops as long as planned ones, no crowd shortening.
    const s0 = scen(2, 150, { missionMix: only('considered') });
    const s = { ...s0, model: withDwell(s0.model, 1, 0) };
    const r = run(plan(), s, cats);
    const mult = deriveMission(s.model, 'considered').dwellMultiplier;
    for (const f of r.fixtures.filter((x) => x.stops > 0)) {
      expect(f.avgDwellSec).toBeGreaterThanOrEqual((60 * mult) / 1.5 - DT);
      expect(f.avgDwellSec).toBeLessThanOrEqual(60 * mult * 1.5 + DT);
    }
    const tiny = run(plan(), s, CATS.map((c) => ({ ...c, dwellBaseline: { value: 1, status: 'assumption' as const, cite: null, note: '' } })));
    for (const f of tiny.fixtures.filter((x) => x.stops > 0)) expect(f.avgDwellSec).toBeGreaterThanOrEqual(5);
  });

  it('unplanned stops are shorter than planned ones; planned stops are not affected', () => {
    const s = scen(2, 60, { missionMix: only('exploratory') });
    const long = run(plan(), { ...s, model: withDwell(s.model, 1, 0) });
    const short = run(plan(), { ...s, model: withDwell(s.model, 0.4, 0) });
    expect(totalDwell(short) / totalStops(short)).toBeLessThan(0.85 * (totalDwell(long) / totalStops(long)));
    // With no unplanned stops at all, the factor changes nothing.
    const noImpulse = (u: number) => {
      const m = withDwell(s.model, u, 0);
      return run(plan(), { ...s, model: { ...m, global: { ...m.global, stopBase: { ...m.global.stopBase, value: 0 } } } });
    };
    expect(totalDwell(noImpulse(0.4))).toBeCloseTo(totalDwell(noImpulse(1)), 6);
  });

  it('crowded stops end sooner; a shopper alone at a fixture is not hurried', () => {
    const busy = scen(1, 900, { maxConcurrent: 1000, missionMix: only('exploratory') });
    const calm = run(plan(), { ...busy, model: withDwell(busy.model, 0.5, 0) });
    const hurried = run(plan(), { ...busy, model: withDwell(busy.model, 0.5, 0.6) });
    expect(totalDwell(hurried) / totalStops(hurried)).toBeLessThan(0.95 * (totalDwell(calm) / totalStops(calm)));
    // One shopper at a time: nobody else is ever at the fixture, so the cut has no effect.
    const solo = scen(2, 150, { maxConcurrent: 1, missionMix: only('exploratory') });
    const a = run(plan(), { ...solo, model: withDwell(solo.model, 0.5, 0) });
    const b = run(plan(), { ...solo, model: withDwell(solo.model, 0.5, 0.6) });
    expect(totalDwell(b)).toBeCloseTo(totalDwell(a), 6);
    // Never shorter than the minimum dwell, crowded or not.
    for (const f of hurried.fixtures.filter((x) => x.stops > 0)) expect(f.avgDwellSec).toBeGreaterThanOrEqual(5 - DT);
  });

  it('the dwell heatmap and the per-fixture times add up to the same seconds stopped', () => {
    const s = scen(1, 600, { maxConcurrent: 1000 });
    const r = run(plan(), s);
    const grid = r.grids.dwell.reduce((t, v) => t + v, 0);
    expect(grid).toBeGreaterThan(0);
    expect(grid).toBeCloseTo(totalDwell(r), 3);
  });

  it('a full fixture is skipped and counted; occupancy never exceeds the crowd tolerance', () => {
    const s = scen(1, 900, { maxConcurrent: 1000 });
    const r = run(plan(), { ...s, model: everyMission(s.model, 'tolerance', 1) });
    expect(r.counts.congestionSkips).toBeGreaterThan(0);
    for (const f of r.fixtures) expect(f.peakOccupancy, f.name).toBeLessThanOrEqual(1);
    expect(r.fixtures.reduce((t, f) => t + f.congestionSkips, 0)).toBe(r.counts.congestionSkips);
  });

  it('per-fixture output adds up to the store totals', () => {
    const r = run(plan(), scen(1, 200));
    const sum = (k: 'passes' | 'plannedStops' | 'unplannedStops') => r.fixtures.reduce((t, f) => t + f[k], 0);
    expect(sum('passes')).toBe(r.counts.passes);
    expect(sum('plannedStops')).toBe(r.counts.plannedStops);
    expect(sum('unplannedStops')).toBe(r.counts.unplannedStops);
    expect(r.categories.reduce((t, c) => t + c.trafficSharePct, 0)).toBeCloseTo(100, 6);
  });

  it('groups walk slower: social shoppers take longer when the group slowdown is larger', () => {
    const s = scen(2, 120, { missionMix: only('social') });
    const pairs = { quick: [1], considered: [1], exploratory: [1], social: [0, 1] };
    const parties = { weekday: pairs, weekend: pairs };
    const slow = run(plan(), { ...s, model: { ...s.model, global: { ...s.model.global, groupSlowdown: { ...s.model.global.groupSlowdown, value: 0.4 } } } }, CATS, undefined, { parties });
    const fast = run(plan(), { ...s, model: { ...s.model, global: { ...s.model.global, groupSlowdown: { ...s.model.global.groupSlowdown, value: 0 } } } }, CATS, undefined, { parties });
    expect(slow.missions.social.avgTimeInStoreSec).toBeGreaterThan(fast.missions.social.avgTimeInStoreSec);
  });
});

describe('fixture attractiveness (observed multiplier)', () => {
  const base = plan();
  const boosted = { ...base, objects: base.objects.map((o) => (o.kind === 'gondola' && o.x === 10 ? { ...o, attractiveness: 4 } : o)) };

  it('is ignored unless the scenario turns it on', () => {
    expect(run(boosted, scen())).toEqual(run(base, scen()));
  });

  it('when on, a fixture with a higher multiplier gets more unplanned stops', () => {
    const s = scen(3, 150, { useFixtureAttractiveness: true });
    const b = (r: SimulationResult) => r.fixtures.find((f) => f.categoryId === 'b')!.unplannedStops;
    expect(b(run(boosted, s))).toBeGreaterThan(1.5 * b(run(base, s)));
  });
});

describe('extra fixtures', () => {
  it('a second fixture for a category splits its stops and both are reported', () => {
    const r = run(plan([makeObject('gondola', 16.7, 4.2)]), scen(2, 150));
    const c = r.fixtures.filter((f) => f.categoryId === 'c');
    expect(c).toHaveLength(2);
    for (const f of c) expect(f.stops).toBeGreaterThan(0);
  });
});

describe('where shoppers stand', () => {
  it('spread along a fixture when there is room, instead of bunching at the near end', () => {
    let close = 0, n = 0;
    for (const seed of [1, 2]) {
      const sim = createSimulation({ floorPlan: plan(), categories: CATS, scenario: { ...scen(1, 150), seed } });
      while (!sim.done) {
        sim.step(4);
        const b = sim.snapshot().filter((a) => a.status === 'browsing');
        for (const a of b) {
          let best = Infinity;
          for (const c of b) if (c !== a) best = Math.min(best, Math.hypot(a.x - c.x, a.y - c.y));
          if (best < 3) { n++; if (best < 1) close++; }
        }
      }
    }
    expect(n).toBeGreaterThan(1000);
    expect(close / n).toBeLessThan(0.15); // before spreading: about 60% stood within 1 m of another shopper
  });
});
