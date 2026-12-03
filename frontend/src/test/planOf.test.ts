import { expect, it } from 'vitest';
import { planOf } from '../analysis/insight';
import { makeObject } from '../domain/sample';
import type { FloorPlan, SimulationResult } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { meanGrids, summarise } from '../sim/ensemble';
import { room, ROOM_CATS, roomGondolas, roomScenario } from './simFixtures';

/** A full result (3 seeds) for a plan, with its layout snapshot, as the store saves it. */
function fullRun(fp: FloorPlan, id: string): SimulationResult {
  const runs = [42, 43, 44].map((seed) => {
    const sim = createSimulation({ floorPlan: fp, categories: ROOM_CATS, scenario: roomScenario(1, 120, 42), seed });
    sim.runToEnd();
    return sim.result();
  });
  return {
    ...runs[0], id, createdAt: id, ensemble: summarise(runs), grids: meanGrids(runs),
    layout: { layoutVersion: fp.layoutVersion, widthM: fp.widthM, depthM: fp.depthM, objects: fp.objects, zones: fp.zones, walkpaths: fp.walkpaths },
  };
}

const g = roomGondolas();
const v1 = room(g);
// v2: the gondola in zone d moves towards the entrance; a new gondola appears in zone b.
const moved = { ...g[3], x: 4.2, y: 9.4 };
const v2: FloorPlan = { ...room([g[0], g[1], g[2], moved, makeObject('gondola', 10, 4.2)]), layoutVersion: 2 };
const B = fullRun(v1, '2026-01');

it('draws each result on its own saved layout', () => {
  expect(planOf(B, v2)!.objects.find((o) => o.id === moved.id)!.x).toBe(g[3].x);
  const { layout: _l, ...old } = B;
  expect(planOf(old as SimulationResult, v2)).toBeNull(); // older version, no snapshot
});
