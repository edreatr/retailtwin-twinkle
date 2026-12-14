/**
 * Checkout areas and counters recognised by name, so a designer's own plan needs no re-tagging:
 *  - a zone named Cashier, Checkout, Till, Cash wrap, POS, Payment… is a checkout AREA: shoppers pay there, nobody
 *    comes to the store for it, so it has no pull and is left out of zone demand. Its category stays (as a service), so
 *    impulse racks by the queue still count looks and unplanned stops;
 *  - a fixture or counter so named, or a counter / fixture standing in a checkout area, is a checkout COUNTER;
 *  - a checkout area with no counter in it gets one at its centre, along its longer side.
 */
import { makeObject } from './sample';
import { fixtureZone, pointInZone } from './geometry';
import type { Category, FloorPlan, FloorPlanObject, Zone } from './types';

/** Names that mean "where shoppers pay". Whole words only ("POS" but not "poster", "till" but not "tiller"). */
export const CHECKOUT_NAME = /\b(check[\s-]?outs?|cashiers?|cash[\s-]?(desks?|wraps?|counters?|points?|registers?)|cashwraps?|tills?|pos|point[\s-]of[\s-]sale|pay(ment)?[\s-]?(counters?|points?|area)|payments?|kasir)\b/i;

export const isCheckoutName = (name: string | undefined | null) => !!name && CHECKOUT_NAME.test(name);
export const isCheckoutZone = (z: Pick<Zone, 'name'>) => isCheckoutName(z.name);
/** A category the app set as a checkout area, or a service (client form) named as one. */
export const isCheckoutCategory = (c: Pick<Category, 'name' | 'role' | 'checkoutArea'>) => !!c.checkoutArea || (c.role === 'service' && isCheckoutName(c.name));

const PAY_KINDS = new Set(['counter', 'fixture']);
/** Metres of cashier area per till added, and the most tills added to one area. Assumption. */
const TILL_PITCH = 3;
const MAX_TILLS = 6;

/** Which objects become checkout counters, and the counters to add (none when nothing changes). */
/** `onlyZones`: add counters for these checkout areas only (default: every one). */
export function detectCheckouts(fp: Pick<FloorPlan, 'objects' | 'zones'>, onlyZones?: ReadonlySet<string>): { convert: Set<string>; add: FloorPlanObject[] } {
  const convert = new Set<string>();
  const live = fp.objects.filter((o) => o.visible !== false);
  for (const o of live) {
    if (!PAY_KINDS.has(o.kind)) continue;
    if (isCheckoutName(o.name) || isCheckoutZone(fixtureZone(o, fp.zones) ?? { name: '' })) convert.add(o.id);
  }
  const add: FloorPlanObject[] = [];
  for (const z of fp.zones.filter((x) => isCheckoutZone(x) && (!onlyZones || onlyZones.has(x.id)))) {
    const has = live.some((o) => (o.kind === 'checkout' || convert.has(o.id)) && pointInZone(o, z));
    if (has) continue;
    // A row of tills along the zone's longer side (one per TILL_PITCH metres, so a cashier area is not one till with
    // the whole store queueing at it), each facing across the zone so its queue has the zone's depth to form in.
    const along = z.width >= z.depth;
    const long = along ? z.width : z.depth;
    const n = Math.max(1, Math.min(MAX_TILLS, Math.floor(long / TILL_PITCH)));
    const spots = Array.from({ length: n }, (_, i) => {
      const t = (i + 0.5) * (long / n) - long / 2;
      return along ? { x: z.x + t, y: z.y } : { x: z.x, y: z.y + t };
    }).filter((p) => pointInZone(p, z));
    for (const [i, p] of (spots.length ? spots : [{ x: z.x, y: z.y }]).entries())
      add.push(makeObject('checkout', p.x, p.y, { rotation: along ? 0 : 90, name: `Checkout counter ${i + 1} (${z.name})`, provenance: 'inferred' }));
  }
  return { convert, add };
}

/** The plan with its checkout counters recognised and added (the same object back when nothing changes). */
export function withDetectedCheckouts<T extends Pick<FloorPlan, 'objects' | 'zones' | 'layoutVersion'>>(fp: T, onlyZones?: ReadonlySet<string>): T {
  if (!fp?.objects || !fp.zones) return fp;
  const { convert, add } = detectCheckouts(fp, onlyZones);
  if (!convert.size && !add.length) return fp;
  return {
    ...fp,
    objects: [...fp.objects.map((o) => (convert.has(o.id) ? { ...o, kind: 'checkout' as const } : o)), ...add],
    layoutVersion: (fp.layoutVersion ?? 0) + 1,
  };
}

/** Zones that are checkout areas in `next` but were not in `prev` (new, or renamed to Cashier, Checkout…). */
export function newCheckoutZones(prev: readonly Zone[], next: readonly Zone[]): Set<string> {
  const was = new Map(prev.map((z) => [z.id, isCheckoutZone(z)]));
  return new Set(next.filter((z) => isCheckoutZone(z) && !was.get(z.id)).map((z) => z.id));
}
