import type { Box } from './snap';

/**
 * Where a zone's name label goes: the zone's top-left corner by default. If anything placed in the plan (a shelf,
 * gondola, table, wall…) covers that spot, the label moves to the first clear grid position inside the zone, reading
 * left to right, then top to bottom. If no clear spot fits, it stays top-left.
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
  const xs = lines(zone.minX, zone.maxX, padX, w);
  const ys = lines(zone.minY, zone.maxY, padY, h);
  for (const y of ys) for (const x of xs) if (clear(x, y)) return { x, y };
  return home;
}
