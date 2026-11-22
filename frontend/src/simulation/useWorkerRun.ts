import { useCallback, useEffect, useRef, useState } from 'react';
import type { SimulationCounts, SimulationResult } from '../domain/types';
import type { SimProgress, SimulationInput } from '../sim/engine';
import type { FromWorker, ToWorker } from '../sim/runner';

export type WorkerRunState =
  | { status: 'idle' }
  | { status: 'running'; progress: SimProgress | null; counts: SimulationCounts | null }
  | { status: 'done'; result: SimulationResult }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/** Runs a full simulation in a Web Worker, with progress and cancel. `onDone` receives the finished result. */
export function useWorkerRun(onDone: (r: SimulationResult) => void) {
  const worker = useRef<Worker | null>(null);
  const runId = useRef(0);
  const done = useRef(onDone);
  done.current = onDone;
  const [state, setState] = useState<WorkerRunState>({ status: 'idle' });

  useEffect(() => () => worker.current?.terminate(), []);

  const getWorker = () => {
    if (!worker.current) {
      const w = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.runId !== runId.current) return; // a stale run
        if (m.type === 'progress') setState({ status: 'running', progress: m.progress, counts: m.counts });
        else if (m.type === 'done') {
          setState({ status: 'done', result: m.result });
          done.current(m.result);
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

  const run = useCallback((input: SimulationInput, meta: { id: string; createdAt: string }) => {
    const id = ++runId.current;
    setState({ status: 'running', progress: null, counts: null });
    getWorker().postMessage({ type: 'run', runId: id, input, meta } satisfies ToWorker);
  }, []);

  const cancel = useCallback(() => {
    worker.current?.postMessage({ type: 'cancel', runId: runId.current } satisfies ToWorker);
  }, []);

  return { state, run, cancel };
}
