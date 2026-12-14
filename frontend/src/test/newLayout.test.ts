import { describe, expect, it } from 'vitest';
import { designNotes } from '../analysis/analysis';
import { briefScore, defaultBrief, storeNet, targetsOf } from '../analysis/brief';
import { unreachableIds } from '../analysis/generate';
import { buildLayout, defaultConcepts, floorShares } from '../analysis/newLayout';
import { findInvalidObjectIds, fixtureZone, pointInZone } from '../domain/geometry';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { FloorPlan, SimulationResult } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { meanGrids, summarise } from '../sim/ensemble';
import { buildSimInput } from '../simulation/simInput';

const p = buildSampleProject();
const sc = { ...p.scenarios[0], crowd: { ...p.scenarios[0].crowd, arrivalsPerHour: 260 }, duration: { kind: 'custom' as const, hours: 1 } };
p.scenarios = [sc];
const cats = p.context.categories;
const run = (fp: FloorPlan = p.floorPlan, seeds = [11, 12, 13]): SimulationResult => {
  const runs = seeds.map((seed) => {
    const sim = createSimulation(buildSimInput({ ...p, floorPlan: fp }, sc, seed));
    sim.runToEnd();
    return sim.result();
  });
  return { ...runs[0], ensemble: summarise(runs), grids: meanGrids(runs) };
};

