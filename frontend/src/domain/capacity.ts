/**
 * Store capacity (most shoppers inside at once). Unless the designer typed a number, it is worked out from the floor
 * space shoppers can actually walk on: one shopper per WALKABLE_M2_PER_SHOPPER of free floor. That is about one per
 * 5 m² of the whole store once shelves and walls take their half, in line with common retail occupancy guides.
 * An assumption: a store's real permitted occupancy, if known, should be typed in instead.
 */
import { buildNavGrid, walkableShare } from './navgrid';
import type { FloorPlan, Scenario } from './types';

export const WALKABLE_M2_PER_SHOPPER = 2.5;
/** The old fixed default: a scenario still on it, never edited, counts as automatic. */
export const LEGACY_DEFAULT_CAPACITY = 60;
const MIN_CAPACITY = 10;

const cache = new Map<string, number>();

/** Capacity worked out from the walkable floor area, rounded to 5. */
export function autoCapacity(fp: FloorPlan): number {
  const key = `${fp.id}|${fp.layoutVersion}|${fp.widthM}x${fp.depthM}|${fp.objects.length}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const g = buildNavGrid(fp);
  const area = walkableShare(g) * fp.widthM * fp.depthM;
  const cap = Math.max(MIN_CAPACITY, Math.round(area / WALKABLE_M2_PER_SHOPPER / 5) * 5);
  if (cache.size > 50) cache.clear();
  cache.set(key, cap);
  return cap;
}

/** The designer typed a capacity (older saves: any value other than the old fixed default). */
export const capacityEdited = (sc: Pick<Scenario, 'maxConcurrent' | 'capacityEdited'>) => sc.capacityEdited ?? sc.maxConcurrent !== LEGACY_DEFAULT_CAPACITY;

/** The capacity a run uses: the typed one, or the automatic one. */
export const effectiveCapacity = (sc: Pick<Scenario, 'maxConcurrent' | 'capacityEdited'>, fp: FloorPlan) => (capacityEdited(sc) ? sc.maxConcurrent : autoCapacity(fp));
