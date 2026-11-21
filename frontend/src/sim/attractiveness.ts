import { fixtureZone } from '../domain/geometry';
import type { Category, FloorPlan, FloorPlanObject, ID, Zone } from '../domain/types';

/**
 * Attractiveness = how strongly the store LAYOUT pulls shoppers towards a category (see docs/MODEL.md).
 * It is deliberately separate from Preference (what shoppers want, from the Store Context weights), so that
 * layout edits in the editor change the simulation outcome. Keep the formula in this file so it is easy to change.
 *
 *   raw(c)   = frontageShare(c) + VISIBILITY_BONUS × visible(c)
 *   score(c) = raw(c) / max raw            (0–1; the best-presented category scores 1)
 *
 * frontageShare(c) = shoppable fixture frontage in c's zones / total shoppable frontage in all zones.
 * visible(c)       = one of c's zones lies within VISIBILITY_DISTANCE of an entrance or of a preferred walkpath.
 * If no zone contains any fixture frontage, every score is 1 (uniform, i.e. no layout effect): without fixtures
 * there is no layout to judge, and visibility alone should not decide.
 */
export const VISIBILITY_BONUS = 0.25;
export const VISIBILITY_DISTANCE = 3;

/** Metres of shoppable frontage per fixture: the faces a shopper can browse. */
export function frontage(o: Pick<FloorPlanObject, 'kind' | 'width' | 'depth'>): number {
  switch (o.kind) {
    case 'shelf':
    case 'counter':
      return o.width; // one face
    case 'gondola':
      return 2 * o.width; // double-sided
    case 'fixture':
    case 'table':
      return o.width + o.depth; // half the perimeter: browsed from around, but less densely stocked
    default:
      return 0;
  }
}

export interface AttractivenessEntry {
  id: ID;
  frontageM: number;
  visible: boolean;
  score: number;
}

export function attractiveness(fp: Pick<FloorPlan, 'objects' | 'zones' | 'walkpaths'>, categories: readonly Category[]): AttractivenessEntry[] {
  const front = new Map<ID, number>(categories.map((c) => [c.id, 0]));
  for (const o of fp.objects) {
    if (!o.visible) continue;
    const z = fixtureZone(o, fp.zones);
    if (z?.categoryId && front.has(z.categoryId)) front.set(z.categoryId, front.get(z.categoryId)! + frontage(o));
  }
  const totalFront = [...front.values()].reduce((s, v) => s + v, 0);

  const anchors: { x: number; y: number; reach: number }[] = [];
  for (const o of fp.objects) if (o.visible && o.kind === 'entrance') anchors.push({ x: o.x, y: o.y, reach: VISIBILITY_DISTANCE });
  for (const w of fp.walkpaths) {
    if (w.mode !== 'preferred') continue;
    for (let i = 1; i < w.nodes.length; i++) {
      const a = w.nodes[i - 1];
      const b = w.nodes[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.25));
      for (let s = 0; s <= steps; s++)
        anchors.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps, reach: Math.min(VISIBILITY_DISTANCE, w.width / 2) });
    }
  }
  const visible = (catId: ID) =>
    fp.zones.some((z) => z.categoryId === catId && anchors.some((p) => boxDistance(p, z) <= p.reach));

  const raw = categories.map((c) => {
    const f = front.get(c.id)!;
    const v = visible(c.id);
    return { id: c.id, frontageM: f, visible: v, raw: (totalFront > 0 ? f / totalFront : 0) + (v ? VISIBILITY_BONUS : 0) };
  });
  const max = Math.max(0, ...raw.map((r) => r.raw));
  return raw.map(({ raw: r, ...rest }) => ({ ...rest, score: totalFront > 0 && max > 0 ? r / max : 1 }));
}

/** Distance from p to a zone's bounding box (0 inside). Polygon zones use their bounding box. */
function boxDistance(p: { x: number; y: number }, z: Zone): number {
  const dx = Math.max(0, Math.abs(p.x - z.x) - z.width / 2);
  const dy = Math.max(0, Math.abs(p.y - z.y) - z.depth / 2);
  return Math.hypot(dx, dy);
}
