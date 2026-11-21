import { describe, expect, it } from 'vitest';
import { DEFAULT_MISSION_IMPULSE, MISSION_ORDER } from '../domain/missions';
import { makeObject } from '../domain/sample';
import type { Scenario, SimulationResult } from '../domain/types';
import { createSimulation, PERSONAL_SPACE, type AgentSnapshot, type SimulationInput } from '../sim/engine';
import golden from './simFingerprint020.json';
import { fingerprint020, fingerprintCases, makeZone, room, ROOM_CATS, roomGondolas, roomScenario, wall } from './simFixtures';

const run = (input: SimulationInput): SimulationResult => {
  const sim = createSimulation(input);
  sim.runToEnd();
  return sim.result();
};

/** Only one mission in the mix. */
const only = (s: Scenario, m: keyof Scenario['missionMix']): Scenario => ({
  ...s,
  missionMix: { quick: 0, considered: 0, exploratory: 0, social: 0, [m]: 100 },
});

/** Run step by step, calling `each` with the in-store shoppers after every step. */
function watch(input: SimulationInput, each: (agents: AgentSnapshot[], simSec: number) => void) {
  const sim = createSimulation(input);
  while (!sim.done) {
    sim.step(1);
    each(sim.snapshot(), sim.progress().simSec);
  }
  return sim.result();
}

/**
 * Room with an extra category "h" (weight 0, so it is never a planned destination and any stop there is unplanned)
 * whose fixture stands in the middle of the floor, between the entrance and the north zones.
 */
function hRoom(opts: { fixture?: 'gondola' | 'shelf'; boxed?: boolean } = {}) {
  const kind = opts.fixture ?? 'gondola';
  const h = makeObject(kind, 10, 8.6, { width: 2.4, depth: 0.9, height: 1.5 });
  const box = opts.boxed ? [wall(10, 7.4, 4.2, 0), wall(10, 9.8, 4.2, 0), wall(7.9, 8.6, 2.6, 90), wall(12.1, 8.6, 2.6, 90)] : [];
  const fp = room([...roomGondolas(), h, ...box]);
  fp.zones = [...fp.zones, makeZone('h', 8, 7.5, 12, 9.7)];
  const cats = [...ROOM_CATS, { id: 'h', name: 'H', color: '#555', weight: 0 }];
  return { fp, cats };
}

const hIndex = ROOM_CATS.length;

describe('unplanned stops: determinism', () => {
  it('the same seed gives an identical result, and chunked stepping equals one go', () => {
    const { fp, cats } = hRoom();
    const input: SimulationInput = { floorPlan: fp, categories: cats, scenario: roomScenario(0.5, 200), impulse: { baseRate: 2 } };
    const whole = run(input);
    expect(whole.counts.impulseStops).toBeGreaterThan(10);
    expect(run(input)).toEqual(whole);
    const chunked = (sizes: number[]) => {
      const sim = createSimulation(input);
      for (let i = 0; !sim.done; i++) sim.step(sizes[i % sizes.length]);
      return sim.result();
    };
    expect(chunked([1])).toEqual(whole);
    expect(chunked([7, 13, 101, 1, 4999])).toEqual(whole);
  });
});

describe('unplanned stops: exposure', () => {
  it('a category hidden behind walls is never seen and never stopped at; the same fixture in the open is', () => {
    const scenario = roomScenario(1, 200);
    const open = hRoom();
    const hidden = hRoom({ boxed: true });
    const rOpen = run({ floorPlan: open.fp, categories: open.cats, scenario, impulse: { baseRate: 3 } });
    const rHidden = run({ floorPlan: hidden.fp, categories: hidden.cats, scenario, impulse: { baseRate: 3 } });
    expect(rOpen.categories[hIndex].exposedShoppers).toBeGreaterThan(20);
    expect(rOpen.categories[hIndex].impulseStops).toBeGreaterThan(5);
    expect(rHidden.categories[hIndex].exposedShoppers).toBe(0);
    expect(rHidden.categories[hIndex].exposureSec).toBe(0);
    expect(rHidden.categories[hIndex].impulseStops).toBe(0);
  });

  it('higher Attractiveness for a category on the main route gives it a higher stop rate, all else equal', () => {
    // Same footprint, same browse spots: a double-sided gondola has twice the frontage of a one-sided shelf.
    const scenario = roomScenario(4, 200);
    const hi = hRoom({ fixture: 'gondola' });
    const lo = hRoom({ fixture: 'shelf' });
    const rHi = run({ floorPlan: hi.fp, categories: hi.cats, scenario });
    const rLo = run({ floorPlan: lo.fp, categories: lo.cats, scenario });
    expect(rHi.meta.params.attractiveness[hIndex].score).toBeGreaterThan(rLo.meta.params.attractiveness[hIndex].score);
    expect(rHi.categories[hIndex].stopRatePct).toBeGreaterThan(rLo.categories[hIndex].stopRatePct);
  });

  it('Quick Trip shoppers have a lower stop rate than Exploratory shoppers', () => {
    const { fp, cats } = hRoom();
    const rate = (r: SimulationResult) => r.categories.reduce((s, c) => s + c.impulseStops, 0) / r.categories.reduce((s, c) => s + c.exposedShoppers, 0);
    const quick = run({ floorPlan: fp, categories: cats, scenario: only(roomScenario(2, 200), 'quick') });
    const explore = run({ floorPlan: fp, categories: cats, scenario: only(roomScenario(2, 200), 'exploratory') });
    expect(rate(quick)).toBeLessThan(rate(explore));
    expect(quick.missions.quick.avgImpulseStops).toBeLessThan(explore.missions.exploratory.avgImpulseStops);
  });
});

