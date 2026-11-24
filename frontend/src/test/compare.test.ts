import { describe, expect, it } from 'vitest';
import { categoryChanges, comparableResults, consistency, fixtureChanges, headlineDiffs, missionTimes, planOf } from '../analysis/compare';
import { makeObject } from '../domain/sample';
import type { FloorPlan, SimulationResult } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { meanGrids, summarise } from '../sim/ensemble';
import { room, ROOM_CATS, roomGondolas, roomScenario } from './simFixtures';

/** A full result (3 seeds) for a plan, with its layout snapshot, as the store saves it. */
function fullRun(fp: FloorPlan, id: string): SimulationResult {
  const runs = [42, 43, 44].map((seed) => {
    const sim = createSimulation({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(1, 120, 42), seed });
    sim.runToEnd();
    return sim.result();
  });
  return {
    ...runs[0], id, createdAt: id, ensemble: summarise(runs), grids: meanGrids(runs),
    layout: { layoutVersion: fp.layoutVersion, widthM: fp.widthM, depthM: fp.depthM, objects: fp.objects, zones: fp.zones, walkpaths: fp.walkpaths },
  };
}

const g = roomGondolas();
const v1 = room(g);
// v2: the gondola in zone d moves towards the entrance; a new gondola appears in zone b.
const moved = { ...g[3], x: 4.2, y: 9.4 };
const v2: FloorPlan = { ...room([g[0], g[1], g[2], moved, makeObject('gondola', 10, 4.2)]), layoutVersion: 2 };
const A = fullRun(v2, '2026-02');
const B = fullRun(v1, '2026-01');

describe('day-by-day consistency', () => {
  it('needs at least this share of days to call a direction', () => {
    expect(consistency([2, 2, 2, 2, 2], [1, 1, 1, 1, 1]).verdict).toBe('up');
    expect(consistency([2, 2, 2, 2, 0], [1, 1, 1, 1, 1]).verdict).toBe('up'); // 4 of 5 = 80%
    expect(consistency([2, 2, 2, 0, 0], [1, 1, 1, 1, 1]).verdict).toBe('mixed');
    expect(consistency([0, 0, 0, 0, 0], [1, 1, 1, 1, 1])).toMatchObject({ verdict: 'down', lower: 5, days: 5 });
    expect(consistency(undefined, [1]).verdict).toBe('none');
    expect(consistency([1], [1, 2]).verdict).toBe('none');
  });
});

describe('comparing two layouts', () => {
  it('offers earlier layouts of the same scenario with the same shoppers, newest first', () => {
    const sameLayout = { ...B, id: 'b2', createdAt: '2026-03', meta: { ...B.meta, layoutVersion: 2 } };
    const otherSeeds = { ...B, id: 'b3', createdAt: '2026-04', ensemble: { ...B.ensemble!, seeds: [1, 2, 3] } };
    expect(comparableResults(A, [A, B, sameLayout, otherSeeds]).map((r) => r.id)).toEqual(['2026-01']);
  });

  it('draws each result on its own saved layout', () => {
    expect(planOf(B, v2)!.objects.find((o) => o.id === moved.id)!.x).toBe(g[3].x);
    const { layout: _l, ...old } = B;
    expect(planOf(old as SimulationResult, v2)).toBeNull(); // older version, no snapshot
  });

  it('marks moved, new and removed fixtures, with day-by-day checks for those in both', () => {
    const fx = fixtureChanges(A, B, 'all');
    expect(fx.find((x) => x.id === moved.id)).toMatchObject({ status: 'both', moved: true });
    expect(fx.find((x) => x.id === g[0].id)).toMatchObject({ status: 'both', moved: false });
    expect(fx.filter((x) => x.status === 'new')).toHaveLength(1);
    const both = fx.filter((x) => x.status === 'both');
    for (const x of both) expect(x.c.days).toBe(3);
    // per shopper type there is no per-day data, so no verdict
    expect(fixtureChanges(A, B, 'quick').every((x) => x.c.verdict === 'none')).toBe(true);
    const removed = fixtureChanges(B, A, 'all').filter((x) => x.status === 'removed');
    expect(removed).toHaveLength(1);
  });

  it('headline, category and shopper-type comparisons pair the same days', () => {
    for (const d of headlineDiffs(A, B, 'all')) expect(d.c.days).toBe(3);
    for (const d of headlineDiffs(A, B, 'quick')) expect(d.c.days).toBe(3);
    for (const c of categoryChanges(A, B, 'all')) {
      expect(c.cPassed.days).toBe(3);
      expect(Number.isFinite(c.passedA) && Number.isFinite(c.passedB)).toBe(true);
    }
    expect(missionTimes(A, B)).toHaveLength(4);
  });

  it('a layout compared with itself has no consistent changes', () => {
    const same = { ...B, id: 'x' };
    for (const d of headlineDiffs(same, B, 'all')) expect(d.c.verdict).toBe('mixed');
    for (const x of fixtureChanges(same, B, 'all')) expect(x.c.verdict === 'mixed' || x.c.verdict === 'none').toBe(true);
  });
});
