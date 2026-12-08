import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { addResultTo, MAX_SAVED_RESULTS, staleReasons } from '../domain/results';
import { buildSampleProject } from '../domain/sample';
import type { Project, SimulationResult } from '../domain/types';
import { MAX_FRAME_MS, StepClock } from '../sim/clock';
import { createSimulation, DT, type SimulationInput } from '../sim/engine';
import { createRunner, type FromWorker } from '../sim/runner';
import { combineReplications, ensembleJob, meanCheckout, meanGrids, meanTimeline, replicationSeeds, sensitivityJob, spearman, ranks, summarise } from '../sim/ensemble';
import { buildSimInput } from '../simulation/simInput';
import { useProject } from '../store/projectStore';

const META = { id: 'res-test', createdAt: '2026-11-22T00:00:00.000Z' };

function sampleInput(hours = 1): { project: Project; input: SimulationInput } {
  const project = buildSampleProject();
  const sc = { ...project.scenarios[0], duration: { kind: 'custom' as const, hours } };
  project.scenarios = [sc];
  return { project, input: buildSimInput(project, sc, sc.seed) };
}

const direct = (input: SimulationInput, seed?: number) => {
  const sim = createSimulation({ ...input, seed: seed ?? input.seed });
  sim.runToEnd();
  return sim.result(META);
};

/** What the worker should produce for n replications: the first seed's result plus the summary over all seeds. */
const replicated = (input: SimulationInput, n: number) => {
  const runs = replicationSeeds(input.seed!, n).map((s) => direct(input, s));
  return { ...runs[0], ensemble: summarise(runs), grids: meanGrids(runs), timeline: meanTimeline(runs), checkout: meanCheckout(runs) }; // heatmaps, visitors over time and checkout: over seeds (spec F)
};

/** A runner whose scheduled callbacks are queued, so the test decides when each chunk runs. */
function harness() {
  const posted: FromWorker[] = [];
  const queue: (() => void)[] = [];
  const handle = createRunner((m) => posted.push(m), (fn) => queue.push(fn));
  const drain = (max = Infinity) => {
    for (let i = 0; i < max && queue.length; i++) queue.shift()!();
  };
  return { posted, handle, drain, queue };
}

