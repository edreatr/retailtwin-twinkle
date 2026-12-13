import { isCheckoutZone } from './checkoutArea';
import { estimateChecked, placeholderStopTimes } from './categoryEstimate';
import { blockOutsideStore, blockStaffZones, buildNavGrid, nearestWalkable, reachableFrom } from './navgrid';
import { fixtureZone, pointInBox, pointInZone } from './geometry';
import { mixTotal } from './missions';
import type { FloorPlan, Project, StageId, Zone } from './types';
import { zoneUntold } from './zoneCategories';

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
  { id: 'scenario', label: 'Persona', short: 'Persona', blurb: 'Store context, shopper missions, time frame and crowd' },
  { id: 'simulation', label: 'Simulation', short: 'Simulation', blurb: 'Run agent-based shopper movement' },
  { id: 'results', label: 'Results & Insights', short: 'Results', blurb: 'Heatmaps, reach and recommendations' },
  { id: 'generate', label: 'New layout', short: 'New layout', blurb: 'A new layout from What to change and your brief, tested and compared' },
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
  // Required: shoppers who buy walk to a checkout counter before leaving, so the route to it shapes what they pass.
  const tills = fp.objects.filter((o) => o.visible !== false && o.kind === 'checkout').length;
  out.push({
    id: 'checkout',
    label: 'Checkout counter',
    status: tills ? 'pass' : 'fail',
    detail: tills ? `${tills} checkout counter${tills === 1 ? '' : 's'}` : 'Add a checkout counter in Design (Fixtures → Checkout counter); shoppers who buy walk there before they leave.',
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
    const unreachable = unreachableZones(fp);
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

/**
 * Categorised zones shoppers cannot walk into from any entrance / exit (none when the plan has no entrance: the
 * entrance check says so). Same rules as the simulation (sim/grid.ts, sim/targets.ts, sim/fixtures.ts): staff-only
 * zones are blocked and never listed; shoppers start on any walkable cell across ANY entrance / exit's width (both
 * sides of the wall); a zone is reachable when shoppers can stand on its floor or in front of (within 0.6 m of) a
 * fixture standing in it.
 */
export function unreachableZones(fp: FloorPlan): Zone[] {
  if (!fp.objects.some((o) => o.kind === 'entrance')) return [];
  const g = blockOutsideStore(blockStaffZones(buildNavGrid(fp), fp.zones), fp);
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
  const reachable = (z: Zone) => {
    const inZone = merch.filter((o) => fixtureZone(o, fp.zones)?.id === z.id);
    for (let i = 0; i < g.cols * g.rows; i++) {
      if (!reach[i]) continue;
      const pt = cellPt(i);
      if (pointInZone(pt, z) || inZone.some((o) => pointInBox(pt, o, 0.6))) return true;
    }
    return false;
  };
  return fp.zones.filter((z) => z.categoryId && !z.staffOnly && !reachable(z));
}

export function contextChecks(p: Project): Check[] {
  // Service (Cashier) and staff-only (BOH) zones are never a shopping goal, so they need no pull (a client form gives them 0).
  const zones = p.floorPlan.zones;
  const shopping = p.context.categories.filter((c) => c.role !== 'service' && c.role !== 'staff' && !(zones.some((z) => z.categoryId === c.id) && zones.filter((z) => z.categoryId === c.id).every((z) => z.staffOnly)));
  const noPull = shopping.filter((c) => !(c.weight > 0));
  return [
    { id: 'mrt', label: 'MRT area selected', status: p.context.mrtStation ? 'pass' : 'warn', detail: p.context.mrtStation ?? 'Optional, but needed for location-specific assumptions.' },
    { id: 'cats', label: 'Categories defined', status: p.context.categories.length ? 'pass' : 'fail', detail: `${p.context.categories.length} categories` },
    { id: 'weights', label: 'Every zone has a pull', status: noPull.length ? 'fail' : 'pass', detail: noPull.length ? `No pull yet for ${noPull.map((c) => c.name).join(', ')}: set a pull 1–10 in Design` : 'Pull 1–10 per zone, set in Design' },
    (() => {
      const left = placeholderStopTimes(p.context.categories);
      return {
        id: 'stoptimes', label: 'Stop time per category', status: left.length ? 'warn' as const : 'pass' as const,
        detail: left.length ? `${left.map((c) => c.name).join(', ')} still use the 30 s placeholder` : 'Estimated for every category',
      };
    })(),
  ];
}

export function scenarioChecks(p: Project): Check[] {
  const s = p.scenarios.find((x) => x.id === p.activeScenarioId) ?? p.scenarios[0];
  const t = mixTotal(s.missionMix);
  return [
    { id: 'mix', label: 'Mission mix totals 100%', status: t === 100 ? 'pass' : 'fail', detail: `Total ${t}%` },
    // No 'scenario matches layout' check: a scenario (who shops, how many, how long) does not depend on the layout.
    // Whether a RESULT is out of date after a layout edit is checked per result (domain/results.ts staleReasons).
  ];
}

const ok = (cs: Check[]) => cs.every((c) => c.status !== 'fail');

/**
 * A tab shows its tick when its stage is done:
 * - Import: a floor plan is in place and has something on it.
 * - Design: the designer pressed Continue to Scenario (only possible with a zone that has a category and the AI's
 *   category estimate checked), and that still holds.
 * - Scenario: Design done, categories with weights totalling 100 %, and a mix totalling 100 %.
 * - Simulation / Results: Scenario done and a result that is up to date with the layout, categories and scenario.
 */
export function stageComplete(p: Project, upToDateResult = false): Record<StageId, boolean> {
  // Design is ticked once the designer pressed Continue to Scenario (which needs a categorised zone), as long as one remains.
  // The store type and zone demand are now the first part of Set Up Simulation, so they count towards Scenario, not Design.
  const design = !!p.designDone && hasCategorisedZone(p) && hasCheckout(p);
  const scenario = design && storeTypeAnswered(p.context) && estimateChecked(p.context) && ok(contextChecks(p)) && ok(scenarioChecks(p));
  return {
    import: p.floorPlan.source.status === 'confirmed' && p.floorPlan.objects.length > 0,
    editor: design,
    context: ok(contextChecks(p)),
    scenario,
    simulation: scenario && upToDateResult,
    results: scenario && upToDateResult,
    generate: false,
  };
}

export { ok as noFailures };

/**
 * Which tabs can be opened: the steps go in order. Import and Design are always open (a blank store is drawn in
 * Design); Scenario needs Design done, Simulation needs Scenario done, and Results needs a run that is still up to date
 * (or any saved run, so earlier results stay readable). Going back is always allowed.
 */
export function stagesOpen(p: Project, upToDateResult = false): Record<StageId, boolean> {
  const done = stageComplete(p, upToDateResult);
  return {
    import: true,
    editor: true,
    context: done.editor,
    scenario: done.editor,
    simulation: done.editor && done.scenario,
    results: done.editor && done.scenario && (done.simulation || p.results.length > 0),
    // New layouts are made from a run of the current layout, so they need an up-to-date result.
    generate: done.editor && done.scenario && done.simulation,
  };
}

/** The step to finish before `s` can be opened (for the locked tab's hint). */
export function blockingStage(p: Project, s: StageId, upToDateResult = false): StageId | null {
  const done = stageComplete(p, upToDateResult);
  const steps: StageId[] = ['editor', 'scenario', 'simulation'];
  const needs: Partial<Record<StageId, StageId[]>> = { context: ['editor'], scenario: ['editor'], simulation: ['editor', 'scenario'], results: steps, generate: steps };
  return (needs[s] ?? []).find((x) => !done[x] && !(x === 'simulation' && p.results.length > 0)) ?? null;
}

/** The store-type question on Design has an answer. */
export const storeTypeAnswered = (ctx: Pick<Project['context'], 'retailType' | 'retailTypeChosen' | 'categories' | 'customStoreType'>) =>
  (ctx.retailTypeChosen ?? (ctx.retailType !== 'custom' || ctx.categories.length > 0)) && (ctx.retailType !== 'custom' || !!ctx.customStoreType?.trim());

/** At least one zone carries a category of products sold: what Design needs before Continue to Scenario turns on. */
export const hasCategorisedZone = (p: Pick<Project, 'floorPlan' | 'context'>) =>
  p.floorPlan.zones.some((z) => z.categoryId && p.context.categories.some((c) => c.id === z.categoryId));

/** At least one checkout counter on the plan: required before Continue to Scenario and before a run. */
export const hasCheckout = (p: Pick<Project, 'floorPlan'>) => p.floorPlan.objects.some((o) => o.visible !== false && o.kind === 'checkout');

/** The things Design asks for, in order, before Continue to Scenario (the floor-plan step only for the checkout counter). */
export type DesignStep = 'storeType' | 'layout' | 'zones' | 'demand';

export interface DesignProgress {
  storeType: boolean;
  /** At least one checkout counter on the plan (required: shoppers who buy walk there before leaving). */
  checkout: boolean;
  /** Zones drawn on the plan. */
  zoneCount: number;
  /** Zones that still carry only a default name ("Zone 3") and no description, so the AI cannot read them. */
  untoldZones: Zone[];
  /** At least one categorised zone, and every zone named or described. */
  zones: boolean;
  /** The AI's demand estimate is up to date and the designer confirmed it. */
  demand: boolean;
  /** Continue to Scenario is allowed (the same rule the Design tab's tick uses, minus the button press). */
  ready: boolean;
  /** The first step still to do, or null when Design is ready. */
  next: DesignStep | null;
}

export function designProgress(p: Pick<Project, 'floorPlan' | 'context'>): DesignProgress {
  const cats = p.context.categories;
  const storeType = storeTypeAnswered(p.context);
  const untoldZones = p.floorPlan.zones.filter((z) => {
    const c = cats.find((q) => q.id === z.categoryId);
    return !isCheckoutZone(z) && (!c || zoneUntold(c));
  });
  const zones = hasCategorisedZone(p) && !cats.some(zoneUntold) && untoldZones.length === 0;
  const demand = estimateChecked(p.context);
  const checkout = hasCheckout(p);
  // Design is the floor plan and its zones; the store type and demand are asked for on Set Up Simulation.
  const ready = checkout && zones;
  const next: DesignStep | null = !checkout ? 'layout' : !zones ? 'zones' : null;
  return { storeType, checkout, zoneCount: p.floorPlan.zones.length, untoldZones, zones, demand, ready, next };
}
