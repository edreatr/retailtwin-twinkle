import { describe, expect, it } from 'vitest';
import { normaliseWeights, weightsTotal } from '../domain/categories';
import { boxesOverlap, bounds, corners, findInvalidObjectIds, pointInBox, snapToWall } from '../domain/geometry';
import { inspectDxf } from '../domain/importers';
import { SCENARIO_PRESETS, createScenario, expectedVisitors, mixTotal, normaliseMix } from '../domain/missions';
import { buildNavGrid, nearestWalkable, reachableFrom, cellOf } from '../domain/navgrid';
import { layoutChecks } from '../domain/progress';
import { buildSampleProject, makeObject } from '../domain/sample';

describe('geometry', () => {
  it('computes corners and bounds of a rotated box', () => {
    const b = bounds({ x: 5, y: 5, width: 4, depth: 2, rotation: 90 });
    expect(b.minX).toBeCloseTo(4);
    expect(b.maxX).toBeCloseTo(6);
    expect(b.minY).toBeCloseTo(3);
    expect(b.maxY).toBeCloseTo(7);
    expect(corners({ x: 0, y: 0, width: 2, depth: 2, rotation: 0 })).toHaveLength(4);
  });
  it('tests point containment with rotation and margin', () => {
    const o = { x: 0, y: 0, width: 4, depth: 1, rotation: 90 };
    expect(pointInBox({ x: 0, y: 1.9 }, o)).toBe(true);
    expect(pointInBox({ x: 1.9, y: 0 }, o)).toBe(false);
    expect(pointInBox({ x: 0.7, y: 0 }, o, 0.3)).toBe(true);
  });
  it('detects overlap but allows touching', () => {
    const a = { x: 0, y: 0, width: 2, depth: 2, rotation: 0 };
    expect(boxesOverlap(a, { x: 1.5, y: 0, width: 2, depth: 2, rotation: 0 })).toBe(true);
    expect(boxesOverlap(a, { x: 2, y: 0, width: 2, depth: 2, rotation: 0 })).toBe(false);
    expect(boxesOverlap(a, { x: 1.2, y: 1.2, width: 2, depth: 2, rotation: 45 })).toBe(true);
  });
  it('flags out-of-bounds and overlapping fixtures but not the sample layout', () => {
    expect(findInvalidObjectIds(buildSampleProject().floorPlan.objects, 24, 16).size).toBe(0);
    const s = makeObject('gondola', 30, 5);
    const w = makeObject('wall', 5, 5, { width: 4, depth: 0.2 });
    const g = makeObject('gondola', 5, 5);
    const bad = findInvalidObjectIds([s, w, g], 24, 16);
    expect(bad.has(s.id)).toBe(true);
    expect(bad.has(g.id)).toBe(true);
  });
  it('snaps openings to the nearest wall', () => {
    const w = makeObject('wall', 12, 0, { width: 24, depth: 0.2 });
    const hit = snapToWall({ x: 5, y: 0.4 }, [w]);
    expect(hit).toMatchObject({ x: 5, y: 0, rotation: 0 });
    expect(snapToWall({ x: 5, y: 5 }, [w])).toBeNull();
  });
});

describe('scenario percentages', () => {
  it('all presets total 100', () => {
    for (const p of SCENARIO_PRESETS) expect(mixTotal(p.mix)).toBe(100);
  });
  it('normalises arbitrary mixes to exactly 100', () => {
    const n = normaliseMix({ quick: 10, considered: 10, exploratory: 10, social: 0 });
    expect(mixTotal(n)).toBe(100);
    expect(mixTotal(normaliseMix({ quick: 0, considered: 0, exploratory: 0, social: 0 }))).toBe(100);
    expect(mixTotal(normaliseMix({ quick: 33, considered: 33, exploratory: 33, social: 33 }))).toBe(100);
  });
  it('computes expected visitors', () => {
    expect(expectedVisitors(90, 12)).toBe(1080);
    // The normal day uses the survey-proxy default; the promo hypothesis shifts it towards considered shoppers.
    expect(createScenario('normal', 1).missionMix).toEqual({ quick: 32, considered: 43, exploratory: 14, social: 11 });
    expect(createScenario('normal', 1).missionMixSource).toBe('survey-proxy');
    expect(createScenario('promo', 1).missionMix.considered).toBeGreaterThan(43);
  });
});

describe('category weights', () => {
  it('sample weights total 100 and normalise keeps proportions', () => {
    const cats = buildSampleProject().context.categories;
    expect(weightsTotal(cats)).toBe(100);
    const n = normaliseWeights(cats.map((c) => ({ ...c, weight: c.weight * 2 })));
    expect(weightsTotal(n)).toBe(100);
    expect(n[0].weight).toBeGreaterThan(n[1].weight);
  });
});

describe('navigation grid & routing foundations', () => {
  const p = buildSampleProject();
  const g = buildNavGrid(p.floorPlan);
  it('blocks walls and fixtures but keeps openings passable', () => {
    const { r, c } = cellOf(g, { x: 12, y: 0 });
    expect(g.blocked[r * g.cols + c]).toBe(1); // north wall
    const e = cellOf(g, { x: 9, y: 15.95 });
    expect(g.blocked[e.r * g.cols + e.c]).toBe(0); // entrance
  });
  it('every category zone is reachable from the entrance', () => {
    const ent = p.floorPlan.objects.find((o) => o.kind === 'entrance')!;
    const start = nearestWalkable(g, { x: ent.x, y: ent.y - 0.5 })!;
    const reach = reachableFrom(g, start);
    for (const z of p.floorPlan.zones) {
      const cell = nearestWalkable(g, z, 10)!;
      expect(reach[cell.r * g.cols + cell.c]).toBe(1);
    }
  });
  it('a blocked walkpath severs reachability', () => {
    const fp = structuredClone(p.floorPlan);
    fp.walkpaths = [{ id: 'b', name: 'barrier', mode: 'blocked', width: 1, nodes: [{ x: 0.3, y: 8.5 }, { x: 23.7, y: 8.5 }] }];
    fp.objects = fp.objects.filter((o) => o.kind !== 'fixture');
    const g2 = buildNavGrid(fp);
    const start = nearestWalkable(g2, { x: 9, y: 15 })!;
    const reach = reachableFrom(g2, start);
    const north = nearestWalkable(g2, { x: 12, y: 5.5 }, 4)!;
    expect(reach[north.r * g2.cols + north.c]).toBe(0);
  });
  it('sample passes layout checks', () => {
    expect(layoutChecks(p).filter((c) => c.status === 'fail')).toEqual([]);
  });
});

describe('importers', () => {
  it('reads units, layers and entities from ASCII DXF', () => {
    const dxf = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'WALLS', '0', 'LINE', '8', 'WALLS', '0', 'CIRCLE', '8', 'COLUMNS', '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const s = inspectDxf(dxf);
    expect(s.units).toBe('millimetres');
    expect(s.layers).toEqual(['COLUMNS', 'WALLS']);
    expect(s.entities).toEqual({ LINE: 2, CIRCLE: 1 });
  });
});
