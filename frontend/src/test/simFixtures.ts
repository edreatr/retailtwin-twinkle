/** Shared fixtures for simulation tests: a small test room and its categories. */
import { createScenario } from '../domain/missions';
import { makeObject } from '../domain/sample';
import type { Category, FloorPlan, FloorPlanObject, Scenario, Zone } from '../domain/types';

export const ROOM_W = 20;
export const ROOM_D = 12;

export const wall = (x: number, y: number, len: number, rotation: number): FloorPlanObject => makeObject('wall', x, y, { width: len, depth: 0.2, rotation });

const zone = (cat: string, x0: number, y0: number, x1: number, y1: number): Zone => ({
  id: `z-${cat}`, name: cat, categoryId: cat, x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0, depth: y1 - y0,
});

/** 20 × 12 m room: entrance (x 6) and exit (x 14) in the south wall; zones a, b, c along the north, d in the west. */
export function room(objects: FloorPlanObject[], zones?: Zone[]): FloorPlan {
  return {
    id: 'fp-room', name: 'Test room', widthM: ROOM_W, depthM: ROOM_D, wallHeight: 3,
    objects: [
      wall(ROOM_W / 2, 0, ROOM_W + 0.2, 0), wall(0, ROOM_D / 2, ROOM_D, 90), wall(ROOM_W, ROOM_D / 2, ROOM_D, 90),
      wall(2.25, ROOM_D, 4.5, 0), wall(10.15, ROOM_D, 5.3, 0), wall(17.6, ROOM_D, 4.8, 0),
      makeObject('entrance', 6, ROOM_D, { width: 3 }), makeObject('exit', 14, ROOM_D, { width: 2.4 }),
      ...objects,
    ],
    zones: zones ?? [zone('a', 0.3, 0.3, 6.5, 5), zone('b', 6.8, 0.3, 13.2, 5), zone('c', 13.5, 0.3, 19.7, 5), zone('d', 0.3, 5.5, 6.5, 10)],
    walkpaths: [], underlay: null,
    source: { type: 'blank', fileName: null, status: 'confirmed', scaleConfirmed: true, notes: [] },
    layoutVersion: 1,
  };
}

export { zone as makeZone };

export const roomGondolas = () => [makeObject('gondola', 3.3, 2.6), makeObject('gondola', 10, 2.6), makeObject('gondola', 16.7, 2.6), makeObject('gondola', 3.3, 7.8)];

export const ROOM_CATS: Category[] = [
  { id: 'a', name: 'A', color: '#111', weight: 40 },
  { id: 'b', name: 'B', color: '#222', weight: 30 },
  { id: 'c', name: 'C', color: '#333', weight: 20 },
  { id: 'd', name: 'D', color: '#444', weight: 10 },
];

export function roomScenario(hours: number, arrivals: number, seed = 42): Scenario {
  const s = createScenario('normal', 1);
  return { ...s, id: 'scn-room', duration: { kind: 'custom', hours }, crowd: { level: 'custom', arrivalsPerHour: arrivals }, maxConcurrent: 200, seed };
}
