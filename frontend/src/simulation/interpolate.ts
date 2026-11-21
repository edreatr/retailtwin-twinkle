import type { AgentSnapshot } from '../sim/engine';

/**
 * Positions to draw between two engine steps. `prev` is the snapshot one step before `curr`; `alpha` (0–1) is how
 * far through the next step real time has got. Purely visual: the engine itself only ever moves in whole steps.
 * Shoppers who just arrived are drawn where they are; shoppers who just left are not drawn.
 */
export function interpolateAgents(prev: ReadonlyMap<number, AgentSnapshot>, curr: readonly AgentSnapshot[], alpha: number): AgentSnapshot[] {
  const t = Math.min(1, Math.max(0, alpha));
  if (t === 1) return curr as AgentSnapshot[];
  return curr.map((a) => {
    const p = prev.get(a.id);
    return p ? { ...a, x: p.x + (a.x - p.x) * t, y: p.y + (a.y - p.y) * t } : a;
  });
}

export const byId = (agents: readonly AgentSnapshot[]) => new Map(agents.map((a) => [a.id, a]));

/** Simulated time as h:mm:ss. */
export function formatSimClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
