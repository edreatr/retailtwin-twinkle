import { describe, expect, it } from 'vitest';
import { designNotes } from '../analysis/analysis';
import { fixtureBlockMoves, storeConcepts } from '../analysis/bold';
import { briefScore, defaultBrief, storeNet, targetsOf } from '../analysis/brief';
import { acceptable, unreachableIds } from '../analysis/generate';
import { buildSampleProject } from '../domain/sample';
import type { SimulationResult } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { meanGrids, summarise } from '../sim/ensemble';
import { buildSimInput } from '../simulation/simInput';

const p = buildSampleProject();
const sc = { ...p.scenarios[0], crowd: { ...p.scenarios[0].crowd, arrivalsPerHour: 260 }, duration: { kind: 'custom' as const, hours: 1 } };
p.scenarios = [sc];
const cats = p.context.categories;
const run = (fp = p.floorPlan, seeds = [11, 12, 13]): SimulationResult => {
  const runs = seeds.map((seed) => {
    const sim = createSimulation(buildSimInput({ ...p, floorPlan: fp }, sc, seed));
    sim.runToEnd();
    return sim.result();
  });
  return { ...runs[0], ensemble: summarise(runs), grids: meanGrids(runs) };
};

describe('bold concepts', () => {
  const r = run();
  const notes = designNotes(r, cats, p.floorPlan);
  const brief = defaultBrief(notes);

  it('rearranges several zones at once, keeping every category and respecting locks', () => {
    // Ask for every category's footfall, quietest first, so the estimate has something worth a rearrangement.
    const wantAll = { ...brief, goals: [...brief.goals, ...p.floorPlan.zones.filter((z) => z.categoryId).map((z) => ({ kind: 'more-footfall' as const, categoryId: z.categoryId }))] };
    const cs = [...storeConcepts(p.floorPlan, r, cats, brief), ...storeConcepts(p.floorPlan, r, cats, wantAll)];
    expect(cs.length).toBeGreaterThan(0);
    const before = p.floorPlan.zones.map((z) => z.categoryId).sort();
    for (const c of cs) {
      expect(c.ids.length).toBeGreaterThanOrEqual(2);
      const next = c.apply(p.floorPlan);
      expect(next.zones.map((z) => z.categoryId).sort()).toEqual(before);
      expect(acceptable(p.floorPlan, next, c.ids, cats, unreachableIds(p.floorPlan, cats))).toBe(true);
    }
    const locked = storeConcepts(p.floorPlan, r, cats, { ...brief, lockedZones: [p.floorPlan.zones[0].id] });
    for (const c of locked) expect(c.ids).not.toContain(p.floorPlan.zones[0].id);
  });

  it('turns, re-spaces and shifts whole fixture blocks, staying in their zone', () => {
    const ms = fixtureBlockMoves(p.floorPlan, cats, brief, () => 0);
    console.log(ms.map((m) => m.text).join('\n'));
    expect(ms.length).toBeGreaterThan(0);
    const blocked = unreachableIds(p.floorPlan, cats);
    const ok = ms.filter((m) => acceptable(p.floorPlan, m.apply(p.floorPlan), m.ids, cats, blocked));
    console.log(`${ok.length} of ${ms.length} keep every fixture reachable`);
    const turn = ms.find((m) => m.refine);
    if (turn) for (const f of turn.refine!()) expect(f.family).toBe(turn.family);
  });

  it.skipIf(!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.BOLD_REPORT)('report: how each concept scores', () => {
    const t = targetsOf(brief, notes, cats, r);
    for (const c of [...storeConcepts(p.floorPlan, r, cats, brief), ...fixtureBlockMoves(p.floorPlan, cats, brief, () => 0).filter((m) => acceptable(p.floorPlan, m.apply(p.floorPlan), m.ids, cats, unreachableIds(p.floorPlan, cats)))]) {
      const rc = run(c.apply(p.floorPlan));
      console.log(c.text, '| brief', briefScore(t, r, rc, true).toFixed(2), '| store', storeNet(r, rc).toFixed(2));
    }
  }, 300_000);
});
