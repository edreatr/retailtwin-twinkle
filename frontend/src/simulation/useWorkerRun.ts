import { useCallback, useEffect, useRef, useState } from 'react';
import type { SensitivityReport, SimulationResult } from '../domain/types';
import type { SimulationInput } from '../sim/engine';
import type { JobProgress } from '../sim/ensemble';
import type { FromWorker, ToWorker } from '../sim/runner';

export type WorkerRunState =
  | { status: 'idle' }
  | { status: 'running'; kind: 'run' | 'sensitivity'; progress: JobProgress | null }
  | { status: 'done'; kind: 'run' | 'sensitivity' }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/**
 * Runs replications or a sensitivity analysis in a Web Worker, with progress and cancel. `onDone` receives a finished
 * result, `onSensitivity` a finished sensitivity report.
 */
export function useWorkerRun(onDone: (r: SimulationResult) => void, onSensitivity?: (r: SensitivityReport) => void) {
  const worker = useRef<Worker | null>(null);
  const runId = useRef(0);
  const kind = useRef<'run' | 'sensitivity'>('run');
  const done = useRef(onDone);
  const doneSens = useRef(onSensitivity);
  done.current = onDone;
  doneSens.current = onSensitivity;
  const [state, setState] = useState<WorkerRunState>({ status: 'idle' });

  useEffect(() => () => worker.current?.terminate(), []);

  const getWorker = () => {
    if (!worker.current) {
      const w = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.runId !== runId.current) return; // a stale run
        if (m.type === 'progress') setState({ status: 'running', kind: kind.current, progress: m.progress });
        else if (m.type === 'done') {
          setState({ status: 'done', kind: 'run' });
          done.current(m.result);
        } else if (m.type === 'sensitivity-done') {
          setState({ status: 'done', kind: 'sensitivity' });
          doneSens.current?.(m.report);
        } else if (m.type === 'cancelled') setState({ status: 'cancelled' });
        else setState({ status: 'error', message: m.message });
      };
      w.onerror = (e) => {
        setState({ status: 'error', message: e.message || 'The simulation worker failed to start.' });
        w.terminate();
        worker.current = null;
      };
      worker.current = w;
    }
    return worker.current;
  };

  const run = useCallback((input: SimulationInput, meta: { id: string; createdAt: string }, replications: number) => {
    const id = ++runId.current;
    kind.current = 'run';
    setState({ status: 'running', kind: 'run', progress: null });
    getWorker().postMessage({ type: 'run', runId: id, input, meta, replications } satisfies ToWorker);
  }, []);

  const sensitivity = useCallback((input: SimulationInput, seeds: number) => {
    const id = ++runId.current;
    kind.current = 'sensitivity';
    setState({ status: 'running', kind: 'sensitivity', progress: null });
    getWorker().postMessage({ type: 'sensitivity', runId: id, input, seeds, createdAt: new Date().toISOString() } satisfies ToWorker);
  }, []);

  const cancel = useCallback(() => {
    worker.current?.postMessage({ type: 'cancel', runId: runId.current } satisfies ToWorker);
  }, []);

  return { state, run, sensitivity, cancel };
}
