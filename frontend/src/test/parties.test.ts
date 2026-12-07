/** Parties: shoppers who come together arrive, walk, stop and leave together; the people still add up. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MIX } from '../domain/model';
import { builtInGroups, groupSizes, meanParty, partyProbs, partyTable, presetGroups, storeGroupShare, type PartyTable } from '../domain/parties';
import type { MissionType } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { ROOM_CATS, room, roomGondolas, roomScenario } from './simFixtures';

const all = (p: number[]): PartyTable => ({ quick: p, considered: p, exploratory: p, social: p });
const sim = (parties: PartyTable | null, hours = 2, rate = 150, mix?: Record<MissionType, number>) => {
  const sc = { ...roomScenario(hours, rate), ...(mix && { missionMix: mix }) };
  return createSimulation({ floorPlan: room(roomGondolas()), categories: ROOM_CATS, scenario: sc, ...(parties && { parties: { weekday: parties, weekend: parties } }) });
};

describe('party sizes from people-based shares', () => {
  it('group sizes fall off from pairs and average what was asked', () => {
    for (const avg of [2, 2.3, 2.7, 3.5]) {
      const q = groupSizes(avg);
      expect(q.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
      expect(q.reduce((s, v, i) => s + v * (i + 2), 0)).toBeCloseTo(avg, 3);
      if (avg < 3) expect(q[0]).toBeGreaterThan(q[1]); // pairs most common
    }
  });

  it('the share of people who come with someone is the share asked for', () => {
    for (const g of [{ inGroups: 0.15, avgSize: 2.3 }, { inGroups: 0.5, avgSize: 2.5 }, { inGroups: 0.95, avgSize: 2.7 }]) {
      const p = partyProbs(g);
      const people = p.map((v, i) => v * (i + 1));
      const total = people.reduce((s, v) => s + v, 0);
      expect(1 - people[0] / total).toBeCloseTo(g.inGroups, 6);
      expect(meanParty(p)).toBeGreaterThanOrEqual(1);
    }
  });

  it('built-in store-wide shares stay inside what has been observed', () => {
    const share = (kind: 'errand' | 'mixed' | 'leisure', weekend = false, preset: 'normal' | 'collab' = 'normal') => {
      const ctx = { retailType: 'custom' as const, storeKind: kind };
      return storeGroupShare(builtInGroups({ preset, missionMix: DEFAULT_MIX }, ctx, weekend ? 'weekend' : 'weekday'), DEFAULT_MIX);
    };
    // However groups are tilted, the whole store never passes the study's 55% (weekday) and 70% (Saturday).
    expect(share('leisure', false, 'collab')).toBeLessThanOrEqual(0.55 + 1e-9);
    expect(share('leisure', true, 'collab')).toBeLessThanOrEqual(0.7 + 1e-9);
    expect(share('errand')).toBeLessThan(0.25);
    expect(share('mixed')).toBeGreaterThan(0.3);
    expect(share('mixed')).toBeLessThanOrEqual(0.55 + 1e-9); // shopping street, working day: 55% (Moussaïd et al. 2010)
    expect(share('leisure', true)).toBeLessThan(0.75); // Saturday: 70%
    expect(share('leisure', true)).toBeGreaterThan(share('leisure'));
    expect(share('leisure')).toBeGreaterThanOrEqual(share('mixed'));
  });
});

describe('parties in the simulation', () => {
  it('the same people come: groups arrive less often, the totals and the mission mix in people stay', () => {
    const mix = { quick: 40, considered: 30, exploratory: 20, social: 10 };
    const alone = sim(null, 6, 200, mix);
    alone.runToEnd();
    const table = partyTable(presetGroups('leisure', 'festive'));
    const grouped = sim(table, 6, 200, mix);
    grouped.runToEnd();
    const a = alone.result().counts, g = grouped.result().counts;
    expect(Math.abs(g.arrived - a.arrived) / a.arrived).toBeLessThan(0.1); // people per hour unchanged (Poisson noise)
    expect(g.parties).toBeLessThan(g.arrived * 0.85); // fewer parties than people
    expect(a.parties).toBe(a.arrived);
    const byMission = grouped.result().missions;
    for (const m of Object.keys(mix) as MissionType[]) expect(Math.abs((byMission[m].arrived / g.arrived) * 100 - mix[m])).toBeLessThan(5);
  });

  it('a party walks together: companions stay within a couple of metres of their leader', () => {
    const s = sim(all([0, 0.6, 0.4]), 1, 120);
    let near = 0, frames = 0;
    while (!s.done) {
      s.step(2);
      const snap = s.snapshot();
      const byId = new Map(snap.map((a) => [a.id, a]));
      for (const a of snap) {
        if (a.party === undefined || a.party < 0 || a.party === a.id) continue;
        const L = byId.get(a.party);
        if (!L || a.status === 'exiting' || L.status === 'exiting') continue;
        frames++;
        if (Math.hypot(a.x - L.x, a.y - L.y) < 2.5) near++;
      }
    }
    expect(frames).toBeGreaterThan(500);
    expect(near / frames).toBeGreaterThan(0.9);
  });

  it('companions stop with their leader and count towards the crowd; everyone leaves', () => {
    const s = sim(all([0, 1]), 2, 200);
    let leaderStops = 0, together = 0;
    while (!s.done) {
      s.step(2);
      const snap = s.snapshot();
      const byId = new Map(snap.map((a) => [a.id, a]));
      for (const a of snap) {
        if (a.party === undefined || a.party === a.id || a.party < 0) continue;
        const L = byId.get(a.party);
        if (L?.status !== 'browsing') continue;
        leaderStops++;
        if (a.status === 'browsing' || Math.hypot(a.x - L.x, a.y - L.y) < 2) together++;
      }
    }
    const r = s.result();
    expect(leaderStops).toBeGreaterThan(100);
    expect(together / leaderStops).toBeGreaterThan(0.9);
    // Both members of a pair stop, so stops per person stay close to the alone case rather than halving.
    expect(r.avgStops).toBeGreaterThan(1);
    expect(r.counts.stuck).toBe(0);
    expect(r.counts.finished + r.counts.balked).toBe(r.counts.arrived);
    const grid = r.grids.dwell.reduce((t, v) => t + v, 0);
    expect(grid).toBeCloseTo(r.fixtures.reduce((t, f) => t + f.avgDwellSec * f.stops, 0), 3);
  });

  it('is deterministic for a seed', () => {
    const a = sim(all([0.5, 0.3, 0.2]), 1, 150);
    const b = sim(all([0.5, 0.3, 0.2]), 1, 150);
    a.runToEnd();
    b.runToEnd();
    expect(b.result().counts).toEqual(a.result().counts);
  });
});