describe('unplanned stops: limits', () => {
  it('respects the per-trip cap per mission and the cooldown between unplanned stops', () => {
    const { fp, cats } = hRoom();
    const starts = new Map<number, number>();
    const lastEnd = new Map<number, number>();
    const prev = new Map<number, AgentSnapshot>();
    const missionOf = new Map<number, keyof typeof DEFAULT_MISSION_IMPULSE>();
    let shortestGap = Infinity;
    watch({ floorPlan: fp, categories: cats, scenario: roomScenario(1, 200), impulse: { baseRate: 5 } }, (agents, simSec) => {
      for (const a of agents) {
        const p = prev.get(a.id);
        missionOf.set(a.id, a.mission);
        if (a.impulse && !p?.impulse) {
          starts.set(a.id, (starts.get(a.id) ?? 0) + 1);
          if (lastEnd.has(a.id)) shortestGap = Math.min(shortestGap, simSec - lastEnd.get(a.id)!);
        }
        // An unplanned stop ends when the shopper leaves it (converted visits keep `impulse` false from then on).
        if (p?.impulse && !a.impulse && !(a.status === 'browsing' && p.status === 'browsing')) lastEnd.set(a.id, simSec);
        prev.set(a.id, a);
      }
    });
    expect(starts.size).toBeGreaterThan(20);
    for (const [id, n] of starts) expect(n).toBeLessThanOrEqual(DEFAULT_MISSION_IMPULSE[missionOf.get(id)!].maxStops);
    // Somebody reaches the exploratory cap of 3, so the cap is actually binding at this rate.
    expect([...starts].some(([id, n]) => missionOf.get(id) === 'exploratory' && n === 3)).toBe(true);
    expect(shortestGap).toBeGreaterThanOrEqual(20 - 0.5);
  });

  it('no unplanned stops once a shopper has timed out', () => {
    const { fp, cats } = hRoom();
    // Max time = 3 × (1 × 2 s + 2 × 0.1 m / speed) ≈ 6.5 s: shoppers time out while still walking to their first category.
    const s = roomScenario(1, 200);
    const missionParams = { ...s.missionParams };
    for (const m of MISSION_ORDER) missionParams[m] = { ...missionParams[m], dwellMeanSec: 2, categoriesMean: 1, distanceTolerance: 0.1 };
    let timedOutSamples = 0;
    let violations = 0;
    const r = watch({ floorPlan: fp, categories: cats, scenario: { ...s, missionParams }, impulse: { baseRate: 5 } }, (agents) => {
      for (const a of agents) {
        if (!a.timedOut) continue;
        timedOutSamples++;
        if (a.impulse) violations++;
      }
    });
    expect(r.counts.timeouts).toBeGreaterThan(10);
    expect(timedOutSamples).toBeGreaterThan(100);
    expect(violations).toBe(0);
  });

  it(`unplanned stops respect the ${PERSONAL_SPACE} m personal space`, () => {
    const { fp, cats } = hRoom();
    let closest = Infinity;
    let impulseBrowsing = 0;
    watch({ floorPlan: fp, categories: cats, scenario: roomScenario(1, 120), impulse: { baseRate: 3 } }, (agents) => {
      const b = agents.filter((a) => a.status === 'browsing');
      impulseBrowsing += b.filter((a) => a.impulse).length;
      for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) closest = Math.min(closest, Math.hypot(b[i].x - b[j].x, b[i].y - b[j].y));
    });
    expect(impulseBrowsing).toBeGreaterThan(500);
    expect(closest).toBeGreaterThanOrEqual(PERSONAL_SPACE - 1e-9);
  });
});

describe('unplanned stops: metrics', () => {
  it('reports exposure, stops, conversions and separate planned / unplanned dwell, plus an exposure grid', () => {
    const { fp, cats } = hRoom();
    const r = run({ floorPlan: fp, categories: cats, scenario: roomScenario(2, 200), impulse: { baseRate: 2 }, missionImpulse: { exploratory: { conversion: 1 }, social: { conversion: 1 } } });
    const total = (k: 'impulseStops' | 'conversions' | 'shelfBusy') => r.categories.reduce((s, c) => s + c[k], 0);
    expect(total('impulseStops')).toBe(r.counts.impulseStops);
    expect(total('conversions')).toBe(r.counts.conversions);
    expect(total('shelfBusy')).toBe(r.counts.shelfBusy);
    expect(r.counts.conversions).toBeGreaterThan(0);
    expect(r.categories[hIndex].conversions).toBe(0); // weight 0: never converts
    expect(r.categories[hIndex].visits).toBe(0);
    for (const c of r.categories) {
      if (c.impulseStops) expect(c.unplannedDwellSec).toBeGreaterThan(0);
      expect(c.stopRatePct).toBeCloseTo(c.exposedShoppers ? (c.impulseStops / c.exposedShoppers) * 100 : 0, 9);
    }
    expect(r.grids.exposure).toHaveLength(r.grids.cols * r.grids.rows);
    expect(r.grids.exposure.reduce((s, v) => s + v, 0)).toBeCloseTo(r.categories.reduce((s, c) => s + c.exposureSec, 0), 6);
    expect(r.meta.params.impulse.byMission.exploratory.conversion).toBe(1);
    expect(r.meta.params.impulse.baseRate).toBe(2);
  });
});

describe('unplanned stops: switched off', () => {
  it('with baseRate = 0, every engine-0.2.0 result field is bit-for-bit identical (stored fingerprints)', () => {
    for (const c of fingerprintCases()) {
      const r = run({ ...c.input, impulse: { baseRate: 0 } });
      expect(r.counts.impulseStops).toBe(0);
      expect(fingerprint020(r), c.name).toEqual((golden as Record<string, unknown>)[c.name]);
    }
  });
});
