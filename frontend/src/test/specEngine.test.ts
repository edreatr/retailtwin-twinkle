/** Engine checks against the simulation spec (A–F): mission table, groups, congestion, determinism, matched demand. */
import { describe, expect, it } from 'vitest';
import { makeObject } from '../domain/sample';
import { defaultModel, deriveMission } from '../domain/model';
import type { Category, FloorPlan, Scenario } from '../domain/types';
import { congested, createSimulation } from '../sim/engine';
import { ROOM_CATS, room, roomGondolas, roomScenario } from './simFixtures';

const run = (fp: FloorPlan, sc: Scenario, cats: Category[] = ROOM_CATS) => {
  const sim = createSimulation({ floorPlan: fp, categories: cats, scenario: sc });
  sim.runToEnd();
  return sim;
};

describe('spec C: mission table', () => {
  // stop chance = 0.30 − 0.28g, speed = 1.0 × (0.85 + 0.3g), dwell × = 0.5 + 1.5e, browsing walks = round-half-up(5(1 − g))
  const table = {
    quick: { stop: 0.048, speed: 1.12, dwell: 0.8, legs: 1, decay: 0.2, tol: 3 },
    considered: { stop: 0.076, speed: 1.09, dwell: 1.85, legs: 1, decay: 0.1, tol: 6 },
    exploratory: { stop: 0.244, speed: 0.91, dwell: 1.1, legs: 4, decay: 0.03, tol: 5 },
    social: { stop: 0.23, speed: 0.925, dwell: 1.85, legs: 4, decay: 0.15, tol: 8 },
  } as const;
  for (const [m, want] of Object.entries(table)) {
    it(`${m} reproduces the table to 3 decimals`, () => {
      const d = deriveMission(defaultModel(), m as keyof typeof table);
      expect(d.stopChance).toBeCloseTo(want.stop, 3);
      expect(d.speed).toBeCloseTo(want.speed, 3);
      expect(d.dwellMultiplier).toBeCloseTo(want.dwell, 3);
      expect(d.browsingLegs).toBe(want.legs);
      expect(d.decay).toBeCloseTo(want.decay, 3);
      expect(d.tolerance).toBe(want.tol);
    });
  }

  it('a quick trip has exactly 1 browsing walk (5 × 0.1 = 0.49999… rounds half up to 1)', () => {
    expect(deriveMission(defaultModel(), 'quick').browsingLegs).toBe(1);
  });

  it('a group walks at exactly 0.85 × the speed of the same shopper alone', () => {
    const sc = { ...roomScenario(1, 120), missionMix: { quick: 0, considered: 0, exploratory: 0, social: 100 }, model: defaultModel() };
    const fp = room(roomGondolas());
    const table = (p: number[]) => ({ quick: [1], considered: [1], exploratory: [1], social: p });
    const go = (p: number[]) => {
      const sim = createSimulation({ floorPlan: fp, categories: ROOM_CATS, scenario: sc, parties: { weekday: table(p), weekend: table(p) } });
      sim.runToEnd();
      return sim.arrivals();
    };
    const a = go([1]);
    const g = go([0, 1]); // everyone in pairs
    expect(a.length).toBeGreaterThan(50);
    expect(a.every((r) => !r.group && r.partySize === 1)).toBe(true);
    expect(g.every((r) => r.group && r.partySize === 2)).toBe(true);
    // Same people per hour: pairs arrive half as often.
    expect(Math.abs(g.length - a.length) / a.length).toBeLessThan(0.25);
    // The leader's draws (pace) match the shopper alone in arrival order, so speeds differ by exactly the slowdown.
    const leaders = g.filter((r) => r.id === r.partyId);
    leaders.forEach((r, i) => i < a.length && expect(r.speed / a[i].speed).toBeCloseTo(0.85, 9));
  });
});

describe('spec E: congestion', () => {
  it('a skip fires at exactly the tolerance, not before', () => {
    expect(congested(2, 3)).toBe(false);
    expect(congested(3, 3)).toBe(true);
    expect(congested(4, 3)).toBe(true);
  });

  it('with tolerance 1 and a stop on every pass, no fixture ever holds 2 and skips are counted', () => {
    const sc = { ...roomScenario(1, 400), missionMix: { quick: 0, considered: 0, exploratory: 100, social: 0 }, model: defaultModel() };
    sc.model.global.stopBase = { ...sc.model.global.stopBase, value: 1 };
    sc.model.global.stopGoalSlope = { ...sc.model.global.stopGoalSlope, value: 0 };
    sc.model.missions.exploratory.tolerance = { ...sc.model.missions.exploratory.tolerance, value: 1 };
    const r = run(room(roomGondolas()), sc).result();
    expect(Math.max(...r.fixtures.map((f) => f.peakOccupancy))).toBe(1);
    expect(r.counts.congestionSkips).toBeGreaterThan(0);
  });
});

