import { storeCapacity } from '../domain/capacity';
import { checkoutShare } from '../domain/checkout';
import { buildDemand, dayKindOf, demandContext, demandMeta } from '../domain/demand';
import { runParties } from '../domain/parties';
import type { Project, Scenario } from '../domain/types';
import type { SimulationInput } from '../sim/engine';
import { weightBasisOf } from '../sim/inputs';

/**
 * Engine input for the active scenario. The reference image is dropped: the engine never reads it, and it can be
 * megabytes to copy into the worker. Location / day / time-of-day demand is passed only when the scenario adjusts
 * for context; otherwise the engine uses its original flat arrivals and the preset mix.
 */
export function buildSimInput(project: Project, scenario: Scenario, seed: number): SimulationInput {
  // Every run uses the base estimates; the low / high switch was removed (too technical for designers).
  // Capacity: the fire-code occupant load of the floor plan unless the designer typed their own.
  scenario = { ...scenario, inputVariant: 'base', maxConcurrent: storeCapacity(scenario, project.floorPlan) };
  const d = buildDemand(scenario, demandContext(project));
  // With location and time off the engine reads the scenario's flat rate: give it the store-size-adjusted one.
  if (!d.adjusted) scenario = { ...scenario, crowd: { ...scenario.crowd, arrivalsPerHour: scenario.crowd.arrivalsPerHour * d.size } };
  // Who comes together: the occasion's built-in groups for this kind of store (more at weekends), or the AI's / edited ones.
  const parties = runParties(scenario, project.context);
  return {
    floorPlan: { ...project.floorPlan, underlay: null },
    categories: project.context.categories,
    scenario,
    seed,
    weightBasis: weightBasisOf(project.context),
    parties,
    dayKind: dayKindOf(scenario),
    // Who walks to a checkout before leaving: the store's built-in share, or the AI's for a custom store type.
    checkoutRate: checkoutShare(project.context).rate,
    ...(d.adjusted && { demand: { hours: d.hours.map((h) => ({ rate: h.rate, mix: h.mix, dayKind: h.dayKind })), meta: demandMeta(d) } }),
  };
}

/** Changes whenever anything the engine reads changes; playback restarts when it does. */
export function simInputKey(project: Project, scenario: Scenario, seed: number): string {
  const fp = project.floorPlan;
  const c = project.context;
  // Zones by what the engine reads (shape and category), not their names or notes, so a rename does not restart playback.
  const zones = fp.zones.map((z) => [z.x, z.y, z.width, z.depth, z.polygon ?? null, z.categoryId]);
  return JSON.stringify([fp.id, fp.layoutVersion, fp.objects.length, zones, fp.walkpaths, c.categories, c.mrtStation, c.areaType ?? null, c.siteType ?? null, c.openingHours ?? null, c.retailType, c.storeKind ?? null, checkoutShare(c).rate, storeCapacity(scenario, fp), fp.widthM, fp.depthM, scenario, seed]);
}

/** A fresh seed for scenarios that are not deterministic (Math.random is fine here, outside the engine). */
export const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

export const resultMeta = (scenario: Scenario, seed: number) => ({
  id: `res-${scenario.id}-${seed}-${Date.now().toString(36)}`,
  createdAt: new Date().toISOString(),
});
