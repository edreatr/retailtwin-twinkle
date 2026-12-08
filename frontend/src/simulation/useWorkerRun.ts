import { useCallback, useEffect, useRef, useState } from 'react';
import type { SensitivityReport, SimulationCounts, SimulationResult } from '../domain/types';
import type { SimulationInput } from '../sim/engine';
import { combineReplications, replicationSeeds, type JobProgress } from '../sim/ensemble';
import type { FromWorker, ToWorker } from '../sim/runner';

export type WorkerRunState =
  | { status: 'idle' }
  | { status: 'running'; kind: 'run' | 'sensitivity'; progress: JobProgress | null }
  | { status: 'done'; kind: 'run' | 'sensitivity' }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/** Workers for a full run: one per core, leaving one for the page, at most 8 (memory) and at least 1. */
export const poolSize = (replications: number, cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4) =>
  Math.max(1, Math.min(replications, 8, (cores || 4) - 1));

/** A full run split over the pool: which seed comes next, what is done, each seed's progress. */
interface PoolRun {
  runId: number;
  input: SimulationInput;
  meta: { id: string; createdAt: string };
  seeds: number[];
  next: number;
  results: (SimulationResult | undefined)[];
  fractions: number[];
  finished: number;
  draining: boolean;
  counts: SimulationCounts | null;
  over: boolean;
}

/**
 * Runs replications or a sensitivity analysis in Web Workers, with progress and cancel. A full run's seeds are spread
 * over a pool of workers (one seed per worker at a time) and combined in seed order on the main thread, so the result
 * is the same as running them one after another. `onDone` receives a finished result, `onSensitivity` a finished
 * sensitivity report.
 */
export function useWorkerRun(onDone: (r: SimulationResult) => void, onSensitivity?: (r: SensitivityReport) => void) {
  const workers = useRef<Worker[]>([]);
  const runId = useRef(0);
  const pool = useRef<PoolRun | null>(null);
  const done = useRef(onDone);
  const doneSens = useRef(onSensitivity);
  done.current = onDone;
  doneSens.current = onSensitivity;
  const [state, setState] = useState<WorkerRunState>({ status: 'idle' });

  useEffect(() => () => {
    for (const w of workers.current) w.terminate();
    workers.current = [];
  }, []);

  const stopPool = (p: PoolRun) => {
    p.over = true;
    for (const w of workers.current) w.postMessage({ type: 'cancel', runId: p.runId } satisfies ToWorker);
  };

  /** Give worker w the pool run's next seed, if any are left. */
  const feed = (w: Worker, p: PoolRun) => {
    if (p.over || p.next >= p.seeds.length) return;
    const seedIndex = p.next++;
    w.postMessage({ type: 'seed', runId: p.runId, input: p.input, seed: p.seeds[seedIndex], seedIndex, meta: p.meta } satisfies ToWorker);
  };

  const onMessage = (w: Worker, m: FromWorker) => {
    if (m.runId !== runId.current) return; // a stale run
    const p = pool.current;
    if (m.type === 'seed-progress' || m.type === 'seed-done') {
      if (!p || p.runId !== m.runId || p.over) return;
      if (m.type === 'seed-progress') {
        p.fractions[m.seedIndex] = m.progress.fraction;
        p.draining = m.progress.draining;
        p.counts = m.progress.counts;
      } else {
        p.results[m.seedIndex] = m.result;
        p.fractions[m.seedIndex] = 1;
        p.finished++;
        if (p.finished === p.seeds.length) {
          p.over = true;
          let result: SimulationResult;
          try {
            result = combineReplications(p.results as SimulationResult[]);
          } catch (e) {
            setState({ status: 'error', message: (e as Error).message });
            return;
          }
          setState({ status: 'done', kind: 'run' });
          done.current(result);
          return;
        }
        feed(w, p);
      }
      const fraction = p.fractions.reduce((s, f) => s + f, 0) / p.seeds.length;
      const label = `Replications: ${p.finished} of ${p.seeds.length} done on ${Math.min(workers.current.length, p.seeds.length)} cores`;
      setState({ status: 'running', kind: 'run', progress: { fraction, label, draining: p.draining, counts: p.counts } });
      return;
    }
    if (m.type === 'progress') setState({ status: 'running', kind: 'sensitivity', progress: m.progress });
    else if (m.type === 'done') {
      setState({ status: 'done', kind: 'run' });
      done.current(m.result);
    } else if (m.type === 'sensitivity-done') {
      setState({ status: 'done', kind: 'sensitivity' });
      doneSens.current?.(m.report);
    } else if (m.type === 'cancelled') {
      if (p && p.runId === m.runId) {
        if (p.over && p.finished === p.seeds.length) return;
        p.over = true;
      }
      setState({ status: 'cancelled' });
    } else {
      if (p && p.runId === m.runId) stopPool(p);
      setState({ status: 'error', message: m.message });
    }
  };

  /** At least n workers, started on first use and kept for later runs. */
  const getWorkers = (n: number) => {
    while (workers.current.length < n) {
      const w = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<FromWorker>) => onMessage(w, e.data);
      w.onerror = (e) => {
        const p = pool.current;
        if (p && p.runId === runId.current) stopPool(p);
        setState({ status: 'error', message: e.message || 'The simulation worker failed to start.' });
        for (const x of workers.current) x.terminate();
        workers.current = [];
      };
      workers.current.push(w);
    }
    return workers.current.slice(0, n);
  };

  const run = useCallback((input: SimulationInput, meta: { id: string; createdAt: string }, replications: number) => {
    if (pool.current && !pool.current.over) stopPool(pool.current);
    const id = ++runId.current;
    const seeds = replicationSeeds(input.seed ?? input.scenario.seed, replications);
    const p: PoolRun = {
      runId: id, input, meta, seeds, next: 0, results: new Array(seeds.length), fractions: new Array(seeds.length).fill(0),
      finished: 0, draining: false, counts: null, over: false,
    };
    pool.current = p;
    setState({ status: 'running', kind: 'run', progress: null });
    for (const w of getWorkers(poolSize(seeds.length))) feed(w, p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sensitivity = useCallback((input: SimulationInput, seeds: number) => {
    if (pool.current && !pool.current.over) stopPool(pool.current);
    const id = ++runId.current;
    setState({ status: 'running', kind: 'sensitivity', progress: null });
    getWorkers(1)[0].postMessage({ type: 'sensitivity', runId: id, input, seeds, createdAt: new Date().toISOString() } satisfies ToWorker);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = useCallback(() => {
    const p = pool.current;
    if (p && p.runId === runId.current && !p.over) {
      stopPool(p);
      setState({ status: 'cancelled' });
      return;
    }
    for (const w of workers.current) w.postMessage({ type: 'cancel', runId: runId.current } satisfies ToWorker);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { state, run, sensitivity, cancel };
}
