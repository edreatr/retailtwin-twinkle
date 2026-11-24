/** Engine 0.10.1 analysis data: distinct shoppers passing each fixture / category, the per-mission split and per-seed values. */
import { describe, expect, it } from 'vitest';
import { MISSION_ORDER } from '../domain/missions';
import type { SimulationResult } from '../domain/types';
import { createSimulation, type SimulationInput } from '../sim/engine';
import { summarise } from '../sim/ensemble';
import { room, ROOM_CATS, roomGondolas, roomScenario } from './simFixtures';

const run = (input: SimulationInput): SimulationResult => {
  const sim = createSimulation(input);
  sim.runToEnd();
  return sim.result();
};
const input = (seed = 42): SimulationInput => ({ floorPlan: room(roomGondolas()), categories: ROOM_CATS, scenario: roomScenario(1, 120, seed) });

describe('distinct shoppers and the per-mission split', () => {
  const r = run(input());
  const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

  it('counts each shopper once per fixture, never more than passes or visitors', () => {
    for (const f of r.fixtures) {
      expect(f.shoppersPassed).toBeGreaterThanOrEqual(0);
      expect(f.shoppersPassed!).toBeLessThanOrEqual(f.passes);
      expect(f.shoppersPassed!).toBeLessThanOrEqual(r.counts.entered);
    }
    expect(r.fixtures.some((f) => (f.shoppersPassed ?? 0) > 0)).toBe(true);
  });

  it('per-mission numbers add up to the fixture totals', () => {
    for (const f of r.fixtures) {
      const bm = MISSION_ORDER.map((m) => f.byMission![m]);
      expect(sum(bm.map((x) => x.passes))).toBe(f.passes);
      expect(sum(bm.map((x) => x.plannedStops))).toBe(f.plannedStops);
      expect(sum(bm.map((x) => x.unplannedStops))).toBe(f.unplannedStops);
      expect(sum(bm.map((x) => x.shoppersPassed))).toBe(f.shoppersPassed);
      expect(sum(bm.map((x) => x.congestionSkips))).toBe(f.congestionSkips);
    }
  });

  it('a category is walked past by at least everyone who stopped there; exposure is a share of visitors', () => {
    for (const c of r.categories) {
      expect(c.passedPct!).toBeGreaterThanOrEqual(c.reachPct - 1e-9);
      expect(c.passedPct!).toBeLessThanOrEqual(100);
      const bm = MISSION_ORDER.map((m) => c.byMission![m]);
      expect(sum(bm.map((x) => x.shoppersPassed))).toBe(c.shoppersPassed);
      expect(sum(bm.map((x) => x.stops))).toBe(c.stops);
      // per mission, shoppers who stopped ≤ shoppers who passed
      for (const x of bm) expect(x.shoppersStopped).toBeLessThanOrEqual(x.shoppersPassed);
    }
  });
});

describe('per-seed values', () => {
  const results = [42, 43, 44].map((s) => run(input(s)));
  const e = summarise(results);

  it('keeps every replication’s value, in seed order, matching the mean and range', () => {
    expect(e.perSeed!.kpis.visitors).toEqual(results.map((r) => r.counts.entered));
    expect(e.perSeed!.fixtures).toHaveLength(results[0].fixtures.length);
    const stops = e.perSeed!.fixtures[0].stops;
    expect(stops).toHaveLength(3);
    expect(Math.min(...stops)).toBe(e.fixtures[0].stops.min);
    expect(Math.max(...stops)).toBe(e.fixtures[0].stops.max);
    const quick = e.perSeed!.missions.quick.avgTimeInStoreMin;
    expect(quick.reduce((s, v) => s + v, 0) / 3).toBeCloseTo(e.missions!.quick.avgTimeInStoreMin.mean, 1);
  });

  it('averages the per-mission split and the new category shares', () => {
    const f0 = e.fixtures[0];
    const meanPasses = results.reduce((s, r) => s + r.fixtures[0].byMission!.quick.passes, 0) / 3;
    expect(Math.abs(f0.byMission!.quick.passes - meanPasses)).toBeLessThanOrEqual(0.05); // means are kept to 0.1
    expect(e.categories[0].passedPct!.mean).toBeGreaterThanOrEqual(e.categories[0].reachPct!.mean - 1e-9);
  });
});

describe('autosave when browser storage is full', () => {
  it('drops the image first, then the oldest saved results, keeping the newest', async () => {
    const { buildSampleProject } = await import('../domain/sample');
    const { saveWithin } = await import('../store/storageFit');
    const base = run(input());
    const results = Array.from({ length: 6 }, (_, i) => ({ ...base, id: `r${i}` }));
    const project = { ...buildSampleProject(), results };
    const limit = JSON.stringify({ ...project, results: results.slice(-2) }).length;
    let saved: typeof project | null = null;
    const notices: string[] = [];
    saveWithin(project, (p) => {
      if (JSON.stringify(p).length > limit) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      saved = p;
    }, (k) => notices.push(k));
    expect(saved!.results.map((r) => r.id)).toEqual(['r4', 'r5']);
    expect(notices).toContain('results');
  });

  it('other errors are not swallowed', async () => {
    const { buildSampleProject } = await import('../domain/sample');
    const { saveWithin } = await import('../store/storageFit');
    expect(() => saveWithin(buildSampleProject(), () => { throw new Error('boom'); }, () => {})).toThrow('boom');
  });
});
