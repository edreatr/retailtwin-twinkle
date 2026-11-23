/** Category zones from floor areas: when a layout does not say which category sits where, the user gives each
 *  category's floor area (m²) and the zones are laid out as blocks over the plan (a squarified treemap, Bruls et al.
 *  2000), largest first. Floor left over (aisles, checkout, back of house) gets no zone. The blocks are a starting
 *  point: they are ordinary zones, moved and resized in Design. */
import { uid } from './categories';
import type { Category, Zone } from './types';

export interface Rect { x: number; y: number; w: number; h: number }
interface Item { id: string; area: number }

const FREE = '__unallocated';

/** Worst aspect ratio of a row of areas laid along a side of length `side`. */
const worst = (row: number[], side: number) => {
  const s = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row), min = Math.min(...row);
  return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
};

/** Squarified treemap: `items` (any order, positive areas) tiled over `rect`; areas are scaled to fill it. */
export function squarify(items: Item[], rect: Rect): (Item & Rect)[] {
  const total = items.reduce((a, b) => a + b.area, 0);
  if (!total || rect.w <= 0 || rect.h <= 0) return [];
  const k = (rect.w * rect.h) / total;
  const queue = [...items].filter((i) => i.area > 0).sort((a, b) => b.area - a.area).map((i) => ({ ...i, scaled: i.area * k }));
  const out: (Item & Rect)[] = [];
  let r = { ...rect };
  while (queue.length) {
    const side = Math.min(r.w, r.h);
    const row = [queue.shift()!];
    while (queue.length && worst([...row, queue[0]].map((i) => i.scaled), side) <= worst(row.map((i) => i.scaled), side)) row.push(queue.shift()!);
    const sum = row.reduce((a, b) => a + b.scaled, 0);
    const thick = sum / side;
    let at = 0;
    for (const i of row) {
      const len = i.scaled / thick;
      out.push(r.w >= r.h
        ? { id: i.id, area: i.area, x: r.x, y: r.y + at, w: thick, h: len } // column on the left
        : { id: i.id, area: i.area, x: r.x + at, y: r.y, w: len, h: thick }); // row along the top
      at += len;
    }
    r = r.w >= r.h ? { x: r.x + thick, y: r.y, w: r.w - thick, h: r.h } : { x: r.x, y: r.y + thick, w: r.w, h: r.h - thick };
  }
  return out;
}

export const allocatedArea = (cats: Category[]) => cats.reduce((t, c) => t + Math.max(0, c.areaM2 ?? 0), 0);

/** Zones for every category with an area. If the areas add up to more than the floor, they are shrunk to fit, in proportion. */
export function zonesFromAreas(cats: Category[], floor: Rect): { zones: Zone[]; scaledDown: boolean } {
  const want = cats.filter((c) => (c.areaM2 ?? 0) > 0);
  const total = allocatedArea(want);
  const floorArea = floor.w * floor.h;
  if (!want.length || floorArea <= 0) return { zones: [], scaledDown: false };
  const free = Math.max(0, floorArea - total);
  const tiles = squarify([...want.map((c) => ({ id: c.id, area: c.areaM2! })), ...(free > 0.01 ? [{ id: FREE, area: free }] : [])], floor);
  const round = (n: number) => Math.round(n * 100) / 100;
  const zones = tiles.filter((t) => t.id !== FREE).map((t) => {
    const c = want.find((x) => x.id === t.id)!;
    return { id: uid('zone'), name: c.name, categoryId: c.id, x: round(t.x + t.w / 2), y: round(t.y + t.h / 2), width: round(t.w), depth: round(t.h), description: `Laid out from a floor area of ${c.areaM2} m²; move or resize it to match the store.` };
  });
  return { zones, scaledDown: total > floorArea };
}
