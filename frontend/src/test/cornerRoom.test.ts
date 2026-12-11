/** Walkers pass a corner with some room (engine 0.18.0): route bends are nudged off the obstacle's corner. */
import { describe, expect, it } from 'vitest';
import { makeObject } from '../domain/sample';
import { buildSimGrid } from '../sim/grid';
import { CORNER_ROOM_M, lineOfSight, planRoute } from '../sim/path';
import { room } from './simFixtures';

describe('corner room', () => {
  it('a route round a gondola bends well clear of its corners, and every leg is still walkable', () => {
    const block = makeObject('gondola', 10, 6, { width: 6, depth: 2, rotation: 90 }); // runs north-south, x 9–11, y 3–9
    const g = buildSimGrid(room([block]), 0.25, 0.2);
    const from = { x: 6.125, y: 6.125 };
    const route = planRoute(g, from, Math.floor(6 / 0.25) * g.cols + Math.floor(14 / 0.25))!;
    const corners = [[9, 3], [11, 3], [9, 9], [11, 9]];
    for (const p of route.slice(0, -1)) {
      const d = Math.min(...corners.map(([x, y]) => Math.hypot(p.x - x, p.y - y)));
      expect(d).toBeGreaterThan(0.2 + CORNER_ROOM_M * 0.6); // body radius plus most of the extra room
    }
    let prev = from;
    for (const p of route) {
      expect(lineOfSight(g, prev, p)).toBe(true);
      prev = p;
    }
  });
});