describe('spec A and F: determinism and matched demand', () => {
  it('the same layout, scenario and seed give identical output', () => {
    const fp = room(roomGondolas());
    const a = run(fp, roomScenario(1, 120));
    const b = run(fp, roomScenario(1, 120));
    expect(JSON.stringify(b.result())).toBe(JSON.stringify(a.result()));
    expect(b.arrivals()).toEqual(a.arrivals());
  });

  it('the same shoppers arrive in two different layouts (times, missions, doors, speeds, groups)', () => {
    const fp = room(roomGondolas());
    const a = run(fp, roomScenario(1, 120)).arrivals();
    // Same doors (same ids), but different fixtures, moved and added, and the objects listed in another order.
    const merch = new Set(['shelf', 'gondola', 'fixture', 'table', 'counter']);
    const other = { ...fp, objects: [...fp.objects.filter((o) => !merch.has(o.kind)), makeObject('gondola', 5, 3), makeObject('gondola', 12, 3), makeObject('shelf', 17, 1), makeObject('gondola', 3, 8)].reverse() };
    const b = run(other, roomScenario(1, 120)).arrivals();
    expect(a.length).toBeGreaterThan(50);
    expect(b).toEqual(a);
  });

  it('door choice follows the door’s id, not its place in the list, and is weighted by width', () => {
    const twoDoors = (reverse: boolean) => {
      const fp = room(roomGondolas());
      fp.objects = fp.objects.filter((o) => o.kind !== 'entrance' && o.kind !== 'exit');
      const wide = { ...makeObject('entrance', 6, 12, { width: 3 }), id: 'door-a' };
      const narrow = { ...makeObject('entrance', 14, 12, { width: 1 }), id: 'door-b' };
      fp.objects.push(...(reverse ? [narrow, wide] : [wide, narrow]));
      return fp;
    };
    const a = run(twoDoors(false), roomScenario(2, 300)).arrivals();
    const b = run(twoDoors(true), roomScenario(2, 300)).arrivals();
    expect(b.map((r) => r.doorId)).toEqual(a.map((r) => r.doorId));
    const share = a.filter((r) => r.doorId === 'door-a').length / a.length;
    expect(share).toBeGreaterThan(0.68); // 3 m of the 4 m of doorway: 75 %
    expect(share).toBeLessThan(0.82);
  });

  it('swapping two categories changes their distances but not the arrival stream', () => {
    const fp = room(roomGondolas());
    const swapped = { ...fp, zones: fp.zones.map((z) => (z.categoryId === 'a' ? { ...z, categoryId: 'b' } : z.categoryId === 'b' ? { ...z, categoryId: 'a' } : z)) };
    const s1 = run(fp, roomScenario(1, 120));
    const s2 = run(swapped, roomScenario(1, 120));
    const spawn = s1.targets.spawnCells[0];
    expect(s2.fixtures.categoryMetres[0][spawn]).not.toBe(s1.fixtures.categoryMetres[0][spawn]);
    expect(s2.fixtures.categoryMetres[0][spawn]).toBe(s1.fixtures.categoryMetres[1][spawn]);
    expect(s2.arrivals()).toEqual(s1.arrivals());
  });
});

