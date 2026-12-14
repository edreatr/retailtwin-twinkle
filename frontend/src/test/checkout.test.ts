/** Checkout counters: who walks to one, and how its position changes what shoppers pass on the way. Not sales. */
import { describe, expect, it } from 'vitest';
import { CHECKOUT_RATE, checkoutShare, partyCheckoutChance } from '../domain/checkout';
import { layoutChecks } from '../domain/progress';
import { makeObject } from '../domain/sample';
import { createSimulation, QUEUE_PATIENCE_MAX_SEC } from '../sim/engine';
import { lineOfSight, walkableAt } from '../sim/path';
import type { FloorPlanObject, StoreContext } from '../domain/types';
import { ROOM_CATS, makeZone, room, roomGondolas, roomScenario } from './simFixtures';

const run = (rate: number | undefined, extra: FloorPlanObject[], hours = 2, perHour = 120, parties?: number[]) => {
  const p = parties ?? [1];
  const s = createSimulation({
    floorPlan: room([...roomGondolas(), ...extra]), categories: ROOM_CATS, scenario: roomScenario(hours, perHour), checkoutRate: rate,
    parties: { weekday: { quick: p, considered: p, exploratory: p, social: p }, weekend: { quick: p, considered: p, exploratory: p, social: p } },
  });
  s.runToEnd();
  return s;
};
const runSeed = (rate: number, extra: FloorPlanObject[], seed: number) => {
  const s = createSimulation({ floorPlan: room([...roomGondolas(), ...extra]), categories: ROOM_CATS, scenario: roomScenario(3, 100, seed), checkoutRate: rate });
  s.runToEnd();
  return s;
};
const east = () => makeObject('checkout', 17, 10.6, { id: 'k-east' });
const west = () => makeObject('checkout', 3, 10.6, { id: 'k-west' });

describe('checkout share', () => {
  const ctx = (over: Partial<StoreContext>) => ({ retailType: 'fashion', categoryEstimate: null, ...over }) as StoreContext;

  it('built in by kind of store, from published conversion ranges', () => {
    expect(checkoutShare(ctx({ retailType: 'grocery' })).rate).toBe(CHECKOUT_RATE.errand);
    expect(checkoutShare(ctx({ retailType: 'fashion' })).rate).toBe(CHECKOUT_RATE.leisure);
    expect(checkoutShare(ctx({ retailType: 'electronics' })).rate).toBe(CHECKOUT_RATE.mixed);
    expect(CHECKOUT_RATE.errand).toBeGreaterThan(CHECKOUT_RATE.leisure);
    expect(CHECKOUT_RATE.leisure).toBeGreaterThan(CHECKOUT_RATE.mixed);
  });

  it('a custom store type uses the AI estimate; a built-in type ignores it', () => {
    const est = { checked: true, signature: 's', status: 'ai-suggested', model: 'm', generatedAt: '', warnings: [], error: null, checkoutPct: 42, checkoutRationale: 'Why.' } as StoreContext['categoryEstimate'];
    expect(checkoutShare(ctx({ retailType: 'custom', categoryEstimate: est }))).toMatchObject({ rate: 0.42, source: 'ai-suggested' });
    expect(checkoutShare(ctx({ retailType: 'fashion', categoryEstimate: est })).source).toBe('built-in');
    expect(checkoutShare(ctx({ retailType: 'custom', categoryEstimate: { ...est!, checkoutPct: null } })).source).toBe('built-in');
  });

  it('a group goes if anyone in it buys', () => {
    expect(partyCheckoutChance(0.2, 1)).toBeCloseTo(0.2, 9);
    expect(partyCheckoutChance(0.2, 2)).toBeCloseTo(0.36, 9);
    expect(partyCheckoutChance(0, 3)).toBe(0);
  });
});

describe('checkout counter is required', () => {
  it('a layout without one cannot run', () => {
    const p = { floorPlan: room(roomGondolas()), context: { categories: ROOM_CATS } } as Parameters<typeof layoutChecks>[0];
    expect(layoutChecks(p).find((c) => c.id === 'checkout')?.status).toBe('fail');
    const q = { ...p, floorPlan: room([...roomGondolas(), east()]) };
    expect(layoutChecks(q).find((c) => c.id === 'checkout')?.status).toBe('pass');
  });
});