describe('worker runner', () => {
  it('posts progress, then a result identical to direct runs of each seed', () => {
    const { input } = sampleInput(0.5);
    const h = harness();
    h.handle({ type: 'run', runId: 1, input, meta: META, replications: 3, chunkSteps: 997 });
    h.drain();
    const progress = h.posted.filter((m) => m.type === 'progress');
    const done = h.posted.filter((m) => m.type === 'done');
    expect(progress.length).toBeGreaterThan(3);
    expect(done).toHaveLength(1);
    expect(h.posted[h.posted.length - 1].type).toBe('done');
    // Progress only moves forward.
    const fractions = progress.map((m) => (m.type === 'progress' ? m.progress.fraction : 0));
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    expect(progress.some((m) => m.type === 'progress' && m.progress.label === 'Replication 3 of 3')).toBe(true);
    const result = done[0].type === 'done' ? done[0].result : null;
    expect(result).toEqual(replicated(input, 3));
    expect(result!.ensemble!.seeds).toEqual([input.seed, input.seed! + 1, input.seed! + 2]);
  });

  it('seeds run in separate workers, finishing in any order, combine to the same result as one sequential run', () => {
    const { input } = sampleInput(0.5);
    const seeds = replicationSeeds(input.seed!, 3);
    // Three "workers", finished in reverse order.
    const results: SimulationResult[] = [];
    for (const i of [2, 1, 0]) {
      const h = harness();
      h.handle({ type: 'seed', runId: 4, input, seed: seeds[i], seedIndex: i, meta: META, chunkSteps: 997 });
      h.drain();
      const last = h.posted[h.posted.length - 1];
      expect(h.posted.slice(0, -1).every((m) => m.type === 'seed-progress' && m.seedIndex === i)).toBe(true);
      expect(last.type).toBe('seed-done');
      if (last.type === 'seed-done') results[last.seedIndex] = last.result;
    }
    expect(combineReplications(results)).toEqual(replicated(input, 3));
  });

  it('cancel stops the run before it finishes and posts no result', () => {
    const { input } = sampleInput();
    const h = harness();
    h.handle({ type: 'run', runId: 7, input, meta: META, replications: 2, chunkSteps: 100 });
    h.drain(3);
    h.handle({ type: 'cancel', runId: 7 });
    h.drain();
    expect(h.posted.some((m) => m.type === 'done')).toBe(false);
    expect(h.posted[h.posted.length - 1]).toEqual({ type: 'cancelled', runId: 7 });
  });

  it('a cancel for another run id is ignored', () => {
    const { input } = sampleInput(0.25);
    const h = harness();
    h.handle({ type: 'run', runId: 2, input, meta: META, replications: 1 });
    h.handle({ type: 'cancel', runId: 1 });
    h.drain();
    expect(h.posted[h.posted.length - 1].type).toBe('done');
  });

  it('a new run replaces the running one', () => {
    const { input } = sampleInput(0.25);
    const h = harness();
    h.handle({ type: 'run', runId: 1, input, meta: META, replications: 1, chunkSteps: 50 });
    h.drain(2);
    h.handle({ type: 'run', runId: 2, input, meta: META, replications: 1, chunkSteps: 5000 });
    h.drain();
    expect(h.posted).toContainEqual({ type: 'cancelled', runId: 1 });
    expect(h.posted.filter((m) => m.type === 'done').map((m) => m.runId)).toEqual([2]);
    expect(h.posted.filter((m) => m.runId === 1 && m.type !== 'progress' && m.type !== 'cancelled')).toEqual([]);
  });

  it('reports an error when the plan cannot be simulated', () => {
    const { input } = sampleInput();
    const noEntrance = { ...input, floorPlan: { ...input.floorPlan, objects: input.floorPlan.objects.filter((o) => o.kind !== 'entrance') } };
    const h = harness();
    h.handle({ type: 'run', runId: 3, input: noEntrance, meta: META, replications: 2 });
    h.drain();
    expect(h.posted).toEqual([{ type: 'error', runId: 3, message: expect.stringMatching(/entrance/i) }]);
  });
});

describe('playback clock', () => {
  it('turns real time into whole steps at the chosen speed, carrying leftovers', () => {
    const c = new StepClock();
    let steps = 0;
    for (let i = 0; i < 60; i++) steps += c.advance(1000 / 60, 60); // 1 s of 60 fps at 60×
    expect(steps).toBe(60 / DT);
  });

  it('caps a long gap (e.g. a background tab) at MAX_FRAME_MS', () => {
    const c = new StepClock();
    expect(c.advance(10_000, 600)).toBe(Math.floor(((MAX_FRAME_MS / 1000) * 600) / DT));
  });

  it('playback stepped by the clock reaches the same result as a worker run', () => {
    const { input } = sampleInput(0.5);
    const sim = createSimulation(input);
    const c = new StepClock();
    const frames = [16, 17, 33, 5, 100, 16];
    for (let i = 0; !sim.done; i++) sim.step(c.advance(frames[i % frames.length], 600));
    expect(sim.result(META)).toEqual(direct(input));
  });
});

