import { describe, expect, it } from 'vitest';
import { designNotes } from '../analysis/analysis';
import { briefScore, defaultBrief, targetsOf } from '../analysis/brief';
import { acceptable, unreachableIds } from '../analysis/generate';
import { candidateMoves } from '../analysis/moves';
import { buildSampleProject } from '../domain/sample';
import { findInvalidObjectIds } from '../domain/geometry';
import type { SimulationResult } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { meanGrids, summarise } from '../sim/ensemble';
import { buildSimInput } from '../simulation/simInput';

const p = buildSampleProject();
const sc = { ...p.scenarios[0], crowd: { ...p.scenarios[0].crowd, arrivalsPerHour: 260 }, duration: { kind: 'custom' as const, hours: 1 } };
p.scenarios = [sc];
const cats = p.context.categories;
const run = (fp = p.floorPlan, seeds = [11, 12]): SimulationResult => {
  const runs = seeds.map((seed) => {
    const sim = createSimulation(buildSimInput({ ...p, floorPlan: fp }, sc, seed));
    sim.runToEnd();
    return sim.result();
  });
  return { ...runs[0], ensemble: summarise(runs), grids: meanGrids(runs) };
};

describe('layout search pieces', () => {
  const r = run();
  const notes = designNotes(r, cats, p.floorPlan);

  it('turns the brief into targets, one per ticked suggestion and goal', () => {
    const brief = { ...defaultBrief(notes), goals: [{ kind: 'less-crowding' as const }, { kind: 'more-footfall' as const, categoryId: cats[0].id }] };
    const t = targetsOf(brief, notes, cats, r);
    expect(t.length).toBe(brief.noteIds.length + 2);
    expect(briefScore(t, r, r)).toBe(0); // no change, no score
  });

  it('offers safe moves that respect locks', () => {
    const brief = { ...defaultBrief(notes), goals: [{ kind: 'more-footfall' as const, categoryId: cats[0].id }], lockedZones: [p.floorPlan.zones[0].id] };
    const moves = candidateMoves(p.floorPlan, r, cats, brief);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((m) => !m.ids.includes(p.floorPlan.zones[0].id))).toBe(true);
    const blocked = unreachableIds(p.floorPlan, cats);
    const bad0 = findInvalidObjectIds(p.floorPlan.objects, p.floorPlan.widthM, p.floorPlan.depthM);
    for (const m of moves.slice(0, 20)) {
      const next = m.apply(p.floorPlan);
      if (!acceptable(p.floorPlan, next, m.ids, cats, blocked)) continue;
      for (const id of findInvalidObjectIds(next.objects, next.widthM, next.depthM)) expect(bad0.has(id)).toBe(true);
      for (const id of unreachableIds(next, cats)) expect(blocked.has(id)).toBe(true);
    }
  });

  it('scores a real move against the brief', () => {
    const brief = { ...defaultBrief(notes), goals: [{ kind: 'more-footfall' as const, categoryId: cats[0].id }] };
    const t = targetsOf(brief, notes, cats, r);
    const swap = candidateMoves(p.floorPlan, r, cats, brief).find((m) => m.kind === 'swap-zones')!;
    expect(swap).toBeTruthy();
    expect(Number.isFinite(briefScore(t, r, run(swap.apply(p.floorPlan))))).toBe(true);
  });
});