describe('walking to the checkout', () => {
  it('the share decides who goes: all, none, or about the share', () => {
    // Everyone heads to pay; with one counter some find the line too long (they are counted as giving up).
    const all = run(1, [east()]).result().counts;
    expect(all.checkouts).toBeLessThanOrEqual(all.entered);
    expect(all.checkouts! + (all.checkoutGaveUp ?? 0)).toBeGreaterThanOrEqual(all.entered);
    expect(run(0, [east()]).result().counts.checkouts).toBe(0);
    expect(run(1, []).result().counts.checkouts).toBe(0); // no counter on the plan: nobody goes
    const some = run(0.3, [east()], 4, 150).result().counts;
    expect(some.checkouts! / some.entered).toBeGreaterThan(0.22);
    expect(some.checkouts! / some.entered).toBeLessThan(0.38);
  });

  it('everyone still leaves, and the same shoppers arrive whatever the share', () => {
    const a = run(0, [east()]);
    const b = run(1, [east()]);
    const r = b.result().counts;
    expect(r.finished + r.balked).toBe(r.arrived);
    expect(r.stuck).toBe(0);
    const strip = (x: ReturnType<typeof a.arrivals>) => x.map(({ buys: _b, doorId: _d, ...rest }) => rest); // door ids are fresh per test room
    expect(strip(b.arrivals())).toEqual(strip(a.arrivals()));
  });

  it('groups pay together', () => {
    const s = run(1, [east()], 2, 120, [0, 1]);
    const c = s.result().counts;
    expect(c.parties).toBeLessThan(c.arrived);
    // Whole parties: a group goes to the line (or gives up on it) together, so the counts stay even-sized.
    expect(c.checkouts! + (c.checkoutGaveUp ?? 0)).toBeGreaterThanOrEqual(c.entered);
    expect(c.checkouts! % 2).toBe(0);
  });

  it('nobody waits in line longer than they will: past their patience they leave without paying', () => {
    const r = run(1, [east()]).result();
    expect(r.checkout!.maxWaitSec).toBeLessThanOrEqual(QUEUE_PATIENCE_MAX_SEC + 1);
    expect(r.checkout!.gaveUp).toBeGreaterThan(0); // one counter, everyone buying: the line is too long for some
    expect(r.counts.timeouts).toBe(0);
  });

  it('moving the counter changes which zones shoppers pass on the way', () => {
    // Zone d's gondola stands in the west; a counter in the west takes payers past it, one in the east does not.
    // A realistic share (one counter serves about 99 parties an hour), averaged over a few seeds.
    const passesD = (k: FloorPlanObject) => [1, 2, 3].reduce((s, seed) => s + runSeed(0.4, [k], seed).result().categories.find((c) => c.categoryId === 'd')!.passes, 0);
    expect(passesD(west())).toBeGreaterThan(passesD(east()) * 1.15);
  });
});