describe('saved results', () => {
  const fresh = () => {
    const { project, input } = sampleInput(0.25);
    return { project, result: direct(input) };
  };

  it('a result is up to date until the layout, weights or scenario change', () => {
    const { project, result } = fresh();
    expect(staleReasons(result, project)).toEqual([]);

    const moved = { ...project, floorPlan: { ...project.floorPlan, layoutVersion: project.floorPlan.layoutVersion + 1 } };
    expect(staleReasons(result, moved)).toEqual(['The layout was edited after this run.']);

    // Popularity (the AI estimate) sets each category's pull, so changing it makes the result out of date.
    const reweighted = { ...project, context: { ...project.context, categories: project.context.categories.map((c, i) => (i === 0 ? { ...c, weight: c.weight + 1 } : c)) } };
    expect(staleReasons(result, reweighted)).toEqual(['Categories, their weights, dwell baselines or stop multipliers changed after this run.']);

    const slower = { ...project, context: { ...project.context, categories: project.context.categories.map((c, i) => (i === 0 ? { ...c, dwellBaseline: { value: 45, status: 'calibrated' as const, cite: null, note: 'video' } } : c)) } };
    expect(staleReasons(result, slower)).toEqual(['Categories, their weights, dwell baselines or stop multipliers changed after this run.']);

    const busier = { ...project, scenarios: project.scenarios.map((s) => ({ ...s, crowd: { ...s.crowd, arrivalsPerHour: 200 } })) };
    expect(staleReasons(result, busier)).toEqual(['The scenario settings changed after this run.']);

    const retuned = { ...project, scenarios: project.scenarios.map((s) => ({ ...s, model: { ...s.model, missions: { ...s.model.missions, quick: { ...s.model.missions.quick, decay: { ...s.model.missions.quick.decay, value: 0.5 } } } } })) };
    expect(staleReasons(result, retuned)).toEqual(['The scenario settings changed after this run.']);

    // Status and notes document a value; they do not change a run.
    const annotated = { ...project, scenarios: project.scenarios.map((s) => ({ ...s, model: { ...s.model, global: { ...s.model.global, stopBase: { ...s.model.global.stopBase, status: 'calibrated' as const, note: 'from video' } } } })) };
    expect(staleReasons(result, annotated)).toEqual([]);

    const variant = { ...project, scenarios: project.scenarios.map((s) => ({ ...s, inputVariant: 'high' as const })) };
    expect(staleReasons(result, variant)).toEqual(['The scenario settings changed after this run.']);

    const gone = { ...project, scenarios: [{ ...project.scenarios[0], id: 'other' }] };
    expect(staleReasons(result, gone)).toEqual(['The scenario used for this run was deleted.']);
  });

  it('re-running the same run replaces it, and only the latest results are kept', () => {
    const { result } = fresh();
    const again = { ...result, id: 'res-again' };
    expect(addResultTo([result], again)).toEqual([again]);

    const many: SimulationResult[] = Array.from({ length: MAX_SAVED_RESULTS + 3 }, (_, i) => ({ ...result, id: `r${i}`, meta: { ...result.meta, seed: i } }));
    const kept = many.reduce(addResultTo, [] as SimulationResult[]);
    expect(kept.map((r) => r.id)).toEqual(many.slice(-MAX_SAVED_RESULTS).map((r) => r.id));
  });

  it('the project store saves results, which completes the Simulation stage', () => {
    const { result } = fresh();
    useProject.getState().loadSample();
    useProject.getState().addResult(result);
    const fp = useProject.getState().project.floorPlan;
    // Saved with a copy of the layout it ran on, so it can still be drawn after the plan changes.
    expect(useProject.getState().project.results).toEqual([{ ...result, layout: { layoutVersion: fp.layoutVersion, widthM: fp.widthM, depthM: fp.depthM, objects: fp.objects, zones: fp.zones, walkpaths: fp.walkpaths } }]);
    useProject.getState().addResult({ ...result, id: 'res-2' });
    expect(useProject.getState().project.results.map((r) => r.id)).toEqual(['res-2']);
  });
});

