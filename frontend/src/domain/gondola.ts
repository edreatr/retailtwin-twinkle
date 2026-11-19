import type { FloorPlanObject } from './types';

/** One source for gondola sizes and finishes (PLAN-7 A2). 2D, 3D, the preview and both panels import it. */
export type GondolaSize = 'S' | 'M' | 'L';
export type GondolaFinish = 'light' | 'mid' | 'graphite';

export const GONDOLA_SIZES: Record<GondolaSize, { width: number; depth: number; height: number }> = {
  S: { width: 1.2, depth: 0.6, height: 1.2 },
  M: { width: 1.8, depth: 0.8, height: 1.4 },
  L: { width: 2.4, depth: 0.9, height: 1.5 },
};

/** Body colour and the shelf tone one shade lighter (grilling G1). */
export const GONDOLA_FINISH: Record<GondolaFinish, { label: string; body: string; shelf: string }> = {
  light: { label: 'Light grey', body: '#d9dbde', shelf: '#e8e9eb' },
  mid: { label: 'Mid grey', body: '#9aa0a8', shelf: '#b4b9bf' },
  graphite: { label: 'Graphite', body: '#4a4f57', shelf: '#646a73' },
};
export const GONDOLA_RAIL = '#c7cbd1';

/** Size is derived from W/D/H (within 1 cm), so typed dimensions read as 'custom' and old data needs no migration; finish defaults to light. */
export function gondolaVariant(o: Pick<FloorPlanObject, 'width' | 'depth' | 'height' | 'finish'>): { size: GondolaSize | 'custom'; finish: GondolaFinish } {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const size = (Object.keys(GONDOLA_SIZES) as GondolaSize[]).find((k) => {
    const s = GONDOLA_SIZES[k];
    return near(o.width, s.width) && near(o.depth, s.depth) && near(o.height, s.height);
  });
  return { size: size ?? 'custom', finish: o.finish ?? 'light' };
}
