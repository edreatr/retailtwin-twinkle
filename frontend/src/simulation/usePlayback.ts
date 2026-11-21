import { useCallback, useEffect, useRef, useState } from 'react';
import type { SimulationCounts, SimulationResult } from '../domain/types';
import { StepClock, type PlaybackSpeed } from '../sim/clock';
import { createSimulation, type AgentSnapshot, type SimProgress, type Simulation, type SimulationInput } from '../sim/engine';

export interface PlaybackFrame {
  agents: AgentSnapshot[];
  progress: SimProgress;
  counts: SimulationCounts;
}

/**
 * Live playback on the main thread: steps the engine with requestAnimationFrame at the chosen speed and exposes
 * the shoppers' positions. The engine is cheap (a 12 h day is ~0.2 s of compute), so even 600× stays smooth.
 * Restarts whenever `inputKey` changes. Calls `onComplete` with the result when the run reaches its end.
 */
export function usePlayback(input: SimulationInput | null, inputKey: string, onComplete: (r: SimulationResult) => void, meta: () => { id: string; createdAt: string }) {
  const sim = useRef<Simulation | null>(null);
  const clock = useRef(new StepClock());
  const complete = useRef(onComplete);
  complete.current = onComplete;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(60);
  const [frame, setFrame] = useState<PlaybackFrame | null>(null);
  const [error, setError] = useState<string | null>(null);

  const frameOf = (s: Simulation): PlaybackFrame => ({ agents: s.snapshot(), progress: s.progress(), counts: s.counts() });

  const reset = useCallback(() => {
    sim.current = null;
    clock.current.reset();
    setPlaying(false);
    setFrame(null);
    setError(null);
  }, []);

  useEffect(reset, [inputKey, reset]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const s = sim.current;
      if (!s) return;
      const steps = clock.current.advance(now - last, speed);
      last = now;
      if (steps) s.step(steps);
      setFrame(frameOf(s));
      if (s.done) {
        setPlaying(false);
        complete.current(s.result(metaRef.current()));
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  const play = useCallback(() => {
    if (!input) return;
    if (!sim.current) {
      try {
        sim.current = createSimulation(input);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
      setFrame(frameOf(sim.current));
    }
    if (!sim.current.done) setPlaying(true);
  }, [input]);

  const pause = useCallback(() => setPlaying(false), []);

  return { playing, speed, setSpeed, frame, error, play, pause, reset, finished: !!frame?.progress.done };
}
