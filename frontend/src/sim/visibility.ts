import { cellCentre, type SimGrid } from './grid';
import { lineOfSight } from './path';
import type { Targets } from './targets';

/**
 * For every walkable cell, the browse spots a shopper standing there can see: within `viewDistance` and with a
 * clear line of sight (same check as route straightening, so a gondola or wall hides what is behind it).
 * The layout is fixed during a run, so this is computed once at simulation start. Stored as compressed rows:
 * entries for cell i are at indices start[i] .. start[i + 1] − 1.
 */
export interface Visibility {
  start: Int32Array;
  spot: Int32Array;
  cat: Int16Array;
  /** Spot centre, metres. */
  x: Float32Array;
  y: Float32Array;
}

export function buildVisibility(g: SimGrid, targets: Targets, viewDistance: number): Visibility {
  const n = g.cols * g.rows;
  const cells: number[] = [];
  const spots: number[] = [];
  const cats: number[] = [];
  const reach = Math.ceil(viewDistance / g.cell);
  targets.categories.forEach((ct, ci) => {
    for (const s of ct.spots) {
      const p = cellCentre(g, s);
      const sc = s % g.cols;
      const sr = (s - sc) / g.cols;
      for (let r = Math.max(0, sr - reach); r <= Math.min(g.rows - 1, sr + reach); r++) {
        for (let c = Math.max(0, sc - reach); c <= Math.min(g.cols - 1, sc + reach); c++) {
          const i = r * g.cols + c;
          if (g.blocked[i]) continue;
          const q = cellCentre(g, i);
          if (Math.hypot(q.x - p.x, q.y - p.y) > viewDistance) continue;
          if (!lineOfSight(g, q, p)) continue;
          cells.push(i);
          spots.push(s);
          cats.push(ci);
        }
      }
    }
  });
  // Counting sort by cell into compressed rows (stable, so entries keep category-then-spot order).
  const start = new Int32Array(n + 1);
  for (const i of cells) start[i + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n);
  const m = cells.length;
  const spot = new Int32Array(m);
  const cat = new Int16Array(m);
  const x = new Float32Array(m);
  const y = new Float32Array(m);
  for (let k = 0; k < m; k++) {
    const j = fill[cells[k]]++;
    spot[j] = spots[k];
    cat[j] = cats[k];
    const p = cellCentre(g, spots[k]);
    x[j] = p.x;
    y[j] = p.y;
  }
  return { start, spot, cat, x, y };
}
