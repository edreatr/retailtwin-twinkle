import { useCallback, useEffect, useRef, useState } from 'react';
import type { SimulationCounts, SimulationResult } from '../domain/types';
import { StepClock, type PlaybackSpeed } from '../sim/clock';
import { createSimulation, DT, type AgentSnapshot, type SimProgress, type Simulation, type SimulationInput } from '../sim/engine';
import { byId, interpolateAgents } from './interpolate';

export interface PlaybackFrame {
  /** Positions to draw (interpolated between the last two engine steps). */
  agents: AgentSnapshot[];
  progress: SimProgress;
  counts: SimulationCounts;
  /** Simulated time matching the drawn positions (moves smoothly, even at 1×). */
  displaySec: number;
}

/**
 * Live playback on the main thread: steps the engine with requestAnimationFrame at the chosen speed and exposes
 * the shoppers' positions. The engine moves in fixed 0.5 s steps; to look smooth at low speeds every animation frame
 * draws shoppers part-way between their positions before and after the latest step (drawing runs one step behind
 * the engine). This is visual only and never changes the engine or its result.
 * Restarts whenever `inputKey` changes. Calls `onComplete` with the result when the run reaches its end.
 */
export function usePlayback(input: SimulationInput | null, inputKey: string, onComplete: (r: SimulationResult) => void, meta: () => { id: string; createdAt: string }) {
  const sim = useRef<Simulation | null>(null);
  const clock = useRef(new StepClock());
  const prev = useRef<Map<number, AgentSnapshot>>(new Map());
  const curr = useRef<AgentSnapshot[]>([]);
  const complete = useRef(onComplete);
  complete.current = onComplete;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(60);
  const [frame, setFrame] = useState<PlaybackFrame | null>(null);
  const [error, setError] = useState<string | null>(null);

  const frameOf = (s: Simulation): PlaybackFrame => {
    const progress = s.progress();
    const alpha = progress.done ? 1 : clock.current.fraction();
    return {
      agents: interpolateAgents(prev.current, curr.current, alpha),
      progress,
      counts: s.counts(),
      displaySec: progress.done ? progress.simSec : Math.max(0, progress.simSec - DT + alpha * DT),
    };
  };

  const reset = useCallback(() => {
    sim.current = null;
    clock.current.reset();
    prev.current = new Map();
    curr.current = [];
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
      if (steps) {
        // Keep the positions one step before the latest, to draw in between.
        if (steps > 1) s.step(steps - 1);
        prev.current = byId(s.snapshot());
        s.step(1);
        curr.current = s.snapshot();
      }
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
      curr.current = sim.current.snapshot();
      prev.current = byId(curr.current);
      setFrame(frameOf(sim.current));
    }
    if (!sim.current.done) setPlaying(true);
  }, [input]);

  const pause = useCallback(() => setPlaying(false), []);

  return { playing, speed, setSpeed, frame, error, play, pause, reset, finished: !!frame?.progress.done };
}
