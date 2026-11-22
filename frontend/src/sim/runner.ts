/**
 * Message protocol and run loop for the simulation Web Worker. Kept free of worker globals so it can be tested in
 * Node: worker.ts only wires `createRunner` to `self.onmessage` / `self.postMessage`.
 *
 * The loop advances the engine in chunks and yields between chunks (via `schedule`), so a cancel message can arrive
 * mid-run. Because the engine gives identical results for any chunk size, chunking never changes the result.
 */
import type { SimulationCounts, SimulationResult } from '../domain/types';
import { createSimulation, type SimProgress, type Simulation, type SimulationInput } from './engine';

export type ToWorker =
  | { type: 'run'; runId: number; input: SimulationInput; meta: { id: string; createdAt: string }; chunkSteps?: number }
  | { type: 'cancel'; runId: number };

export type FromWorker =
  | { type: 'progress'; runId: number; progress: SimProgress; counts: SimulationCounts }
  | { type: 'done'; runId: number; progress: SimProgress; counts: SimulationCounts; result: SimulationResult }
  | { type: 'cancelled'; runId: number }
  | { type: 'error'; runId: number; message: string };

/** ~5,000 steps (≈ 40 simulated minutes) per chunk keeps each slice to a few milliseconds. */
export const DEFAULT_CHUNK_STEPS = 5000;

interface Job {
  runId: number;
  sim: Simulation;
  chunk: number;
  meta: { id: string; createdAt: string };
  cancelled: boolean;
}

export function createRunner(post: (m: FromWorker) => void, schedule: (fn: () => void) => void): (msg: ToWorker) => void {
  let active: Job | null = null;

  const tick = (job: Job) => {
    if (active !== job) return; // replaced by a newer run
    if (job.cancelled) {
      active = null;
      post({ type: 'cancelled', runId: job.runId });
      return;
    }
    try {
      job.sim.step(job.chunk);
      const progress = job.sim.progress();
      const counts = job.sim.counts();
      if (job.sim.done) {
        active = null;
        post({ type: 'done', runId: job.runId, progress, counts, result: job.sim.result(job.meta) });
        return;
      }
      post({ type: 'progress', runId: job.runId, progress, counts });
      schedule(() => tick(job));
    } catch (e) {
      active = null;
      post({ type: 'error', runId: job.runId, message: (e as Error).message });
    }
  };

  return (msg) => {
    if (msg.type === 'cancel') {
      if (active?.runId === msg.runId) active.cancelled = true;
      return;
    }
    if (active) post({ type: 'cancelled', runId: active.runId }); // a new run replaces the old one
    active = null;
    let sim: Simulation;
    try {
      sim = createSimulation(msg.input);
    } catch (e) {
      post({ type: 'error', runId: msg.runId, message: (e as Error).message });
      return;
    }
    const job: Job = { runId: msg.runId, sim, chunk: Math.max(1, msg.chunkSteps ?? DEFAULT_CHUNK_STEPS), meta: msg.meta, cancelled: false };
    active = job;
    schedule(() => tick(job));
  };
}