describe('spec E: category stop multiplier and dwell range', () => {
  it('neutral defaults change nothing', () => {
    const fp = room(roomGondolas());
    const neutral = ROOM_CATS.map((c) => ({ ...c, stopMultiplier: { value: 1, status: 'assumption' as const } }));
    expect(JSON.stringify(run(fp, roomScenario(1, 120), neutral).result().fixtures)).toBe(JSON.stringify(run(fp, roomScenario(1, 120)).result().fixtures));
  });

  it('a multiplier of 2 roughly doubles that category’s unplanned stops per pass; values are bounded to 0.5–2', () => {
    const fp = room(roomGondolas());
    const sc = roomScenario(3, 200);
    // Pooled over 4 seeds: one run is too noisy for a ratio of two small rates.
    const rate = (cats: Category[]) => {
      let stops = 0, passes = 0;
      for (let i = 0; i < 4; i++) {
        const c = run(fp, { ...sc, seed: sc.seed + i }, cats).result().categories.find((x) => x.categoryId === 'b')!;
        stops += c.unplannedStops;
        passes += c.passes;
      }
      return stops / passes;
    };
    const base = rate(ROOM_CATS);
    const doubled = rate(ROOM_CATS.map((c) => (c.id === 'b' ? { ...c, stopMultiplier: { value: 5, status: 'observed' as const } } : c))); // clamped to 2
    expect(doubled / base).toBeGreaterThan(1.6);
    expect(doubled / base).toBeLessThan(2.4);
  });

  it('the low and high variants use the ends of the dwell range', () => {
    const fp = room(roomGondolas());
    const cats = ROOM_CATS.map((c) => ({ ...c, dwellRange: { low: 10, high: 90 } }));
    const dwell = (v: Scenario['inputVariant']) => run(fp, { ...roomScenario(1, 120), inputVariant: v }, cats).result().meta.params.categoryWeights.map((c) => c.dwellBaselineSec);
    expect(dwell('low')).toEqual([10, 10, 10, 10]);
    expect(dwell('base')).toEqual([30, 30, 30, 30]);
    expect(dwell('high')).toEqual([90, 90, 90, 90]);
  });
});

describe('spec F: heatmaps are the mean over seeds', () => {
  it('a full run stores the cell-by-cell mean of every replication', async () => {
    const { ensembleJob } = await import('../sim/ensemble');
    const fp = room(roomGondolas());
    const sc = roomScenario(1, 120);
    const job = ensembleJob({ floorPlan: fp, categories: ROOM_CATS, scenario: sc }, 3, 100000, { id: 'r', createdAt: '' });
    let step = job.next();
    while (!step.done) step = job.next();
    const r = step.value;
    const singles = [0, 1, 2].map((i) => run(fp, { ...sc, seed: sc.seed + i }).result().grids.footfall);
    expect(r.grids.seeds).toBe(3);
    r.grids.footfall.forEach((v, i) => expect(v).toBeCloseTo((singles[0][i] + singles[1][i] + singles[2][i]) / 3, 9));
  });
});

describe('zone names are labels; the category under a zone drives behaviour', () => {
  it('renaming every zone (and fixture) gives an identical result', () => {
    const fp = room(roomGondolas());
    const renamed = { ...fp, zones: fp.zones.map((z, i) => ({ ...z, name: `Totally different ${i}`, description: 'notes' })), objects: fp.objects.map((o) => ({ ...o, name: `${o.name} renamed` })) };
    const a = run(fp, roomScenario(1, 120)).result();
    const b = run(renamed, roomScenario(1, 120)).result();
    expect(b.categories).toEqual(a.categories);
    expect(b.counts).toEqual(a.counts);
    expect(b.fixtures.map(({ name: _n, ...f }) => f)).toEqual(a.fixtures.map(({ name: _n, ...f }) => f));
  });

  it('giving a zone another category changes where shoppers go', () => {
    const fp = room(roomGondolas());
    const swapped = { ...fp, zones: fp.zones.map((z) => (z.categoryId === 'a' ? { ...z, categoryId: 'd' } : z.categoryId === 'd' ? { ...z, categoryId: 'a' } : z)) };
    const a = run(fp, roomScenario(1, 120)).result();
    const b = run(swapped, roomScenario(1, 120)).result();
    expect(b.fixtures.map((f) => f.stops)).not.toEqual(a.fixtures.map((f) => f.stops));
  });

  it('a category’s properties (weight, stop multiplier), not its name, set how much it draws', () => {
    const fp = room(roomGondolas());
    const renamedCats = ROOM_CATS.map((c) => ({ ...c, name: `${c.name} (renamed)` }));
    const a = run(fp, roomScenario(1, 120)).result();
    expect(run(fp, roomScenario(1, 120), renamedCats).result().counts).toEqual(a.counts);
    const heavier = ROOM_CATS.map((c) => (c.id === 'd' ? { ...c, weight: 60 } : c.id === 'a' ? { ...c, weight: 10 } : c));
    const h = run(fp, roomScenario(1, 120), heavier).result();
    const draws = (r: typeof a, id: string) => r.categories.find((c) => c.categoryId === id)!.targetDraws;
    expect(draws(h, 'd')).toBeGreaterThan(draws(a, 'd'));
  });
});

