import { pointInZone } from './geometry';
import { zoneBox, type Box } from './snap';
import type { Zone } from './types';

/**
 * Where a zone's name label goes: the zone's top-left corner by default. If anything placed in the plan (a shelf,
 * gondola, table, wall…) covers that spot, the label moves to the first clear grid spot inside the zone (failing that, just
 * below or right of what is in the way), reading left to right, then top to bottom. If no clear spot fits, it stays top-left.
 *
 * Everything is in metres. `w` × `h` is the label's size, `stepM` the visible grid step, `padX`/`padY` the gap kept
 * between the label and the grid line (or zone edge) it sits against. Returns the label's top-left corner.
 */
export function zoneLabelSpot(zone: Box, blockers: Box[], w: number, h: number, stepM: number, padX: number, padY: number): { x: number; y: number } {
  const home = { x: zone.minX + padX, y: zone.minY + padY };
  const near = blockers.filter((b) => b.maxX > zone.minX && b.minX < zone.maxX && b.maxY > zone.minY && b.minY < zone.maxY);
  const clear = (x: number, y: number) => near.every((b) => x + w <= b.minX || x >= b.maxX || y + h <= b.minY || y >= b.maxY);
  if (clear(home.x, home.y) || !(stepM > 0)) return home;

  // Candidate positions: the zone edge, then every grid line inside the zone, each plus the padding.
  const lines = (lo: number, hi: number, pad: number, size: number) => {
    const out = [lo + pad];
    for (let v = Math.ceil(lo / stepM + 1e-9) * stepM; v + pad + size <= hi + 1e-9; v += stepM) if (v > lo + 1e-9) out.push(v + pad);
    return out.filter((v) => v + size <= hi + 1e-9);
  };
  const gx = lines(zone.minX, zone.maxX, padX, w);
  const gy = lines(zone.minY, zone.maxY, padY, h);
  for (const y of gy) for (const x of gx) if (clear(x, y)) return { x, y };
  // No free grid spot (e.g. a zone too short for another row): try just past each item in the way, below or right of it.
  const fit = (v: number, lo: number, hi: number, size: number) => v >= lo && v + size <= hi + 1e-9;
  const uniq = (vs: number[]) => [...new Set(vs.map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
  const xs = uniq([...gx, ...near.map((b) => b.maxX + padX).filter((v) => fit(v, zone.minX, zone.maxX, w))]);
  const ys = uniq([...gy, ...near.map((b) => b.maxY + padY).filter((v) => fit(v, zone.minY, zone.maxY, h))]);
  for (const y of ys) for (const x of xs) if (clear(x, y)) return { x, y };
  // Still nothing (zoomed out, the label is large for the zone): just below or right of an item, overhanging the zone's
  // edge rather than hiding behind the item.
  // The label still starts inside the zone; only its far side may hang over.
  const ox = uniq([zone.minX + padX, ...near.map((b) => b.maxX + padX)]).filter((v) => v < zone.maxX);
  const oy = uniq([zone.minY + padY, ...near.map((b) => b.maxY + padY)]).filter((v) => v < zone.maxY);
  for (const y of oy) for (const x of ox) if (clear(x, y)) return { x, y };
  return home;
}

/** The point of a zone furthest from its edges (on a 24 × 24 sample): a disc there sits well inside even an L-shape. */
export function innerPoint(z: Zone): { x: number; y: number } {
  const b = zoneBox(z);
  const ring = z.polygon && z.polygon.length >= 3 ? z.polygon : [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }];
  const edge = (x: number, y: number) => {
    let d = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], c = ring[i];
      const l2 = (c.x - a.x) ** 2 + (c.y - a.y) ** 2;
      const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * (c.x - a.x) + (y - a.y) * (c.y - a.y)) / l2)) : 0;
      d = Math.min(d, Math.hypot(x - a.x - t * (c.x - a.x), y - a.y - t * (c.y - a.y)));
    }
    return d;
  };
  let best = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }, bestD = -1;
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    const p = { x: b.minX + ((i + 0.5) / 24) * (b.maxX - b.minX), y: b.minY + ((j + 0.5) / 24) * (b.maxY - b.minY) };
    if (!pointInZone(p, z)) continue;
    const d = edge(p.x, p.y);
    if (d > bestD) [best, bestD] = [p, d];
  }
  return best;
}
