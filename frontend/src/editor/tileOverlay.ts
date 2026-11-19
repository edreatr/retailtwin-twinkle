import { TILE, type TileMap } from '../domain/tiles';
import { PPM } from './viewTransform';

/** RGBA, one pixel per tile: occupied tiles translucent red, the rest clear. */
export function tintPixels(m: TileMap): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(m.cols * m.rows * 4);
  for (let k = 0; k < m.state.length; k++) if (m.state[k] === 1) px.set([192, 57, 43, Math.round(0.28 * 255)], k * 4);
  return px;
}

/** Tile lines are skipped when a tile would be under 4 screen px. */
export const tilesVisible = (scale: number) => TILE * PPM * scale >= 4;

/** Inclusive tile-line index ranges (column lines i0..i1, row lines j0..j1) inside the viewport and the plan. */
export function tileLineRange(view: { x: number; y: number; scale: number }, size: { w: number; h: number }, cols: number, rows: number) {
  const k = view.scale * PPM * TILE;
  return {
    i0: Math.max(0, Math.floor(-view.x / k)),
    i1: Math.min(cols, Math.ceil((size.w - view.x) / k)),
    j0: Math.max(0, Math.floor(-view.y / k)),
    j1: Math.min(rows, Math.ceil((size.h - view.y) / k)),
  };
}
