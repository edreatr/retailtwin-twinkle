/**
 * Message protocol and run loop for the simulation Web Worker. Kept free of worker globals so it can be tested in
 * Node: worker.ts only wires `createRunner` to `self.onmessage` / `self.postMessage`.
 *
 * A job (replications or a sensitivity analysis) is a generator that yields after each engine chunk; the loop yields
 * to the event loop between steps of the generator (via `schedule`), so a cancel message can arrive mid-run. The
 * engine gives identical results for any chunk size, so chunking never changes a result.
 */
import type { SensitivityReport, SimulationResult } from '../domain/types';
import type { SimulationInput } from './engine';
import { ensembleJob, seedJob, sensitivityJob, type JobProgress } from './ensemble';

export type ToWorker =
  | { type: 'run'; runId: number; input: SimulationInput; meta: { id: string; createdAt: string }; replications: number; chunkSteps?: number }
  | { type: 'sensitivity'; runId: number; input: SimulationInput; seeds: number; createdAt: string; chunkSteps?: number }
  /** One replication of a run split over several workers; answered with seed-progress and seed-done. */
  | { type: 'seed'; runId: number; input: SimulationInput; seed: number; seedIndex: number; meta: { id: string; createdAt: string }; chunkSteps?: number }
  | { type: 'cancel'; runId: number };

export type FromWorker =
  | { type: 'progress'; runId: number; progress: JobProgress }
  | { type: 'seed-progress'; runId: number; seedIndex: number; progress: JobProgress }
  | { type: 'seed-done'; runId: number; seedIndex: number; result: SimulationResult }
  | { type: 'done'; runId: number; result: SimulationResult }
  | { type: 'sensitivity-done'; runId: number; report: SensitivityReport }
  | { type: 'cancelled'; runId: number }
  | { type: 'error'; runId: number; message: string };

/** ~5,000 steps (≈ 40 simulated minutes) per chunk keeps each slice to a few milliseconds. */
export const DEFAULT_CHUNK_STEPS = 5000;

interface Job {
  runId: number;
  gen: Generator<JobProgress, SimulationResult | SensitivityReport>;
  kind: 'run' | 'sensitivity' | 'seed';
  seedIndex: number;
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
      const next = job.gen.next();
      if (next.done) {
        active = null;
        if (job.kind === 'run') post({ type: 'done', runId: job.runId, result: next.value as SimulationResult });
        else if (job.kind === 'seed') post({ type: 'seed-done', runId: job.runId, seedIndex: job.seedIndex, result: next.value as SimulationResult });
        else post({ type: 'sensitivity-done', runId: job.runId, report: next.value as SensitivityReport });
        return;
      }
      if (job.kind === 'seed') post({ type: 'seed-progress', runId: job.runId, seedIndex: job.seedIndex, progress: next.value });
      else post({ type: 'progress', runId: job.runId, progress: next.value });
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
    const chunk = Math.max(1, msg.chunkSteps ?? DEFAULT_CHUNK_STEPS);
    const gen =
      msg.type === 'run' ? ensembleJob(msg.input, msg.replications, chunk, msg.meta)
      : msg.type === 'seed' ? seedJob(msg.input, msg.seed, chunk, msg.meta)
      : sensitivityJob(msg.input, msg.seeds, chunk, msg.createdAt);
    const job: Job = { runId: msg.runId, gen, kind: msg.type, seedIndex: msg.type === 'seed' ? msg.seedIndex : -1, cancelled: false };
    active = job;
    schedule(() => tick(job));
  };
}
