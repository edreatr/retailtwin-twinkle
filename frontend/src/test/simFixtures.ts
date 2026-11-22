/** Shared fixtures for simulation tests: a small test room, its categories, and a result fingerprint. */
import { createScenario } from '../domain/missions';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { Category, FloorPlan, FloorPlanObject, Scenario, SimulationResult, Zone } from '../domain/types';
import type { SimulationInput } from '../sim/engine';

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

/** The two scenarios whose engine-0.2.0 fingerprints are stored in simFingerprint020.json. */
export function fingerprintCases(): { name: string; input: SimulationInput }[] {
  const p = buildSampleProject();
  return [
    { name: 'room-1h', input: { floorPlan: room(roomGondolas()), categories: ROOM_CATS, scenario: roomScenario(1, 150) } },
    { name: 'sample-2h', input: { floorPlan: p.floorPlan, categories: p.context.categories, scenario: { ...p.scenarios[0], id: 'scn-sample', duration: { kind: 'custom', hours: 2 }, crowd: { level: 'custom', arrivalsPerHour: 200 } } } },
  ];
}

const COUNT_KEYS_020 = ['arrived', 'entered', 'balked', 'finished', 'inStore', 'waiting', 'routeFailures', 'crowdedSkips', 'timeouts', 'stuck'] as const;
const CATEGORY_KEYS_020 = ['categoryId', 'visits', 'reachPct', 'avgDwellSec', 'trafficSharePct', 'routeFailures'] as const;
const MISSION_KEYS_020 = ['arrived', 'entered', 'balked', 'finished', 'timeouts', 'avgTimeInStoreSec', 'avgCategoriesVisited'] as const;

/** FNV-1a over a string, as 8 hex digits. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/**
 * Every result field that engine 0.2.0 produced (later fields are ignored), hashed. Two results with the same
 * fingerprint agree on all of those fields to the last bit of every number.
 */
export function fingerprint020(r: SimulationResult) {
  const pick = <T extends object, K extends keyof T>(o: T, keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  const core = {
    counts: pick(r.counts, COUNT_KEYS_020),
    peakConcurrent: r.peakConcurrent,
    totalVisitors: r.totalVisitors,
    avgDwellSec: r.avgDwellSec,
    avgCategoriesVisited: r.avgCategoriesVisited,
    avgPathMetres: r.avgPathMetres,
    categories: r.categories.map((c) => pick(c, CATEGORY_KEYS_020)),
    missions: Object.fromEntries(Object.entries(r.missions).map(([m, v]) => [m, pick(v, MISSION_KEYS_020)])),
    simulatedSec: r.meta.simulatedSec,
  };
  return {
    counts: core.counts,
    core: fnv(JSON.stringify(core)),
    footfall: fnv(JSON.stringify(r.grids.footfall)),
    dwell: fnv(JSON.stringify(r.grids.dwell)),
    congestion: fnv(JSON.stringify(r.grids.congestion)),
  };
}
