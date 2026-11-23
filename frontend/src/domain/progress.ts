import { buildNavGrid, nearestWalkable, reachableFrom } from './navgrid';
import { fixtureZone, pointInBox, pointInZone } from './geometry';
import { mixTotal } from './missions';
import { weightsTotal } from './categories';
import { categoryAreas, weightBasisOf } from '../sim/inputs';
import type { Project, StageId } from './types';

export interface Check {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export const STAGES: { id: StageId; label: string; short: string; blurb: string }[] = [
  { id: 'import', label: 'Import Floor Plan', short: 'Import', blurb: 'Bring in a drawing or start from a sample' },
  { id: 'editor', label: 'Layout Editor', short: 'Editor', blurb: 'Inspect and edit the store in 2D / 3D' },
  // Store Context and Scenario are one tab: location and setting sit above the scenario. Categories are set in Design.
  { id: 'scenario', label: 'Scenario', short: 'Scenario', blurb: 'Store context, shopper missions, time frame and crowd' },
  { id: 'simulation', label: 'Simulation', short: 'Simulation', blurb: 'Run agent-based shopper movement' },
  { id: 'results', label: 'Results & Insights', short: 'Results', blurb: 'Heatmaps, reach and recommendations' },
];

export function layoutChecks(p: Project): Check[] {
  const fp = p.floorPlan;
  const out: Check[] = [];
  const entrances = fp.objects.filter((o) => o.kind === 'entrance');
  // One entity: shoppers come in and leave through the same entrance / exit (a separate exit in older plans also counts).
  out.push({
    id: 'entrance',
    label: 'Entrance / exit defined',
    status: entrances.length ? 'pass' : 'fail',
    detail: entrances.length ? `${entrances.length} entrance / exit${entrances.length === 1 ? '' : 's'}` : 'Add at least one entrance / exit; shoppers come in and leave there.',
  });
  const walls = fp.objects.filter((o) => o.kind === 'wall').length;
  out.push({ id: 'walls', label: 'Store boundary', status: walls >= 3 ? 'pass' : 'warn', detail: `${walls} wall segment(s)` });
  // Every category needs a zone of its own (not just as many zones as categories).
  const cats = p.context.categories;
  const zoned = fp.zones.filter((z) => z.categoryId && cats.some((c) => c.id === z.categoryId)).length;
  const missing = cats.filter((c) => !fp.zones.some((z) => z.categoryId === c.id));
  out.push({
    id: 'zones',
    label: 'Category zones',
    status: cats.length && !missing.length ? 'pass' : zoned > 0 ? 'warn' : 'fail',
    detail: !cats.length ? 'No categories yet' : missing.length ? `${zoned} zone(s); no zone yet for ${missing.map((c) => c.name).join(', ')}` : `${zoned} zone(s) for ${cats.length} categories`,
  });
  if (entrances.length) {
    // Same rules as the simulation (sim/targets.ts, sim/fixtures.ts): shoppers start on any walkable cell across ANY
    // entrance / exit's width (both sides of the wall), and a zone is reachable when shoppers can stand on its floor or
    // in front of (within 0.6 m of) a fixture standing in it.
    const g = buildNavGrid(fp);
    const reach = new Uint8Array(g.cols * g.rows);
    const cellPt = (i: number) => ({ x: ((i % g.cols) + 0.5) * g.cell, y: (Math.floor(i / g.cols) + 0.5) * g.cell });
    const fill = (c: { c: number; r: number }) => {
      if (reach[c.r * g.cols + c.c]) return;
      const r = reachableFrom(g, c);
      for (let i = 0; i < r.length; i++) reach[i] |= r[i];
    };
    for (const e of fp.objects.filter((o) => o.visible !== false && (o.kind === 'entrance' || o.kind === 'exit'))) {
      for (let i = 0; i < g.cols * g.rows; i++) if (!g.blocked[i] && pointInBox(cellPt(i), e, 0)) fill({ c: i % g.cols, r: Math.floor(i / g.cols) });
      const near = nearestWalkable(g, e);
      if (near) fill(near);
    }
    const merch = fp.objects.filter((o) => o.visible !== false && ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(o.kind));
    const reachable = (z: (typeof fp.zones)[number]) => {
      const inZone = merch.filter((o) => fixtureZone(o, fp.zones)?.id === z.id);
      for (let i = 0; i < g.cols * g.rows; i++) {
        if (!reach[i]) continue;
        const pt = cellPt(i);
        if (pointInZone(pt, z) || inZone.some((o) => pointInBox(pt, o, 0.6))) return true;
      }
      return false;
    };
    const unreachable = fp.zones.filter((z) => z.categoryId && !reachable(z));
    out.push({
      id: 'reach',
      label: 'Zones reachable from entrance',
      // A warning, not a blocker: the simulation never sends shoppers to fixtures they cannot reach.
      status: unreachable.length ? 'warn' : fp.zones.length ? 'pass' : 'warn',
      detail: unreachable.length
        ? `Shoppers cannot walk into: ${unreachable.map((z) => z.name).join(', ')}. Check for a wall, a Blocked walkpath or fixtures closing it off; until then its category is never chosen.`
        : fp.zones.length ? 'All zones connected by walkable space' : 'No zones to test',
    });
  }
  return out;
}

export function contextChecks(p: Project): Check[] {
  const total = weightsTotal(p.context.categories);
  const byArea = weightBasisOf(p.context) === 'area';
  const zonedArea = categoryAreas(p.context.categories, p.floorPlan.zones).reduce((s, v) => s + v, 0);
  return [
    { id: 'mrt', label: 'MRT area selected', status: p.context.mrtStation ? 'pass' : 'warn', detail: p.context.mrtStation ?? 'Optional, but needed for location-specific assumptions.' },
    { id: 'cats', label: 'Categories defined', status: p.context.categories.length ? 'pass' : 'fail', detail: `${p.context.categories.length} categories` },
    byArea
      ? { id: 'weights', label: 'Category pull from zoned area', status: zonedArea > 0 ? 'pass' : 'fail', detail: zonedArea > 0 ? `${zonedArea.toFixed(0)} m² zoned` : 'No zone has a category yet' }
      : { id: 'weights', label: 'Weights total 100%', status: Math.abs(total - 100) < 0.05 ? 'pass' : 'fail', detail: `Total ${total}%` },
  ];
}

export function scenarioChecks(p: Project): Check[] {
  const s = p.scenarios.find((x) => x.id === p.activeScenarioId) ?? p.scenarios[0];
  const t = mixTotal(s.missionMix);
  return [
    { id: 'mix', label: 'Mission mix totals 100%', status: t === 100 ? 'pass' : 'fail', detail: `Total ${t}%` },
    { id: 'stale', label: 'Scenario matches current layout', status: s.layoutVersion === p.floorPlan.layoutVersion ? 'pass' : 'warn', detail: s.layoutVersion === p.floorPlan.layoutVersion ? 'Up to date' : 'Layout was edited after this scenario was configured.' },
  ];
}

const ok = (cs: Check[]) => cs.every((c) => c.status !== 'fail');

/**
 * A tab shows its tick when its stage is done:
 * - Import: a floor plan is in place and has something on it.
 * - Design: the designer pressed Continue to Scenario (only possible with a zone that has a category), and a
 *   categorised zone is still there.
 * - Scenario: Design done, categories with weights totalling 100 %, and a mix totalling 100 %.
 * - Simulation / Results: Scenario done and a result that is up to date with the layout, categories and scenario.
 */
export function stageComplete(p: Project, upToDateResult = false): Record<StageId, boolean> {
  // Design is ticked once the designer pressed Continue to Scenario (which needs a categorised zone), as long as one remains.
  const design = !!p.designDone && hasCategorisedZone(p) && storeTypeAnswered(p.context);
  const scenario = design && ok(contextChecks(p)) && ok(scenarioChecks(p));
  return {
    import: p.floorPlan.source.status === 'confirmed' && p.floorPlan.objects.length > 0,
    editor: design,
    context: ok(contextChecks(p)),
    scenario,
    simulation: scenario && upToDateResult,
    results: scenario && upToDateResult,
  };
}

export { ok as noFailures };

/** The store-type question on Design has an answer. */
export const storeTypeAnswered = (ctx: Pick<Project['context'], 'retailType' | 'retailTypeChosen' | 'categories' | 'customStoreType'>) =>
  (ctx.retailTypeChosen ?? (ctx.retailType !== 'custom' || ctx.categories.length > 0)) && (ctx.retailType !== 'custom' || !!ctx.customStoreType?.trim());

/** At least one zone carries a category of products sold: what Design needs before Continue to Scenario turns on. */
export const hasCategorisedZone = (p: Pick<Project, 'floorPlan' | 'context'>) =>
  p.floorPlan.zones.some((z) => z.categoryId && p.context.categories.some((c) => c.id === z.categoryId));
