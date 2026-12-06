import { describe, expect, it } from 'vitest';
import { distanceToZone, fixtureZone, pointInBox, pointInZone } from '../domain/geometry';
import { buildNavGrid, cellOf, nearestWalkable, reachableFrom } from '../domain/navgrid';
import { layoutChecks, unreachableZones } from '../domain/progress';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { Category, FloorPlan, FloorPlanObject, Zone } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { buildSimGrid, cellCentre } from '../sim/grid';
import { roomScenario } from './simFixtures';

// S1 (fixtures/round11): 30 × 20 m, main entrance in the south wall, a staff door into BOH in the north wall, and the
// escalator core as the 3D import gives it (two landings + two locked "no walking" runs, source 'escalator').
const W = 30;
const D = 20;
const wall = (x: number, y: number, len: number, rotation: number) => makeObject('wall', x, y, { width: len, depth: 0.2, rotation });
const esc = (over: Partial<FloorPlanObject>) => ({ ...makeObject(over.kind ?? 'entrance', over.x!, over.y!), ...over, source: 'escalator' as const, locked: true, permanent: true });
const rect = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<Zone> = {}): Zone => ({
  id, name: id, categoryId: id, x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0, depth: y1 - y0, ...extra,
});
const ZONES: Zone[] = [
  { ...rect('skincare', 0.2, 0.2, 10, 11), polygon: [{ x: 0.2, y: 0.2 }, { x: 10, y: 0.2 }, { x: 10, y: 7.5 }, { x: 5, y: 7.5 }, { x: 5, y: 11 }, { x: 0.2, y: 11 }] },
  rect('makeup', 10, 0.2, 22, 7.5),
  rect('boh', 22, 0.2, 29.8, 3.5, { staffOnly: true }),
  rect('fragrance', 22, 3.5, 29.8, 12),
  rect('cafe', 0.2, 12, 8, 19.8),
  rect('lifestyle', 8, 14, 16, 19.8),
  rect('mens', 20, 12, 29.8, 19.8),
];
const CATS: Category[] = ZONES.map((z, i) => ({ id: z.id, name: z.id, color: '#888', weight: 10 + i }));

function s1(extra: FloorPlanObject[] = [], zones = ZONES): FloorPlan {
  return {
    id: 'fp-s1', name: 'S1', widthM: W, depthM: D, wallHeight: 3.2,
    objects: [
      wall(13, 0.1, 26, 0), wall(28.5, 0.1, 3, 0), // north, staff door gap at x 26-27
      wall(2, 19.9, 4, 0), wall(18.5, 19.9, 23, 0), // south, main entrance gap at x 4-7
      wall(0.1, 10, 20, 90), wall(29.9, 10, 20, 90),
      makeObject('entrance', 5.5, 19.9, { width: 3 }),
      makeObject('door', 26.5, 0.1, { width: 1 }), // Staff door into BOH
      esc({ id: 'm3d-esc-1', x: 20.15, y: 9.0, rotation: -90, width: 1, depth: 0.2 }),
      esc({ id: 'm3d-esc-1-run', kind: 'wall', x: 15.375, y: 9.0, width: 8.75, depth: 1.16, height: 1 }),
      esc({ id: 'm3d-esc-2', x: 11.06, y: 11.0, rotation: -90, width: 1, depth: 0.2 }),
      esc({ id: 'm3d-esc-2-run', kind: 'wall', x: 15.71, y: 11.0, width: 8.5, depth: 1.16, height: 1 }),
      makeObject('gondola', 3, 4), makeObject('gondola', 3, 8), makeObject('shelf', 16, 0.6, { width: 8, depth: 0.5 }),
      makeObject('table', 15, 4.5), makeObject('table', 25.9, 8), makeObject('counter', 18, 18), makeObject('table', 4, 16),
      makeObject('gondola', 25, 16),
      makeObject('gondola', 25, 2), // stock in BOH: never a shopping target
      ...extra,
    ],
    zones, walkpaths: [], underlay: null,
    source: { type: 'blank', fileName: null, status: 'confirmed', scaleConfirmed: true, notes: [] },
    layoutVersion: 1,
  };
}

