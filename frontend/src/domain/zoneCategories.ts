/**
 * Zones are what the designer names and describes; the simulation's "categories" follow from them. Each zone (or set
 * of zones with the same name) is one category: its name is the zone's name, its colour the zone's colour, and its
 * description the zone's description. The AI reads name and description together ("Discovery zone: new arrivals, new
 * equipment") to estimate how shoppers treat it. Popularity, browse time and stop rate stay on the category, so they
 * survive renames and edits.
 */
import { CATEGORY_COLORS, PULL_DEFAULT } from './categories';
import { isCheckoutZone } from './checkoutArea';
import type { Category, FloorPlan, StoreContext, Zone } from './types';

const key = (name: string) => name.trim().toLowerCase();
const DEFAULT_NAME = /^zone \d+$/i;

/** A zone with only its default name ("Zone 3") and no description tells the AI nothing. */
export const zoneUntold = (c: Pick<Category, 'name' | 'description'>) => DEFAULT_NAME.test(c.name.trim()) && !c.description?.trim();

/** Make the categories match the zones. Returns the inputs themselves when nothing changes. */
export function syncZoneCategories(zones: Zone[], categories: Category[]): { zones: Zone[]; categories: Category[] } {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, Zone[]>();
  for (const z of zones) {
    const k = key(z.name) || `#${z.id}`;
    groups.set(k, [...(groups.get(k) ?? []), z]);
  }
  const claimed = new Set<string>();
  const zoneCat = new Map<string, string>();
  const next: Category[] = [];
  let added = false;
  for (const members of groups.values()) {
    const first = members[0];
    // Keep the category already called this (a zone renamed to join another keeps that one's estimate), else any member's.
    const free = members.map((z) => z.categoryId).filter((id): id is string => !!id && byId.has(id) && !claimed.has(id));
    const reuse = free.find((id) => key(byId.get(id)!.name) === key(first.name)) ?? free[0];
    const id = reuse ?? `cat-${first.id}`;
    claimed.add(id);
    const old = byId.get(id);
    if (!old) added = true;
    const description = [...new Set(members.map((z) => z.description?.trim()).filter((d): d is string => !!d))].join('; ');
    const color = first.color ?? old?.color ?? CATEGORY_COLORS[next.length % CATEGORY_COLORS.length];
    const name = first.name.trim() || 'Unnamed zone';
    let cat: Category = old
      ? old.name === name && old.color === color && (old.description ?? '') === description && !old.builtIn ? old : { ...old, name, color, description: description || undefined, builtIn: false }
      : { id, name, color, weight: PULL_DEFAULT, description: description || undefined };
    // A checkout area (Cashier, Checkout, Till…): shoppers pay there, nobody comes for it, so a service with no pull,
    // left out of zone demand. Renamed to something else, it becomes an ordinary zone again.
    if (isCheckoutZone(first)) {
      if (!(cat.checkoutArea && cat.role === 'service' && cat.weight === 0)) cat = { ...cat, checkoutArea: true, role: 'service', weight: 0 };
    } else if (cat.checkoutArea) {
      const { checkoutArea: _was, ...rest } = cat;
      cat = { ...rest, role: undefined, weight: PULL_DEFAULT };
    }
    next.push(cat);
    for (const z of members) zoneCat.set(z.id, id);
  }
  // Keep the categories in their existing order (new ones last), so moving zones around does not reorder them.
  const at = new Map(categories.map((c, i) => [c.id, i]));
  next.sort((x, y) => (at.get(x.id) ?? 1e9) - (at.get(y.id) ?? 1e9));
  const sameCats = next.length === categories.length && next.every((c, i) => c === categories[i]);
  const sameZones = zones.every((z) => z.categoryId === zoneCat.get(z.id));
  if (sameCats && sameZones) return { zones, categories };
  // A new zone starts at a typical pull until the AI estimates it; the others keep theirs.
  const cats = added ? next.map((c) => (byId.has(c.id) || c.checkoutArea ? c : { ...c, weight: PULL_DEFAULT })) : next;
  return { zones: sameZones ? zones : zones.map((z) => (z.categoryId === zoneCat.get(z.id) ? z : { ...z, categoryId: zoneCat.get(z.id)! })), categories: cats };
}

/** Apply the sync to a floor plan and store context (same objects back when nothing changes). */
export function withZoneCategories<F extends Pick<FloorPlan, 'zones'>, C extends Pick<StoreContext, 'categories'>>(fp: F, ctx: C): { fp: F; ctx: C } {
  const r = syncZoneCategories(fp.zones, ctx.categories);
  return { fp: r.zones === fp.zones ? fp : { ...fp, zones: r.zones }, ctx: r.categories === ctx.categories ? ctx : { ...ctx, categories: r.categories } };
}
