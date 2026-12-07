import { describe, expect, it } from 'vitest';
import {
  designNotes, difference, gridOf, HEAT_RAMP, heatScale, kpiDifferences, kpis, matchedDemand, rampColor, resultCsv, shareDifferences, topCells, weightShares,
} from '../analysis/analysis';
import { MISSION_ORDER } from '../domain/missions';
import { replicationSeeds, summarise } from '../sim/ensemble';
import { makeObject } from '../domain/sample';
import type { SimulationResult } from '../domain/types';
import { createSimulation, type SimulationInput } from '../sim/engine';
import { room, ROOM_CATS, roomGondolas, roomScenario, wall } from './simFixtures';

const run = (input: SimulationInput): SimulationResult => {
  const sim = createSimulation(input);
  sim.runToEnd();
  return sim.result();
};
const base = () => ({ floorPlan: room(roomGondolas()), categories: ROOM_CATS, scenario: roomScenario(1, 150) });

/** Relative luminance, to check the ramp gets darker. */
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('heatmap scale', () => {
  it('ramp runs from the lightest to the darkest step and gets steadily darker', () => {
    expect(rampColor(0)).toBe(HEAT_RAMP[0]);
    expect(rampColor(1)).toBe(HEAT_RAMP[HEAT_RAMP.length - 1]);
    const ls = Array.from({ length: 21 }, (_, i) => lum(rampColor(i / 20)));
    for (let i = 1; i < ls.length; i++) expect(ls[i]).toBeLessThanOrEqual(ls[i - 1] + 1e-9);
  });

  it('leaves zero cells unpainted and caps at the 99th percentile so one extreme cell does not wash out the rest', () => {
    const values = [0, 0, ...Array.from({ length: 200 }, (_, i) => i + 1), 10_000];
    const s = heatScale(values);
    expect(s.color(0)).toBeNull();
    expect(s.max).toBe(10_000);
    expect(s.capped).toBe(true);
    expect(s.cap).toBeLessThan(250);
    expect(s.color(10_000)).toBe(HEAT_RAMP[HEAT_RAMP.length - 1]);
    expect(s.color(1)).not.toBeNull();
    expect(heatScale([0, 0]).color(5)).toBeNull();
  });

  it('busiest cells come back highest first with their plan coordinates', () => {
    const r = run(base());
    const top = topCells(r, 'footfall', 3);
    expect(top).toHaveLength(3);
    expect(top[0].value).toBeGreaterThanOrEqual(top[1].value);
    const g = gridOf(r, 'footfall')!;
    expect(top[0].value).toBe(Math.max(...g));
    expect(top[0].x).toBeGreaterThan(0);
    expect(top[0].x).toBeLessThan(r.grids.cols * r.grids.cell);
  });

  it('a result missing a grid simply has no layer for it', () => {
    const r = run(base());
    const old = { ...r, grids: { ...r.grids, dwell: undefined as unknown as number[] } };
    expect(gridOf(old, 'dwell')).toBeNull();
    expect(gridOf(old, 'footfall')).not.toBeNull();
  });
});