describe('round 11: shoppers keep out of staff-only zones and the escalator core', () => {
  it('no shopper ever stands in BOH or on an escalator run over a full seeded run; unzoned floor is still used', () => {
    const fp = s1();
    const g = buildSimGrid(fp, 0.25, 0.2);
    const boh = ZONES.find((z) => z.staffOnly)!;
    const runs = fp.objects.filter((o) => o.source === 'escalator' && o.kind === 'wall');
    const sim = createSimulation({ floorPlan: fp, categories: CATS, scenario: roomScenario(1, 400, 11) });
    let seen = 0;
    let unzoned = 0;
    while (!sim.done) {
      sim.step(1);
      for (const a of sim.snapshot()) {
        seen++;
        const { c, r } = cellOf(g, a);
        expect(pointInZone(cellCentre(g, r * g.cols + c), boh)).toBe(false);
        expect(runs.some((o) => pointInBox(a, o, 0))).toBe(false);
        if (!ZONES.some((z) => pointInZone(a, z))) unzoned++;
      }
    }
    expect(seen).toBeGreaterThan(1000);
    expect(unzoned).toBeGreaterThan(0);
    // the BOH gondola is not a shopping target, so it is not reported as an unreachable fixture either
    const res = sim.result();
    expect(res.fixtures.some((f) => f.fixtureId === fp.objects.at(-1)!.id)).toBe(false);
    expect(res.fixtures.some((f) => f.unreachable)).toBe(false);
  });

  it('a zone no entrance can reach is reported; a staff-only zone never is', () => {
    // a walled-in room inside Fragrance's corner, zoned as its own sales zone
    const shut = rect('shut', 24, 5, 27, 7);
    const box = [wall(25.5, 4.9, 3.2, 0), wall(25.5, 7.1, 3.2, 0), wall(23.9, 6, 2.4, 90), wall(27.1, 6, 2.4, 90)];
    expect(unreachableZones(s1(box, [...ZONES, shut])).map((z) => z.id)).toEqual(['shut']);
    expect(unreachableZones(s1())).toEqual([]);
    // the layout check says the same, from the same function
    const p = buildSampleProject();
    const checks = layoutChecks({ ...p, floorPlan: s1(box, [...ZONES, shut]) });
    expect(checks.find((c) => c.id === 'reach')?.detail).toContain('shut');
  });

  it('with no staff-only zone the walking grid is unchanged', () => {
    const plain = s1([], ZONES.map((z) => ({ ...z, staffOnly: undefined })));
    const a = buildSimGrid(plain, 0.25, 0.2);
    const b = buildSimGrid(s1(), 0.25, 0.2);
    let diff = 0;
    for (let i = 0; i < a.blocked.length; i++) if (a.blocked[i] !== b.blocked[i]) diff++;
    expect(diff).toBeGreaterThan(0); // BOH is blocked only when it is staff-only
    const boh = ZONES.find((z) => z.staffOnly)!;
    // only cells touching BOH change (centre within half a cell diagonal of it)
    for (let i = 0; i < a.blocked.length; i++) if (a.blocked[i] !== b.blocked[i]) expect(distanceToZone(cellCentre(a, i), boh)).toBeLessThanOrEqual((0.25 * Math.SQRT2) / 2 + 1e-9);
  });
});

describe('round 11b: a bare model with a zoning plan is still shopped', () => {
  const bare = () => {
    const fp = s1();
    return { ...fp, objects: fp.objects.filter((o) => !['gondola', 'shelf', 'table', 'counter'].includes(o.kind)) };
  };

  it('zones with no fixtures are browsed on their open floor (stops > 0), never BOH', () => {
    const sim = createSimulation({ floorPlan: bare(), categories: CATS, scenario: roomScenario(1, 400, 11) });
    while (!sim.done) sim.step(1);
    const res = sim.result();
    expect(res.avgStops).toBeGreaterThan(0.5);
    const floors = res.fixtures.filter((f) => f.fixtureId.startsWith('zone-floor:'));
    expect(floors.map((f) => f.fixtureId).sort()).toEqual(ZONES.filter((z) => !z.staffOnly).map((z) => `zone-floor:${z.id}`).sort());
    expect(floors.reduce((s, f) => s + f.stops, 0)).toBeGreaterThan(0);
  });

  it('a zone that has fixtures gets no open-floor target', () => {
    const fp = s1();
    const sim = createSimulation({ floorPlan: fp, categories: CATS, scenario: roomScenario(1, 100, 11) });
    const floors = sim.result().fixtures.filter((f) => f.fixtureId.startsWith('zone-floor:')).map((f) => f.fixtureId);
    const stocked = ZONES.filter((z) => fp.objects.some((o) => fixtureZone(o, ZONES)?.id === z.id)).map((z) => `zone-floor:${z.id}`);
    expect(stocked.length).toBeGreaterThan(3);
    expect(floors.filter((id) => stocked.includes(id))).toEqual([]);
  });

  it('a fixture just outside a zone edge (≤ 0.5 m) belongs to it; further out it does not', () => {
    const z = rect('a', 0, 0, 4, 4);
    expect(fixtureZone(makeObject('shelf', 4.4, 2), [z])?.id).toBe('a');
    expect(fixtureZone(makeObject('shelf', 4.7, 2), [z])).toBeUndefined();
  });
});

