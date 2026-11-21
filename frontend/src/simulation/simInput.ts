import type { Project, Scenario } from '../domain/types';
import type { SimulationInput } from '../sim/engine';

/** Engine input for the active scenario. The reference image is dropped: the engine never reads it, and it can be megabytes to copy into the worker. */
export function buildSimInput(project: Project, scenario: Scenario, seed: number): SimulationInput {
  return { floorPlan: { ...project.floorPlan, underlay: null }, categories: project.context.categories, scenario, seed };
}

/** Changes whenever anything the engine reads changes; playback restarts when it does. */
export function simInputKey(project: Project, scenario: Scenario, seed: number): string {
  const fp = project.floorPlan;
  return JSON.stringify([fp.id, fp.layoutVersion, fp.objects.length, fp.zones, fp.walkpaths, project.context.categories, scenario, seed]);
}

/** A fresh seed for scenarios that are not deterministic (Math.random is fine here, outside the engine). */
export const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

export const resultMeta = (scenario: Scenario, seed: number) => ({
  id: `res-${scenario.id}-${seed}-${Date.now().toString(36)}`,
  createdAt: new Date().toISOString(),
});