describe('KPIs', () => {
  it('time in store is the finished-shopper-weighted average across missions; weights are shares of the run-time weights', () => {
    const r = run(base());
    const k = kpis(r);
    const fin = Object.values(r.missions).reduce((s, m) => s + m.finished, 0);
    const t = Object.values(r.missions).reduce((s, m) => s + m.avgTimeInStoreSec * m.finished, 0) / fin / 60;
    expect(k.avgTimeInStoreMin.mean).toBeCloseTo(t, 9);
    expect(k.visitors).toEqual({ mean: r.counts.entered, min: r.counts.entered, max: r.counts.entered });
    const ws = weightShares(r);
    expect([...ws.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(100, 9);
    expect(ws.get('a')).toBeCloseTo(40, 9);
  });
});

/** n replications of one input, summarised like the worker does. */
const replicate = (input: SimulationInput, n: number) => {
  const runs = replicationSeeds(input.scenario.seed, n).map((seed) => {
    const sim = createSimulation({ ...input, seed });
    sim.runToEnd();
    return sim.result();
  });
  return { ...runs[0], ensemble: summarise(runs) };
};

describe('design notes', () => {
  it('flags unreachable fixtures and turned-away shoppers as warnings, first', () => {
    const fp = room([...roomGondolas(), wall(6.6, 2.65, 5, 90), wall(3.4, 5.1, 6.6, 0)]); // seals zone a
    const r = run({ floorPlan: fp, categories: ROOM_CATS, scenario: { ...roomScenario(1, 400), maxConcurrent: 4 } });
    const notes = designNotes(r, ROOM_CATS, fp);
    const ids = notes.map((o) => o.id);
    expect(ids).toContain('unreachable');
    expect(ids).toContain('balked');
    const firstInfo = notes.findIndex((o) => o.tone === 'info');
    expect(notes.slice(0, firstInfo).every((o) => o.tone === 'warn')).toBe(true);
    for (const o of notes.filter((x) => x.tone === 'warn')) expect(o.change ?? '', o.id).not.toBe('');
  });

  it('flags fixtures that turn shoppers away in every replication, with a change to try', () => {
    const sc = roomScenario(1, 600);
    const model = JSON.parse(JSON.stringify(sc.model));
    for (const m of MISSION_ORDER) model.missions[m].tolerance.value = 1;
    const r = replicate({ ...base(), scenario: { ...sc, model, maxConcurrent: 1000 } }, 3);
    const crowd = designNotes(r, ROOM_CATS, null).filter((o) => o.id.startsWith('crowd-'));
    expect(crowd.length).toBeGreaterThan(0);
    for (const o of crowd) {
      expect(o.evidence).toMatch(/skipped stops \(per run, mean of 3 replications/);
      expect(o.change).toMatch(/frontage|aisle|route/);
    }
  });

  it('notes a demand gap only when every replication is on the same side of the demand share', () => {
    const sc = roomScenario(2, 200);
    const model = JSON.parse(JSON.stringify(sc.model));
    for (const m of MISSION_ORDER) model.missions[m].decay.value = 1; // distance dominates: the layout pulls shares
    const r = replicate({ ...base(), scenario: { ...sc, model } }, 3);
    const gaps = designNotes(r, ROOM_CATS, null).filter((o) => o.id.startsWith('gap-'));
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) {
      expect(g.evidence).toMatch(/Expected \d+\.\d% of all stops from its popularity; got /);
      const c = r.ensemble!.categories.find((x) => g.id === `gap-${x.categoryId}`)!;
      const w = weightShares(r).get(c.categoryId)!;
      expect(c.trafficSharePct.min > w || c.trafficSharePct.max < w).toBe(true);
    }
  });

  it('names the most crowded spot by zone only when the run used the current layout', () => {
    const fp = room(roomGondolas());
    const r = run({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(1, 300) });
    expect(designNotes(r, ROOM_CATS, fp).find((o) => o.id === 'hotspot')).toMatchObject({ priority: 'low' });
    for (const o of designNotes(r, ROOM_CATS, fp)) expect(['high', 'medium', 'low']).toContain(o.priority);
    const edited = designNotes(r, ROOM_CATS, { ...fp, layoutVersion: fp.layoutVersion + 1 }).find((o) => o.id === 'hotspot')!;
    expect(edited.finding).toMatch(/around \(\d+\.\d m, \d+\.\d m\)/);
  });
});

describe('differences smaller than the seed range are not reported', () => {
  it('a difference counts only when it is at least the larger of the two ranges, and only between replicated results', () => {
    const a = { mean: 10, min: 8, max: 12 };
    expect(difference({ mean: 15, min: 14, max: 16 }, a, true, true)).toEqual({ delta: 5, reportable: true });
    expect(difference({ mean: 13, min: 12, max: 14 }, a, true, true).reportable).toBe(false); // 3 < range 4
    expect(difference({ mean: 15, min: 15, max: 15 }, a, false, true).reportable).toBe(false); // single seed
  });

  it('the same configuration run twice has no reportable differences', () => {
    const r = replicate(base(), 3);
    expect(Object.values(kpiDifferences(r, r)).some((d) => d.reportable)).toBe(false);
  });
});

describe('comparison', () => {
  it('two layouts run with the same scenario and seed are on matched demand; a different seed is not', () => {
    const a = run(base());
    const b = run({ ...base(), floorPlan: room([...roomGondolas(), makeObject('gondola', 10, 7.5)]) });
    const c = run({ ...base(), scenario: roomScenario(1, 150, 7) });
    expect(matchedDemand(a, b)).toBe(true);
    expect(matchedDemand(a, c)).toBe(false);
    const d = shareDifferences(b, a);
    expect([...d.values()].reduce((s, v) => s + v.delta, 0)).toBeCloseTo(0, 6); // shares both sum to 100
    expect([...d.values()].some((v) => v.reportable)).toBe(false); // single seeds have no range
  });
});

describe('CSV export', () => {
  it('includes run details, a row per fixture, category and mission, and quotes awkward names', () => {
    const cats = ROOM_CATS.map((c) => (c.id === 'a' ? { ...c, name: 'Skin, "care"' } : c));
    const r = run({ ...base(), categories: cats });
    const csv = resultCsv(r, cats);
    const lines = csv.trim().split('\r\n');
    expect(lines[1]).toContain('Simulated model output, not observed data');
    expect(csv).toContain('"Skin, ""care"""');
    expect(lines.filter((l) => /^(B|C|D),/.test(l))).toHaveLength(3);
    expect(lines.some((l) => l.startsWith('Quick Trip,'))).toBe(true);
    expect(lines.some((l) => l.startsWith('Social Leisure,'))).toBe(true);
    expect(lines.filter((l) => /,(B|C|D),/.test(l) && l.split(',').length > 10)).toHaveLength(3); // fixture rows name their category
  });
});