describe('round 11b: shoppers stay inside the lease line (open shopfront onto a corridor)', () => {
  // S1 with a 3 m "corridor" strip west of a lease line at x = 3; the entrance sits on the line.
  const withOutline = () => {
    const fp = s1();
    return {
      ...fp,
      storeOutline: [{ x: 3, y: 0.2 }, { x: 29.8, y: 0.2 }, { x: 29.8, y: 19.8 }, { x: 3, y: 19.8 }],
      objects: [...fp.objects.filter((o) => o.kind !== 'entrance' || o.source === 'escalator'), makeObject('entrance', 3, 10, { width: 2, rotation: 90 })],
    };
  };

  it('no shopper ever stands outside the lease line, and shoppers still come in and shop', () => {
    const fp = withOutline();
    const sim = createSimulation({ floorPlan: fp, categories: CATS, scenario: roomScenario(1, 300, 5) });
    let seen = 0, outside = 0;
    while (!sim.done) {
      sim.step(1);
      for (const a of sim.snapshot()) { seen++; if (a.x < 3 - 0.3) outside++; }
    }
    expect(seen).toBeGreaterThan(1000);
    expect(outside).toBe(0);
    expect(sim.result().avgStops).toBeGreaterThan(0.5);
  });

  it('without a lease line the grid is unchanged', () => {
    const a = buildSimGrid(s1(), 0.25, 0.2);
    const b = buildSimGrid({ ...s1(), storeOutline: null }, 0.25, 0.2);
    expect(Array.from(a.blocked)).toEqual(Array.from(b.blocked));
  });

});

describe('round 11b: an entrance drawn thin on a thick wall still lets shoppers in (A103 PDF)', () => {
  it('a 0.2 m deep entrance on a 0.22 m wall opens the whole inflated band', () => {
    const wall = makeObject('wall', 10, 14.89, { width: 20, depth: 0.22 });
    const fp = { ...s1(), widthM: 20, depthM: 15, zones: [], walkpaths: [], storeOutline: null,
      objects: [wall, makeObject('entrance', 9.5, 14.89, { width: 3, depth: 0.2 })] };
    const g = buildNavGrid(fp);
    const inside = cellOf(g, { x: 9.5, y: 14 });
    const seen = reachableFrom(g, nearestWalkable(g, fp.objects[1])!);
    expect(seen[inside.r * g.cols + inside.c]).toBe(1);
  });
});

describe('round 11b: an entrance cuts its wall, never a fixture standing in it (mirror stations on the shopfront)', () => {
  it('cells of a fixture that covers an entrance stay blocked', () => {
    const wall = makeObject('wall', 0.11, 10, { width: 20, depth: 0.22, rotation: 90 });
    const mirror = makeObject('fixture', 0.9, 10, { width: 4, depth: 1.6, rotation: 90 });
    const fp = { ...s1(), widthM: 20, depthM: 20, zones: [], walkpaths: [], storeOutline: null,
      objects: [wall, mirror, makeObject('entrance', 0.11, 10, { width: 2, depth: 0.2, rotation: 90 })] };
    const g = buildNavGrid(fp);
    const at = cellOf(g, { x: 0.375, y: 10 }); // inside the entrance's cleared strip and under the mirror
    expect(g.blocked[at.r * g.cols + at.c]).toBe(1);
  });
});
