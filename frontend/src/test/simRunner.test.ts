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
import { buildSimInput } from '../simulation/simInput';
import { useProject } from '../store/projectStore';

const META = { id: 'res-test', createdAt: '2026-11-22T00:00:00.000Z' };

function sampleInput(hours = 1): { project: Project; input: SimulationInput } {
  const project = buildSampleProject();
  const sc = { ...project.scenarios[0], duration: { kind: 'custom' as const, hours } };
  project.scenarios = [sc];
  return { project, input: buildSimInput(project, sc, sc.seed) };
}

const direct = (input: SimulationInput) => {
  const sim = createSimulation(input);
  sim.runToEnd();
  return sim.result(META);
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
  it('posts progress, then a result identical to a direct run', () => {
    const { input } = sampleInput();
    const h = harness();
    h.handle({ type: 'run', runId: 1, input, meta: META, chunkSteps: 997 });
    h.drain();
    const progress = h.posted.filter((m) => m.type === 'progress');
    const done = h.posted.filter((m) => m.type === 'done');
    expect(progress.length).toBeGreaterThan(3);
    expect(done).toHaveLength(1);
    expect(h.posted[h.posted.length - 1].type).toBe('done');
    // Progress only moves forward.
    const fractions = progress.map((m) => (m.type === 'progress' ? m.progress.simSec : 0));
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    expect(done[0].type === 'done' && done[0].result).toEqual(direct(input));
  });

  it('cancel stops the run before it finishes and posts no result', () => {
    const { input } = sampleInput();
    const h = harness();
    h.handle({ type: 'run', runId: 7, input, meta: META, chunkSteps: 100 });
    h.drain(3);
    h.handle({ type: 'cancel', runId: 7 });
    h.drain();
    expect(h.posted.some((m) => m.type === 'done')).toBe(false);
    expect(h.posted[h.posted.length - 1]).toEqual({ type: 'cancelled', runId: 7 });
  });

  it('a cancel for another run id is ignored', () => {
    const { input } = sampleInput(0.25);
    const h = harness();
    h.handle({ type: 'run', runId: 2, input, meta: META });
    h.handle({ type: 'cancel', runId: 1 });
    h.drain();
    expect(h.posted[h.posted.length - 1].type).toBe('done');
  });

  it('a new run replaces the running one', () => {
    const { input } = sampleInput(0.25);
    const h = harness();
    h.handle({ type: 'run', runId: 1, input, meta: META, chunkSteps: 50 });
    h.drain(2);
    h.handle({ type: 'run', runId: 2, input, meta: META, chunkSteps: 5000 });
    h.drain();
    expect(h.posted).toContainEqual({ type: 'cancelled', runId: 1 });
    expect(h.posted.filter((m) => m.type === 'done').map((m) => m.runId)).toEqual([2]);
    expect(h.posted.filter((m) => m.runId === 1 && m.type !== 'progress' && m.type !== 'cancelled')).toEqual([]);
  });

  it('reports an error when the plan cannot be simulated', () => {
    const { input } = sampleInput();
    const noEntrance = { ...input, floorPlan: { ...input.floorPlan, objects: input.floorPlan.objects.filter((o) => o.kind !== 'entrance') } };
    const h = harness();
    h.handle({ type: 'run', runId: 3, input: noEntrance, meta: META });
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

    const reweighted = { ...project, context: { ...project.context, categories: project.context.categories.map((c, i) => (i === 0 ? { ...c, weight: c.weight + 1 } : c)) } };
    expect(staleReasons(result, reweighted)).toEqual(['Categories or their weights changed after this run.']);

    const busier = { ...project, scenarios: project.scenarios.map((s) => ({ ...s, crowd: { ...s.crowd, arrivalsPerHour: 200 } })) };
    expect(staleReasons(result, busier)).toEqual(['The scenario settings changed after this run.']);

    const retuned = { ...project, scenarios: project.scenarios.map((s) => ({ ...s, missionParams: { ...s.missionParams, quick: { ...s.missionParams.quick, temperature: 2 } } })) };
    expect(staleReasons(result, retuned)).toEqual(['The scenario settings changed after this run.']);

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
    expect(useProject.getState().project.results).toEqual([result]);
    useProject.getState().addResult({ ...result, id: 'res-2' });
    expect(useProject.getState().project.results.map((r) => r.id)).toEqual(['res-2']);
  });
});
