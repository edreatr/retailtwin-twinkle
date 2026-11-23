import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { emptyFloorPlan } from '../domain/sample';
import { buildSimGrid } from '../sim/grid';
import { cellAt, planRoute } from '../sim/path';
import { junctionAt } from '../editor/actions';
import type { Walkpath } from '../domain/types';

const L: Walkpath = { id: 'w', name: 'L', mode: 'preferred', width: 1.2, nodes: [{ x: 2, y: 2 }, { x: 2, y: 18 }, { x: 18, y: 18 }] };

describe('walkpaths steer routes', () => {
  it('a route laid along an L-shaped walkpath keeps to it at the bend instead of cutting across', () => {
    const fp = { ...emptyFloorPlan('t', 20, 20), walkpaths: [L] };
    const g = buildSimGrid(fp, 0.25, 0.2, 1.5); // off-path floor costs 1.5× (the default assumption)
    const route = planRoute(g, { x: 2, y: 2 }, cellAt(g, 18, 18))!;
    // 32 m on the path (cost 32) beats the 22.6 m diagonal off it (cost 33.9), so the shopper turns near the corner.
    expect(route.some((p) => Math.hypot(p.x - 2, p.y - 18) < 1)).toBe(true);
  });

  it('without the walkpath the same trip goes straight', () => {
    const fp = emptyFloorPlan('t', 20, 20);
    const g = buildSimGrid(fp, 0.25, 0.2, 1.5);
    const route = planRoute(g, { x: 2, y: 2 }, cellAt(g, 18, 18))!;
    expect(route.length).toBeLessThanOrEqual(2);
  });
});

describe('walkpaths can branch', () => {
  it('a click inside another path joins it on its centre line', () => {
    expect(junctionAt({ x: 2.4, y: 9.1 }, [L])).toEqual({ x: 2, y: 9.1 });
    expect(junctionAt({ x: 5, y: 9 }, [L])).toBeNull();
  });
});
