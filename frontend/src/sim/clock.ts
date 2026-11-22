import { DT } from './engine';

/** Real time per animation frame is capped, so returning to a background tab does not jump hours ahead. */
export const MAX_FRAME_MS = 100;

/** Playback speeds: simulated seconds per real second. */
export const PLAYBACK_SPEEDS = [1, 10, 60, 600] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

/**
 * Turns real elapsed time into whole engine steps for live playback. Leftover time carries over to the next frame,
 * so playback speed is exact on average. Only the number of steps per frame depends on real time; the steps
 * themselves are the fixed engine steps, so playback reaches the same result as a worker run with the same seed.
 */
export class StepClock {
  private acc = 0;

  advance(realMs: number, speed: number): number {
    this.acc += (Math.min(Math.max(0, realMs), MAX_FRAME_MS) / 1000) * Math.max(0, speed);
    const steps = Math.floor(this.acc / DT + 1e-9);
    this.acc = Math.max(0, this.acc - steps * DT);
    return steps;
  }

  /** How far real time has got into the next engine step, 0–1 (for drawing shoppers between steps). */
  fraction(): number {
    return Math.min(1, Math.max(0, this.acc / DT));
  }

  reset() {
    this.acc = 0;
  }
}
