/**
 * How many shoppers a store holds at once. By default the fire-code occupant load: Singapore's Fire Code (SCDF, Code of
 * Practice for Fire Precautions in Buildings, Table 1.4B) allows 5 m² of floor area per person for a shop, showroom,
 * department store or supermarket, so occupant load = floor area ÷ 5. The designer can type their own number instead.
 * When the store is full, new arrivals wait at the door (and give up after 5 minutes).
 */
import type { FloorPlan, Scenario } from './types';

export const FIRE_CODE_M2_PER_PERSON = 5;
export const FIRE_CODE_SOURCE = { label: 'SCDF Fire Code 2023, Table 1.4B (shop: 5 m² per person)', url: 'https://www.scdf.gov.sg/docs/default-source/fire-safety-docs/firecode-2023-111220241013.pdf' };
/** The default before capacity followed the fire code: a scenario still at this number was never set by hand. */
const OLD_DEFAULT = 60;

/** The store's floor area: inside the walls drawn (their bounding box), or the whole plan when there are none. */
export function storeFloorArea(fp: Pick<FloorPlan, 'objects' | 'widthM' | 'depthM'>): number {
  const walls = fp.objects.filter((o) => o.kind === 'wall' && o.visible !== false);
  if (walls.length < 3) return fp.widthM * fp.depthM;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of walls) {
    const r = (w.rotation * Math.PI) / 180;
    const hx = (Math.abs(Math.cos(r)) * w.width + Math.abs(Math.sin(r)) * w.depth) / 2;
    const hy = (Math.abs(Math.sin(r)) * w.width + Math.abs(Math.cos(r)) * w.depth) / 2;
    x0 = Math.min(x0, w.x - hx);
    x1 = Math.max(x1, w.x + hx);
    y0 = Math.min(y0, w.y - hy);
    y1 = Math.max(y1, w.y + hy);
  }
  const area = (x1 - x0) * (y1 - y0);
  return area > 1 ? Math.min(area, fp.widthM * fp.depthM) : fp.widthM * fp.depthM;
}

/** The fire-code occupant load of the store (at least 1). */
export const fireCodeCapacity = (fp: Pick<FloorPlan, 'objects' | 'widthM' | 'depthM'>) => Math.max(1, Math.floor(storeFloorArea(fp) / FIRE_CODE_M2_PER_PERSON));

/** Whether the scenario's capacity was typed in by the designer (else the fire-code value is used). */
export const capacityIsOwn = (sc: Pick<Scenario, 'maxConcurrent' | 'capacitySource'>) =>
  sc.capacitySource === 'manual' || (sc.capacitySource === undefined && sc.maxConcurrent !== OLD_DEFAULT);

/** The capacity a run uses: the designer's number if they set one, else the fire-code occupant load. */
export const storeCapacity = (sc: Pick<Scenario, 'maxConcurrent' | 'capacitySource'>, fp: Pick<FloorPlan, 'objects' | 'widthM' | 'depthM'>) =>
  capacityIsOwn(sc) ? sc.maxConcurrent : fireCodeCapacity(fp);
