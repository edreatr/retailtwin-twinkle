import { buildNavGrid, nearestWalkable, reachableFrom } from './navgrid';
import { mixTotal } from './missions';
import { weightsTotal } from './categories';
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
  // Store Context and Scenario are one tab: location, store type and categories sit above the scenario.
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
    const g = buildNavGrid(fp);
    const start = nearestWalkable(g, entrances[0]);
    if (start) {
      const reach = reachableFrom(g, start);
      const unreachable = fp.zones.filter((z) => {
        const c = nearestWalkable(g, z, 6);
        return !c || !reach[c.r * g.cols + c.c];
      });
      out.push({
        id: 'reach',
        label: 'Zones reachable from entrance',
        status: unreachable.length ? 'fail' : fp.zones.length ? 'pass' : 'warn',
        detail: unreachable.length ? `Unreachable: ${unreachable.map((z) => z.name).join(', ')}` : fp.zones.length ? 'All zones connected by walkable space' : 'No zones to test',
      });
    } else out.push({ id: 'reach', label: 'Zones reachable from entrance', status: 'fail', detail: 'Entrance is not on walkable space.' });
  }
  return out;
}

export function contextChecks(p: Project): Check[] {
  const total = weightsTotal(p.context.categories);
  return [
    { id: 'mrt', label: 'MRT area selected', status: p.context.mrtStation ? 'pass' : 'warn', detail: p.context.mrtStation ?? 'Optional, but needed for location-specific assumptions.' },
    { id: 'cats', label: 'Categories defined', status: p.context.categories.length ? 'pass' : 'fail', detail: `${p.context.categories.length} categories` },
    { id: 'weights', label: 'Weights total 100%', status: Math.abs(total - 100) < 0.05 ? 'pass' : 'fail', detail: `Total ${total}%` },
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
/** Every check passes (the MRT station is optional, so its warning does not hold a stage back). */
const allPass = (cs: Check[]) => cs.every((c) => c.status === 'pass' || c.id === 'mrt');

/**
 * A tab shows its tick only when the stage is really done (not merely started):
 * - Import: a floor plan is in place and has something on it.
 * - Design: every layout check passes: entrance, walls, a zone for every category, zones reachable.
 * - Scenario: categories, weights and mix are valid and the scenario matches the current layout.
 * - Simulation / Results: there is a result, and it is up to date with the layout, categories and scenario.
 */
export function stageComplete(p: Project, upToDateResult = false): Record<StageId, boolean> {
  const layout = p.floorPlan.objects.length > 0 && allPass(layoutChecks(p));
  const scenario = layout && allPass(contextChecks(p)) && allPass(scenarioChecks(p));
  return {
    import: p.floorPlan.source.status === 'confirmed' && p.floorPlan.objects.length > 0,
    editor: layout,
    context: allPass(contextChecks(p)),
    scenario,
    simulation: scenario && upToDateResult,
    results: scenario && upToDateResult,
  };
}

export { ok as noFailures };

/** At least one zone carries a category of products sold: what Design needs before Continue to Scenario turns on. */
export const hasCategorisedZone = (p: Pick<Project, 'floorPlan' | 'context'>) =>
  p.floorPlan.zones.some((z) => z.categoryId && p.context.categories.some((c) => c.id === z.categoryId));
