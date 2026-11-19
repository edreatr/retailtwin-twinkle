import type { WalkpathMode } from '../domain/types';

/** One source for walkpath colours and hover/selection looks, shared by 2D and 3D (PLAN-6). */
export const PATH_COLOR = { preferred: '#1f8a5b', restricted: '#d17a00', blocked: '#c0392b' } as const;
export const SEL_COLOR = '#547a65';
export const INVALID_COLOR = '#c0392b';

/** Hovered walkpath tile: the path type's colour at 30%, and nothing on a tile that cannot be picked. */
export const HOVER_TILE_OPACITY = 0.3;
export const hoverTileColor = (mode: WalkpathMode, ok: boolean): string | null => (ok ? PATH_COLOR[mode] : null);

/** Hovered and selected objects: outline in screen px; selected objects also get a halo. */
export const OUTLINE_PX = 3;
export const HALO_2D = { blurPx: 8, opacity: 0.6 } as const;
/** 3D halo: a translucent shell `grow` metres larger on every side. */
export const HALO_3D = { grow: 0.04, opacity: 0.25 } as const;

export const PATH_WIDTH_2D = { normal: 2, selected: 4 } as const;
export const PATH_WIDTH_3D = { normal: 3, selected: 5 } as const;
