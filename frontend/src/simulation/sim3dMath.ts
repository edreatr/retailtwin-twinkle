import type { AgentSnapshot } from '../sim/engine';

/** Shopper figure proportions, metres (the engine's shopper radius is 0.2 m). */
export const FIGURE = { radius: 0.17, bodyHeight: 1.3, headRadius: 0.12, headY: 1.5 } as const;

export type FloorMarker = 'none' | 'browsing' | 'impulse';

/** The floor ring under a shopper: amber on an unplanned stop, dark while browsing a planned visit, none while walking. */
export const markerFor = (a: Pick<AgentSnapshot, 'impulse' | 'status'>): FloorMarker => (a.impulse ? 'impulse' : a.status === 'browsing' ? 'browsing' : 'none');

/**
 * Walking direction per shopper, smoothed from successive drawn positions (the snapshot has no heading). Standing
 * shoppers keep their last heading, so a follow camera doesn't spin while someone browses.
 */
export class HeadingTracker {
  private last = new Map<number, { x: number; y: number; hx: number; hy: number }>();

  update(agents: readonly Pick<AgentSnapshot, 'id' | 'x' | 'y'>[], smoothing = 0.25): void {
    const next = new Map<number, { x: number; y: number; hx: number; hy: number }>();
    for (const a of agents) {
      const p = this.last.get(a.id);
      let hx = p?.hx ?? 0;
      let hy = p?.hy ?? -1; // new shoppers face into the store (north on the plan) until they move
      if (p) {
        const dx = a.x - p.x;
        const dy = a.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d > 1e-4) {
          hx += (dx / d - hx) * smoothing;
          hy += (dy / d - hy) * smoothing;
          const n = Math.hypot(hx, hy) || 1;
          hx /= n;
          hy /= n;
        }
      }
      next.set(a.id, { x: a.x, y: a.y, hx, hy });
    }
    this.last = next;
  }

  heading(id: number): { hx: number; hy: number } | null {
    const h = this.last.get(id);
    return h ? { hx: h.hx, hy: h.hy } : null;
  }
}

/**
 * Follow camera: behind and above the shopper, looking a little ahead of them. Plan (x, y) maps to world (x, z);
 * world y is up. Returns world coordinates.
 */
export function followPose(a: { x: number; y: number }, h: { hx: number; hy: number }, back = 3.2, up = 2.4, ahead = 2) {
  return {
    position: [a.x - h.hx * back, up, a.y - h.hy * back] as [number, number, number],
    target: [a.x + h.hx * ahead, 0.9, a.y + h.hy * ahead] as [number, number, number],
  };
}

/** Next shopper to follow: the one after `current` in id order, wrapping around; null when the store is empty. */
export function nextShopper(agents: readonly Pick<AgentSnapshot, 'id'>[], current: number | null): number | null {
  if (!agents.length) return null;
  const ids = agents.map((a) => a.id).sort((p, q) => p - q);
  if (current === null) return ids[0];
  return ids.find((id) => id > current) ?? ids[0];
}