describe('checkout queue', () => {
  const busy = (extra: FloorPlanObject[], rate = 0.8, perHour = 150, seed = 7) => {
    const s = createSimulation({ floorPlan: room([...roomGondolas(), ...extra]), categories: ROOM_CATS, scenario: roomScenario(2, perHour, seed), checkoutRate: rate });
    return s;
  };

  it('the line runs out from the counter over walkable floor, never through walls or fixtures', () => {
    const s = busy([east(), makeObject('gondola', 17, 8.95, { id: 'g-near' })]);
    const line = s.targets.checkouts[0].queue;
    expect(line.length).toBeGreaterThan(4);
    for (let i = 0; i < line.length; i++) {
      expect(walkableAt(s.grid, line[i].x, line[i].y)).toBe(true);
      if (i) {
        expect(Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y)).toBeCloseTo(0.5, 5);
        expect(lineOfSight(s.grid, line[i - 1], line[i])).toBe(true);
      }
    }
  });

  it('one party pays at a time; when it gets busy a queue forms and everyone is still served', () => {
    const s = busy([east()]);
    let maxPaying = 0;
    while (!s.done) {
      s.step(4);
      maxPaying = Math.max(maxPaying, new Set(s.snapshot().filter((a) => a.checkout === 'paying').map((a) => a.party !== undefined && a.party >= 0 ? a.party : a.id)).size);
    }
    expect(maxPaying).toBe(1);
    const r = s.result();
    expect(r.checkout!.peakQueue).toBeGreaterThan(2);
    expect(r.checkout!.avgWaitSec).toBeGreaterThan(30);
    expect(r.counts.finished + r.counts.balked).toBe(r.counts.arrived);
    expect(r.counts.stuck).toBe(0);
  });

  it('a second counter shortens the wait, and shoppers use both', () => {
    const one = busy([east()]);
    one.runToEnd();
    const two = busy([east(), west()]);
    two.runToEnd();
    const c2 = two.result().checkout!;
    expect(c2.avgWaitSec).toBeLessThan(one.result().checkout!.avgWaitSec * 0.6);
    expect(Math.min(...c2.counters.map((k) => k.parties))).toBeGreaterThan(5);
  });

  it('shoppers look at what is beside the queue; the heatmap still matches the fixtures', () => {
    // A gondola right beside the east counter's line.
    const side = makeObject('gondola', 17, 8.95, { id: 'g-near' });
    const zones = [makeZone('a', 0.3, 0.3, 6.5, 5), makeZone('b', 6.8, 0.3, 13.2, 5), makeZone('c', 13.5, 0.3, 19.7, 5), makeZone('d', 0.3, 5.5, 6.5, 10), { ...makeZone('c', 14.5, 7.8, 19.5, 9.4), id: 'z-c2' }];
    const s = createSimulation({ floorPlan: room([...roomGondolas(), east(), side], zones), categories: ROOM_CATS, scenario: roomScenario(2, 150, 7), checkoutRate: 0.5 });
    s.runToEnd();
    const r = s.result();
    const near = r.fixtures.find((f) => f.fixtureId === 'g-near');
    expect(near).toBeDefined();
    // Compared with nobody queueing: the shelf beside the line gets far more looks, and more time.
    const none = createSimulation({ floorPlan: room([...roomGondolas(), east(), side], zones), categories: ROOM_CATS, scenario: roomScenario(2, 150, 7), checkoutRate: 0 });
    none.runToEnd();
    const base = none.result().fixtures.find((f) => f.fixtureId === 'g-near')!;
    expect(near!.unplannedStops).toBeGreaterThan(base.unplannedStops * 1.5 + 5);
    expect(near!.avgDwellSec * near!.stops).toBeGreaterThan(base.avgDwellSec * base.stops * 1.25);
    // The stopping map is browsing time only (looks from the queue included), with or without a checkout queue.
    const sum = (g: number[]) => g.reduce((t, v) => t + v, 0);
    const fixTime = (rr: typeof r) => rr.fixtures.reduce((t, f) => t + f.avgDwellSec * f.stops, 0);
    const nb = none.result();
    expect(sum(nb.grids.dwell)).toBeCloseTo(fixTime(nb), 3);
    expect(sum(r.grids.dwell)).toBeCloseTo(fixTime(r), 3);
  });

  it('the stopping map leaves out the checkout queue: buyers are sent there, not drawn to it', () => {
    const fp = room([...roomGondolas(), east()]);
    const s = createSimulation({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(2, 150, 3), checkoutRate: 0.5 });
    s.runToEnd();
    const r = s.result();
    const { cols, cell } = r.grids;
    const counter = fp.objects.find((o) => o.kind === 'checkout')!;
    const near = r.grids.dwell.reduce((t, v, i) => {
      const x = ((i % cols) + 0.5) * cell, y = (Math.floor(i / cols) + 0.5) * cell;
      return Math.hypot(x - counter.x, y - counter.y) < 3 ? t + v : t;
    }, 0);
    expect(r.checkout!.parties).toBeGreaterThan(0);
    expect(near).toBeLessThan(r.checkout!.parties * 30 * 0.1); // queueing and paying are not on it
  });
});