describe('category pull from zoned floor area (Huff 1963)', () => {
  it('weights are each category’s share of zoned area; a bigger zone draws more shoppers; popularity % is then unused', async () => {
    const { runWeights, categoryAreas } = await import('../sim/inputs');
    const fp = room(roomGondolas());
    const areas = categoryAreas(ROOM_CATS, fp.zones);
    const w = runWeights(ROOM_CATS, fp.zones, 'area', 'base');
    w.forEach((v, i) => expect(v).toBeCloseTo((areas[i] / areas.reduce((s, x) => s + x, 0)) * 100, 9));
    // widen zone d (same fixtures inside): its category now pulls more
    const wider = { ...fp, zones: fp.zones.map((z) => (z.categoryId === 'd' ? { ...z, width: z.width + 6, x: z.x + 3 } : z)) };
    const draws = (plan: FloorPlan) => {
      const sim = createSimulation({ floorPlan: plan, categories: ROOM_CATS, scenario: roomScenario(2, 150), weightBasis: 'area' });
      sim.runToEnd();
      return sim.result().categories.find((c) => c.categoryId === 'd')!.targetDraws;
    };
    expect(draws(wider)).toBeGreaterThan(draws(fp));
    const heavier = ROOM_CATS.map((c) => (c.id === 'd' ? { ...c, weight: 90 } : c));
    const a = createSimulation({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(1, 120), weightBasis: 'area' });
    const b = createSimulation({ floorPlan: fp, categories: heavier, scenario: roomScenario(1, 120), weightBasis: 'area' });
    a.runToEnd(); b.runToEnd();
    expect(b.result().counts).toEqual(a.result().counts);
  });
});

describe('personal space: nobody stands on anyone, walkers go round people browsing', () => {
  const census = (separation: boolean) => {
    const sim = createSimulation({ floorPlan: room(roomGondolas()), categories: ROOM_CATS, scenario: roomScenario(2, 300), separation });
    let frames = 0, withOverlap = 0, stoppedPairs = 0;
    while (!sim.done) {
      sim.step(4);
      const a = sim.snapshot();
      frames++;
      let any = false;
      for (let i = 0; i < a.length; i++)
        for (let j = i + 1; j < a.length; j++)
          if (Math.hypot(a[i].x - a[j].x, a[i].y - a[j].y) < 0.4) {
            any = true;
            if (a[i].status === 'browsing' && a[j].status === 'browsing') stoppedPairs++;
          }
      if (any) withOverlap++;
    }
    return { share: withOverlap / frames, stoppedPairs, r: sim.result() };
  };

  it('in a crowded room no one stops on top of anyone, overlaps are well below no personal space, and everyone leaves', () => {
    const on = census(true);
    const off = census(false);
    expect(on.stoppedPairs).toBe(0); // a stop needs a free standing spot, else it is a congestion skip
    expect(on.share).toBeLessThan(off.share * 0.75); // what is left: brushing past in aisles too narrow for 40 cm
    expect(on.r.counts.stuck).toBe(0);
    expect(on.r.counts.finished + on.r.counts.balked).toBe(on.r.counts.arrived);
  });
});

describe('nobody gets stuck behind people browsing', () => {
  it('in a crowded room with a narrow gap, no walker stands still for more than a few seconds', () => {
    const narrow = room([...roomGondolas(), makeObject('gondola', 10, 7.2, { width: 2.4, depth: 0.9 }), makeObject('gondola', 10, 9.0, { width: 2.4, depth: 0.9 })]);
    const sim = createSimulation({ floorPlan: narrow, categories: ROOM_CATS, scenario: roomScenario(2, 300) });
    const last = new Map<number, { x: number; y: number; still: number }>();
    let worst = 0;
    while (!sim.done) {
      sim.step(1);
      for (const a of sim.snapshot()) {
        const p = last.get(a.id);
        const walking = a.status === 'moving' || a.status === 'exiting';
        const still = walking && p && Math.hypot(a.x - p.x, a.y - p.y) < 0.05 ? p.still + 0.5 : 0;
        worst = Math.max(worst, still);
        last.set(a.id, { x: a.x, y: a.y, still });
      }
    }
    // Held up: after 1 s a detour or the browser scooting; after 3 s a squeeze past. Before this rule: 35–50 s.
    expect(worst).toBeLessThanOrEqual(5);
    expect(sim.result().counts.stuck).toBe(0);
  });
});
