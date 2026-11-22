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
  const exits = fp.objects.filter((o) => o.kind === 'exit');
  out.push({
    id: 'entrance',
    label: 'Entrance defined',
    status: entrances.length ? 'pass' : 'fail',
    detail: entrances.length ? `${entrances.length} entrance(s)` : 'Add at least one entrance — shoppers spawn there.',
  });
  out.push({
    id: 'exit',
    label: 'Exit defined',
    status: exits.length || entrances.length ? (exits.length ? 'pass' : 'warn') : 'fail',
    detail: exits.length ? `${exits.length} exit(s)` : 'No dedicated exit; entrances will be used as exits.',
  });
  const walls = fp.objects.filter((o) => o.kind === 'wall').length;
  out.push({ id: 'walls', label: 'Store boundary', status: walls >= 3 ? 'pass' : 'warn', detail: `${walls} wall segment(s)` });
  const zoned = fp.zones.filter((z) => z.categoryId).length;
  out.push({
    id: 'zones',
    label: 'Category zones',
    status: zoned >= p.context.categories.length && zoned > 0 ? 'pass' : zoned > 0 ? 'warn' : 'fail',
    detail: `${zoned} zone(s) for ${p.context.categories.length} categories`,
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

export function stageComplete(p: Project): Record<StageId, boolean> {
  return {
    import: p.floorPlan.source.status === 'confirmed',
    editor: p.floorPlan.objects.length > 0 && layoutChecks(p).filter((c) => c.id === 'entrance').every((c) => c.status === 'pass'),
    context: ok(contextChecks(p)),
    scenario: ok(contextChecks(p)) && ok(scenarioChecks(p)),
    simulation: p.results.length > 0,
    results: p.results.length > 0,
  };
}
