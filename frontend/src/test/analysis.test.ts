import { describe, expect, it } from 'vitest';
import {
  gridOf, HEAT_RAMP, heatScale, kpis, matchedDemand, observations, rampColor, resultCsv, shareDeltas, topCells, weightShares,
} from '../analysis/analysis';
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

  it('a result from an engine without an exposure grid simply has no exposure layer', () => {
    const r = run(base());
    const old = { ...r, grids: { ...r.grids, exposure: undefined as unknown as number[] } };
    expect(gridOf(old, 'exposure')).toBeNull();
    expect(gridOf(old, 'footfall')).not.toBeNull();
  });
});

describe('KPIs', () => {
  it('time in store is the finished-shopper-weighted average across missions; weights are shares of the run-time weights', () => {
    const r = run(base());
    const k = kpis(r);
    const fin = Object.values(r.missions).reduce((s, m) => s + m.finished, 0);
    const t = Object.values(r.missions).reduce((s, m) => s + m.avgTimeInStoreSec * m.finished, 0) / fin / 60;
    expect(k.avgTimeInStoreMin).toBeCloseTo(t, 9);
    expect(k.visitors).toBe(r.counts.entered);
    const ws = weightShares(r);
    expect([...ws.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(100, 9);
    expect(ws.get('a')).toBeCloseTo(40, 9);
  });
});

describe('observations', () => {
  it('flags unreachable categories and turned-away shoppers as warnings, first', () => {
    const fp = room([...roomGondolas(), wall(6.6, 2.65, 5, 90), wall(3.4, 5.1, 6.6, 0)]); // seals zone a
    const r = run({ floorPlan: fp, categories: ROOM_CATS, scenario: { ...roomScenario(1, 400), maxConcurrent: 4 } });
    const obs = observations(r, ROOM_CATS, fp);
    const ids = obs.map((o) => o.id);
    expect(ids).toContain('route');
    expect(ids).toContain('balked');
    expect(obs.find((o) => o.id === 'route')!.evidence).toContain('A');
    const firstInfo = obs.findIndex((o) => o.tone === 'info');
    expect(obs.slice(0, firstInfo).every((o) => o.tone === 'warn')).toBe(true);
  });

  it('notes categories whose share of visits is far from their demand weight, with the evidence', () => {
    // Category d's zone gets three gondolas, so it is far better presented than its 10% demand.
    const fp = room([...roomGondolas(), makeObject('gondola', 3.3, 6.4), makeObject('gondola', 3.3, 9.2)]);
    const r = run({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(2, 150) });
    const gaps = observations(r, ROOM_CATS, fp).filter((o) => o.id.startsWith('gap-'));
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) expect(g.evidence).toMatch(/Weight \d+\.\d% → \d+\.\d% of visits/);
  });

  it('names the most crowded spot by zone only when the run used the current layout', () => {
    const fp = room(roomGondolas());
    const r = run({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(1, 300) });
    const now = observations(r, ROOM_CATS, fp).find((o) => o.id === 'hotspot');
    expect(now).toBeTruthy();
    const edited = observations(r, ROOM_CATS, { ...fp, layoutVersion: fp.layoutVersion + 1 }).find((o) => o.id === 'hotspot')!;
    expect(edited.title).toMatch(/around \(\d+\.\d m, \d+\.\d m\)/);
  });
});

describe('comparison', () => {
  it('two layouts run with the same scenario and seed are on matched demand; a different seed is not', () => {
    const a = run(base());
    const b = run({ ...base(), floorPlan: room([...roomGondolas(), makeObject('gondola', 10, 7.5)]) });
    const c = run({ ...base(), scenario: roomScenario(1, 150, 7) });
    expect(matchedDemand(a, b)).toBe(true);
    expect(matchedDemand(a, c)).toBe(false);
    const d = shareDeltas(b, a);
    expect([...d.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(0, 6); // shares both sum to 100
  });
});

describe('CSV export', () => {
  it('includes run details, a row per category and per mission, and quotes awkward names', () => {
    const cats = ROOM_CATS.map((c) => (c.id === 'a' ? { ...c, name: 'Skin, "care"' } : c));
    const r = run({ ...base(), categories: cats });
    const csv = resultCsv(r, cats);
    const lines = csv.trim().split('\r\n');
    expect(lines[1]).toContain('Simulated model output, not observed data');
    expect(csv).toContain('"Skin, ""care"""');
    expect(lines.filter((l) => /^(B|C|D),/.test(l))).toHaveLength(3);
    expect(lines.some((l) => l.startsWith('Quick Trip,'))).toBe(true);
    expect(lines.some((l) => l.startsWith('Social Leisure,'))).toBe(true);
  });
});
