/**
 * Plan edits and safety checks for the layout search (store/layoutSearch.ts, analysis/moves.ts): swap two fixtures,
 * swap two zones' categories, turn or nudge a fixture; and the check that a change overlaps nothing and leaves every
 * fixture reachable. A fixture's category comes from the zone it stands in, so moving a category means swapping two
 * zones' categories.
 */
import { findInvalidObjectIds } from '../domain/geometry';
import type { Category, FloorPlan, FloorPlanObject, Zone } from '../domain/types';
import { AGENT_RADIUS, NAV_CELL } from '../sim/engine';
import { buildFixtureIndex } from '../sim/fixtures';
import { buildSimGrid } from '../sim/grid';
import { buildTargets } from '../sim/targets';
import { niceName } from './analysis';

const MERCH = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
const isMerch = (o: FloorPlanObject) => o.visible !== false && MERCH.includes(o.kind);

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

/** Fixtures no shopper can reach (same rules as the simulation). */
export function unreachableIds(fp: FloorPlan, cats: readonly Category[]): Set<string> {
  const g = buildSimGrid(fp, NAV_CELL, AGENT_RADIUS);
  const t = buildTargets(fp, g);
  if (!t.entranceCells.length) return new Set(fp.objects.filter(isMerch).map((o) => o.id));
  const fx = buildFixtureIndex(fp, g, cats, t.entranceCells, { fields: false }); // reachability only: no walking maps
  return new Set(fx.fixtures.filter((f) => !f.front.length).map((f) => f.id));
}

/** A move is kept when the objects it touched overlap nothing new and no fixture becomes unreachable. */
export function acceptable(before: FloorPlan, after: FloorPlan, touched: string[], cats: readonly Category[], blockedBefore: Set<string>): boolean {
  const badBefore = findInvalidObjectIds(before.objects, before.widthM, before.depthM);
  const badAfter = findInvalidObjectIds(after.objects, after.widthM, after.depthM);
  if (touched.some((id) => badAfter.has(id) && !badBefore.has(id))) return false;
  const blocked = unreachableIds(after, cats);
  for (const id of blocked) if (!blockedBefore.has(id)) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* Plan edits                                                          */
/* ------------------------------------------------------------------ */

export const patchObj = (fp: FloorPlan, id: string, patch: Partial<FloorPlanObject>): FloorPlan => ({ ...fp, objects: fp.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)) });

export function swapPlaces(fp: FloorPlan, a: FloorPlanObject, b: FloorPlanObject): FloorPlan {
  return { ...fp, objects: fp.objects.map((o) => (o.id === a.id ? { ...o, x: b.x, y: b.y, rotation: b.rotation } : o.id === b.id ? { ...o, x: a.x, y: a.y, rotation: a.rotation } : o)) };
}

export function swapZoneCategories(fp: FloorPlan, a: Zone, b: Zone): FloorPlan {
  // The whole category identity moves (name, colour, description), so the categories themselves stay the same.
  const who = (z: Zone) => ({ categoryId: z.categoryId, name: z.name, color: z.color, description: z.description });
  return { ...fp, zones: fp.zones.map((z) => (z.id === a.id ? { ...z, ...who(b) } : z.id === b.id ? { ...z, ...who(a) } : z)) };
}

/** Footprints close enough to trade places without leaving gaps or overlaps. */
export const similarSize = (a: FloorPlanObject, b: FloorPlanObject) =>
  (Math.abs(a.width - b.width) <= 0.4 && Math.abs(a.depth - b.depth) <= 0.4) || (Math.abs(a.width - b.depth) <= 0.4 && Math.abs(a.depth - b.width) <= 0.4);

export const objName = (o: FloorPlanObject) => niceName(o.name?.trim() || o.kind);