describe('new layout', () => {
  const r = run();
  const brief = defaultBrief(designNotes(r, cats, p.floorPlan));
  const concepts = defaultConcepts(p.floorPlan, cats, brief);

  it('builds every concept: all categories zoned, fixtures in their zone, nothing overlapping or unreachable', () => {
    for (const c of [...concepts, { ...concepts[0], name: 'Boutique', style: 'boutique' as const, angle: 20 }]) {
      const b = buildLayout(p.floorPlan, cats, brief, c)!;
      expect(b).toBeTruthy();
      const fp = b.fp;
      const shares = floorShares(fp);
      for (const id of c.order) expect(shares[id]).toBeGreaterThan(0);
      const merch = fp.objects.filter((o) => ['shelf', 'gondola', 'table'].includes(o.kind));
      expect(merch.length).toBeGreaterThan(5);
      const bad = findInvalidObjectIds(fp.objects, fp.widthM, fp.depthM);
      for (const o of merch) expect(bad.has(o.id)).toBe(false);
      expect(unreachableIds(fp, cats).size).toBe(0);
      for (const o of merch) expect(fixtureZone(o, fp.zones)?.categoryId).toBeTruthy();
      // The store's own fixtures, moved: same ids, sizes and kinds; nothing new except AI ideas.
      for (const o of merch) {
        const was = p.floorPlan.objects.find((x) => x.id === o.id);
        expect(was).toBeTruthy();
        expect([was!.width, was!.depth, was!.kind]).toEqual([o.width, o.depth, o.kind]);
      }
      console.log(c.name, c.style, '| fixtures', b.fixtures, '/', p.floorPlan.objects.filter((o) => ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(o.kind)).length, '| not placed', b.notPlaced, '| shares', b.shares.map((s) => `${s.id.slice(-6)} ${s.before.toFixed(0)}→${s.after.toFixed(0)}% d${s.depth.toFixed(1)}`).join(', '));
    }
  });

  it('keeps a cashier zone where it is, with its counter', () => {
    const z0 = p.floorPlan.zones.find((z) => z.categoryId)!;
    const fp0 = { ...p.floorPlan, zones: p.floorPlan.zones.map((z) => (z.id === z0.id ? { ...z, name: 'Cashier' } : z)) };
    for (const c of concepts) {
      const b = buildLayout(fp0, cats, brief, c);
      if (!b) continue;
      const kept = b.fp.zones.find((z) => z.id === z0.id);
      expect(kept).toBeTruthy();
      expect([kept!.x, kept!.y, kept!.width, kept!.depth]).toEqual([z0.x, z0.y, z0.width, z0.depth]);
    }
  });

  it('keeps zones and fixtures on the real floor of an odd-shaped store', () => {
    const W = p.floorPlan.widthM, D = p.floorPlan.depthM;
    // An L-shaped lease line: the back-right quarter is not the store's.
    const L = [{ x: 0, y: 0 }, { x: W * 0.55, y: 0 }, { x: W * 0.55, y: D * 0.45 }, { x: W, y: D * 0.45 }, { x: W, y: D }, { x: 0, y: D }];
    const fp0 = { ...p.floorPlan, storeOutline: L };
    const inL = (q: { x: number; y: number }) => !(q.x > W * 0.55 + 0.01 && q.y < D * 0.45 - 0.01);
    for (const c of concepts) {
      const b = buildLayout(fp0, cats, brief, c);
      if (!b) continue;
      for (const z of b.fp.zones.filter((z) => !fp0.zones.some((x) => x.id === z.id))) for (const q of z.polygon ?? []) expect(inL(q)).toBe(true);
      const moved = b.fp.objects.filter((o) => ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(o.kind) && p.floorPlan.objects.find((x) => x.id === o.id && (x.x !== o.x || x.y !== o.y)));
      for (const o of moved) expect(inL(o)).toBe(true);
    }
  });

  it('puts a spa at the back, off the walkway', () => {
    const spaId = concepts[0].order[0]; // the concept wants it at the front: privacy wins
    const cats2 = cats.map((c) => (c.id === spaId ? { ...c, name: 'Skin spa' } : c));
    const b = buildLayout(p.floorPlan, cats2, brief, concepts[0])!;
    expect(b.private.length).toBe(1);
    const sh = b.shares.find((x) => x.id === spaId)!;
    expect(sh.depth).toBeGreaterThan(0.6);
    const z = b.fp.zones.find((x) => x.categoryId === spaId && !p.floorPlan.zones.some((y) => y.id === x.id))!;
    // The walkway does not run through it.
    const w = b.fp.walkpaths.find((x) => x.mode === 'preferred')!;
    for (const n of w.nodes) expect(pointInZone(n, z)).toBe(false);
    expect(unreachableIds(b.fp, cats2).size).toBe(0);
    console.log('spa depth', sh.depth.toFixed(2), '| fixtures', b.fixtures, 'not placed', b.notPlaced);
  });

  it('leaves small rooms behind a door alone: nothing moves in, what is inside stays', () => {
    const fp0 = p.floorPlan;
    const sales = fp0.zones.filter((z) => z.categoryId && !z.staffOnly);
    const z = [...sales].sort((a, b) => b.width * b.depth - a.width * a.depth)[0];
    // A 3 x 3 m room in the biggest zone's corner, its door a 1 m gap in the bottom wall.
    const x0 = z.x - z.width / 2 + 0.3, y0 = z.y - z.depth / 2 + 0.3, S = 3, T = 0.15;
    const wall = (x: number, y: number, w: number, d: number) => makeObject('wall', x, y, { width: w, depth: d, height: 2.6 });
    const room = [
      wall(x0 + S / 2, y0, S, T), wall(x0, y0 + S / 2, T, S), wall(x0 + S, y0 + S / 2, T, S),
      wall(x0 + 0.5, y0 + S, 1, T), wall(x0 + S - 0.75, y0 + S, 1.5, T),
    ];
    const inside = makeObject('table', x0 + S / 2, y0 + S / 2, { width: 1, depth: 0.6 });
    const others = fp0.objects.filter((o) => !(o.x > x0 - 0.2 && o.x < x0 + S + 0.2 && o.y > y0 - 0.2 && o.y < y0 + S + 0.2));
    const fp1 = { ...fp0, objects: [...others, ...room, inside] };
    const b = buildLayout(fp1, cats, brief, concepts[0])!;
    const t = b.fp.objects.find((o) => o.id === inside.id)!;
    expect([t.x, t.y]).toEqual([inside.x, inside.y]);
    const into = b.fp.objects.filter((o) => o.id !== inside.id && ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(o.kind) && o.x > x0 && o.x < x0 + S && o.y > y0 && o.y < y0 + S);
    expect(into).toEqual([]);
  });

  it('places AI fixture ideas in their category zone', () => {
    const cat = concepts[0].order[0];
    const idea = { name: 'Tester bar', why: 'Let shoppers try before they buy.', categoryId: cat, widthM: 1.6, depthM: 0.6, heightM: 1.4, parts: [{ shape: 'box' as const, x: 0, y: 0, z: 0, w: 1.6, d: 0.6, h: 0.9, finish: 'body' as const }, { shape: 'box' as const, x: 0, y: 0.25, z: 0.9, w: 1.4, d: 0.05, h: 0.5, finish: 'glass' as const }] };
    const b = buildLayout(p.floorPlan, cats, brief, { ...concepts[0], ideas: [idea] })!;
    const o = b.fp.objects.find((x) => x.idea);
    expect(o).toBeTruthy();
    expect(o!.name).toBe('Tester bar (AI idea)');
    expect(fixtureZone(o!, b.fp.zones)?.categoryId).toBe(cat);
    expect(b.ideas).toEqual(['Tester bar (AI idea)']);
  });

  it.skipIf(!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.NEW_REPORT)('report: concept scores', () => {
    const t = targetsOf(brief, designNotes(r, cats, p.floorPlan), cats, r);
    for (const c of concepts) {
      const b = buildLayout(p.floorPlan, cats, brief, c)!;
      const rc = run(b.fp);
      console.log(c.name, '| brief', briefScore(t, r, rc, true).toFixed(2), '| store', storeNet(r, rc).toFixed(2));
    }
  }, 300_000);
});