describe('replications and sensitivity', () => {
  it('summarise gives the mean, min and max over replications', () => {
    const { input } = sampleInput(0.25);
    const runs = [0, 1, 2].map((i) => direct(input, input.seed! + i));
    const s = summarise(runs);
    const v = runs.map((r) => r.counts.entered);
    expect(s.kpis.visitors).toEqual({ mean: (v[0] + v[1] + v[2]) / 3, min: Math.min(...v), max: Math.max(...v) });
    expect(s.fixtures).toHaveLength(runs[0].fixtures.length);
    expect(s.fixtures[0].stops.min).toBeLessThanOrEqual(s.fixtures[0].stops.mean);
  });

  it('ranks share ties, and Spearman is 1 for the same order and −1 for the reverse', () => {
    expect(ranks([5, 3, 3, 1])).toEqual([1, 2.5, 2.5, 4]);
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1, 12);
  });

  it('the ensemble job equals running each seed directly', () => {
    const { input } = sampleInput(0.25);
    const gen = ensembleJob(input, 2, 400, META);
    let next = gen.next();
    while (!next.done) next = gen.next();
    expect(next.value).toEqual(replicated(input, 2));
  });

  it('sensitivity varies each assumed family ±25% on the same seeds and reports ranking changes', () => {
    const { input } = sampleInput(0.25);
    const gen = sensitivityJob(input, 1, 5000, META.createdAt);
    let next = gen.next();
    while (!next.done) next = gen.next();
    const rep = next.value;
    expect(rep.rows.length).toBeGreaterThan(10);
    expect(rep.rows.map((r) => r.id)).toContain('global:stopBase');
    expect(rep.rows.map((r) => r.id)).toContain('mission:tolerance');
    expect(rep.rows.map((r) => r.id)).toContain('dwellBaseline');
    expect(rep.rows.map((r) => r.id)).not.toContain('global:groupSlowdown'); // sourced, so not varied
    for (const r of rep.rows) {
      expect(r.variants.map((v) => v.direction)).toEqual(['low', 'high']);
      for (const v of r.variants) expect(v.changed).toBe(v.fixtureRho < 0.9 || !v.top3Same || !v.categoryOrderSame);
    }
    expect(rep.baseFixtureRanking.length).toBeGreaterThan(10);
  }, 30000); // ~40 runs: can pass the default 5 s when the whole suite runs in parallel
});

describe('visitors over time', () => {
  it('rises to the total, never falls, and the mean sits inside the lowest-to-highest band', () => {
    const { input } = sampleInput(0.25);
    const gen = ensembleJob(input, 3, 5000, META);
    let next = gen.next();
    while (!next.done) next = gen.next();
    const r = next.value;
    const tl = r.timeline!;
    expect(tl.seeds).toBe(3);
    expect(tl.arrived[0]).toBe(0);
    for (let i = 1; i < tl.arrived.length; i++) expect(tl.arrived[i]).toBeGreaterThanOrEqual(tl.arrived[i - 1]);
    tl.arrived.forEach((v, i) => {
      expect(v).toBeGreaterThanOrEqual(tl.arrivedLow![i] - 1e-9);
      expect(v).toBeLessThanOrEqual(tl.arrivedHigh![i] + 1e-9);
    });
    // The first seed's own count at the end of arrivals is its total entered (no one enters after arrivals stop).
    expect(tl.entered[tl.entered.length - 1]).toBeCloseTo(r.ensemble!.kpis.visitors.mean, 6); // ends at the visitor total
  });
});

describe('arrivals per hour', () => {
  it('hourly bars add up to everyone who arrived and track the demand set for each hour', async () => {
    const { seriesOf } = await import('../simulation/VisitorsChart');
    const { input } = sampleInput(2);
    const gen = ensembleJob(input, 3, 5000, META);
    let next = gen.next();
    while (!next.done) next = gen.next();
    const s = seriesOf(next.value)!;
    const hours = Math.ceil(s.totalSec / 3600 - 1e-9);
    const cum = (sec: number) => {
      const i = Math.min(s.arrived.length - 1, Math.round(sec / s.stepSec));
      return s.arrived[i];
    };
    const perHour = Array.from({ length: hours }, (_, h) => cum(Math.min((h + 1) * 3600, s.totalSec)) - cum(h * 3600));
    expect(perHour.reduce((a, b) => a + b, 0)).toBeCloseTo(s.arrived[s.arrived.length - 1], 6);
    const expected = s.expected!.reduce((a, b) => a + b, 0);
    const got = perHour.reduce((a, b) => a + b, 0);
    expect(Math.abs(got - expected) / expected).toBeLessThan(0.15); // mean of 3 days of random arrivals
  });
});
