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
    // The normal day: 58% recreational shoppers (Williams et al. 1985); a sale shifts it towards considered shoppers.
    expect(createScenario('normal', 1).missionMix).toEqual({ quick: 18, considered: 24, exploratory: 32, social: 26 });
    expect(createScenario('normal', 1).missionMixSource).toBe('survey-proxy');
    expect(createScenario('promo', 1).missionMix.considered).toBeGreaterThan(24);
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

describe('lookup tables first, AI only for custom input', () => {
  it('built-in categories come from the table with a role and a short justification', async () => {
    const { suggestedCategories, customCategories, RETAIL_TYPES } = await import('../domain/categories');
    for (const t of RETAIL_TYPES) {
      if (t.id === 'custom') { expect(t.categories).toEqual([]); continue; } // the designer names their own
      expect(t.categories.reduce((s, c) => s + c.weight, 0), t.id).toBe(100);
      for (const c of t.categories) expect(c.why.length, `${t.id}/${c.name}`).toBeGreaterThan(10);
    }
    const cats = suggestedCategories('beauty');
    expect(cats.every((c) => c.rationale && c.role)).toBe(true);
    expect(customCategories('beauty', cats)).toEqual([]);
  });

  it('a renamed or added category, or the custom store type, needs the AI', async () => {
    const { suggestedCategories, customCategories } = await import('../domain/categories');
    const cats = suggestedCategories('beauty');
    const renamed = cats.map((c, i) => (i === 0 ? { ...c, name: 'K-beauty masks' } : c));
    expect(customCategories('beauty', renamed).map((c) => c.name)).toEqual(['K-beauty masks']);
    expect(suggestedCategories('custom')).toEqual([]); // no placeholders: the designer names their own
    expect(customCategories('custom', [{ id: 'x', name: 'Running shoes', color: '#000', weight: 100 }])).toHaveLength(1);
  });

  it('every built-in scenario explains each mission share in one line; custom starts with an empty description', () => {
    for (const p of SCENARIO_PRESETS) for (const m of ['quick', 'considered', 'exploratory', 'social'] as const) expect(p.why[m].length, `${p.id}/${m}`).toBeGreaterThan(10);
    expect(createScenario('custom', 1).notes).toBe('');
  });

  it('without the backend, the AI clients return labelled defaults instead of failing', async () => {
    const { suggestMix, suggestWeights } = await import('../api/contextApi');
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    try {
      const mix = await suggestMix({ storeType: 'Beauty', scenarioName: 'Pop-up', description: 'idol signing', dayType: 'weekend' });
      expect(mix.status).toBe('default-fallback');
      expect(mix.missionMix.considered.base).toBe(24);
      const w = await suggestWeights({ location: null, storeType: 'Beauty', categories: ['A', 'B'] });
      expect(w.status).toBe('default-fallback');
      expect(w.categories.map((c) => c.weight)).toEqual([50, 50]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('category palette', () => {
  it('saved projects on the old bright palette are recoloured slot for slot; custom colours are kept', async () => {
    const { migrateProject } = await import('../domain/migrate');
    const { CATEGORY_COLORS, OLD_PALETTES } = await import('../domain/categories');
    const p = buildSampleProject();
    const old = { ...p, schemaVersion: 3, context: { ...p.context, categories: p.context.categories.map((c, i) => ({ ...c, color: i === 4 ? '#123456' : OLD_PALETTES[i % 2][i] })) } };
    const m = migrateProject(old);
    expect(m.context.categories.map((c) => c.color)).toEqual([...CATEGORY_COLORS.slice(0, 4), '#123456']);
  });
});
