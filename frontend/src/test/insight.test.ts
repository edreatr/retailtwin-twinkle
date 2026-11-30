import { describe, expect, it } from 'vitest';
import { categoryRows, diagnose, fixtureRows, hasExposure, headline, typical, visitorsOf, type FixtureRow } from '../analysis/insight';
import { RAMPS, rampAt } from '../analysis/ShopperMap';
import { MISSION_ORDER } from '../domain/missions';
import type { SimulationResult } from '../domain/types';
import { createSimulation, type SimulationInput } from '../sim/engine';
import { meanGrids, summarise } from '../sim/ensemble';
import { room, ROOM_CATS, roomGondolas, roomScenario } from './simFixtures';

const run = (seed: number): SimulationResult => {
  const input: SimulationInput = { floorPlan: room(roomGondolas()), categories: ROOM_CATS, scenario: roomScenario(1, 120, seed) };
  const sim = createSimulation(input);
  sim.runToEnd();
  return sim.result();
};
const results = [42, 43, 44].map(run);
const full: SimulationResult = { ...results[0], ensemble: summarise(results), grids: meanGrids(results) };

describe('shopper filter', () => {
  it('exposure is a share of that shopper type, and mission visitors add up to everyone', () => {
    const total = MISSION_ORDER.reduce((s, m) => s + visitorsOf(full, m), 0);
    expect(total).toBeCloseTo(visitorsOf(full, 'all'), 6);
    for (const f of ['all', ...MISSION_ORDER] as const) {
      for (const x of fixtureRows(full, f)) {
        expect(x.passedPct).toBeGreaterThanOrEqual(0);
        expect(x.passedPct).toBeLessThanOrEqual(100.0001);
      }
    }
  });

  it('mission rows add up to the all-shopper passes and stops (means, to rounding)', () => {
    const all = fixtureRows(full, 'all');
    const per = MISSION_ORDER.map((m) => fixtureRows(full, m));
    all.forEach((x, k) => {
      const passes = per.reduce((s, rows) => s + rows[k].passes, 0);
      const stops = per.reduce((s, rows) => s + rows[k].stops, 0);
      expect(Math.abs(passes - x.passes)).toBeLessThan(0.5);
      expect(Math.abs(stops - x.stops)).toBeLessThan(0.5);
    });
  });

  it('gives an all-shopper range across days from the per-seed data', () => {
    const x = fixtureRows(full, 'all').find((r) => r.passes > 0)!;
    expect(x.passedPctRange).toBeDefined();
    expect(x.passedPctRange![0]).toBeLessThanOrEqual(x.passedPct + 1e-9);
    expect(x.passedPctRange![1]).toBeGreaterThanOrEqual(x.passedPct - 1e-9);
  });

  it('headline numbers switch to the shopper type; quick-trip time stays the same', () => {
    const all = headline(full, 'all');
    const q = headline(full, 'quick');
    expect(q.visitors.mean).toBeLessThan(all.visitors.mean);
    expect(q.timeInStoreMin.mean).toBeCloseTo(q.quickTripMin.mean, 6);
    expect(headline(full, 'social').quickTripMin.mean).toBe(all.quickTripMin.mean);
  });

  it('category walked-past is at least stopped, for everyone and per type', () => {
    for (const f of ['all', ...MISSION_ORDER] as const)
      for (const c of categoryRows(full, f)) expect(c.passedPct + 1e-6).toBeGreaterThanOrEqual(c.stoppedPct);
  });

  it('older results are flagged instead of showing zeros', () => {
    const old: SimulationResult = { ...results[0], fixtures: results[0].fixtures.map(({ shoppersPassed: _s, byMission: _b, ...f }) => f) };
    expect(hasExposure(old)).toBe(false);
    expect(Number.isNaN(fixtureRows(old, 'all')[0].passedPct)).toBe(true);
  });
});

describe('diagnosis', () => {
  const base: FixtureRow = {
    id: 'f', name: 'F', categoryId: 'a', passes: 100, passedPct: 40, plannedStops: 5, unplannedStops: 10, stops: 15, stopsPerPass: 0.1,
    skips: 0, skipsEveryRun: false, avgDwellSec: 30, peak: 2, unreachable: false, quickShareOfPasses: 0.3,
  };
  const t = { passedPct: 40, stopsPerPass: 0.1, quickShareOfPasses: 0.3 };
  it('points at the right action', () => {
    expect(diagnose({ ...base, unreachable: true }, t, false).kind).toBe('unreachable');
    expect(diagnose({ ...base, skipsEveryRun: true, skips: 4 }, t, false).kind).toBe('crowded');
    expect(diagnose({ ...base, passedPct: 10 }, t, false).kind).toBe('unseen');
    expect(diagnose({ ...base, passedPct: 50 }, t, false).kind).toBe('well-placed');
    expect(diagnose({ ...base, passedPct: 30 }, t, false).kind).toBe('average');
    expect(diagnose({ ...base, passedPct: NaN }, t, false).kind).toBe('no-data');
  });
  it('explains "many pass, few stop" by who passes when quick-trip shoppers dominate', () => {
    const d = diagnose({ ...base, passedPct: 60, stopsPerPass: 0.02, quickShareOfPasses: 0.7 }, t, false);
    expect(d.kind).toBe('passed-not-stopped');
    expect(d.detail).toMatch(/quick-trip/);
    expect(diagnose({ ...base, passedPct: 60, stopsPerPass: 0.02 }, t, false).detail).toMatch(/every display alike/);
  });
  it('typical is the median of reachable fixtures', () => {
    const rows = [10, 20, 30, 40, 99].map((p, i) => ({ ...base, id: `f${i}`, passedPct: p, unreachable: i === 4 }));
    expect(typical(rows).passedPct).toBe(25);
  });
});

describe('map colours', () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  it('the fixture ramp gets steadily darker', () => {
    for (const ramp of [RAMPS.exposure]) {
      const ls = Array.from({ length: 21 }, (_, i) => lum(rampAt(ramp, i / 20)));
      for (let i = 1; i < ls.length; i++) expect(ls[i]).toBeLessThanOrEqual(ls[i - 1] + 1e-9);
    }
  });
});
