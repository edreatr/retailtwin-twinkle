import { describe, expect, it } from 'vitest';
import { hoverTileColor, PATH_COLOR } from '../editor/highlightStyle';

describe('highlight style module (PLAN-6 T1)', () => {
  it('hovered tile takes the path type colour, and nothing when not pickable', () => {
    expect(hoverTileColor('preferred', true)).toBe('#1f8a5b');
    expect(hoverTileColor('restricted', true)).toBe('#d17a00');
    expect(hoverTileColor('blocked', true)).toBe('#c0392b');
    for (const m of ['preferred', 'restricted', 'blocked'] as const) expect(hoverTileColor(m, false)).toBeNull();
    expect(PATH_COLOR.restricted).toBe('#d17a00');
  });

  it('PATH_COLOR is defined once in the source tree', () => {
    const src = import.meta.glob(['../**/*.{ts,tsx}', '!../test/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const defs = Object.keys(src).filter((f) => /const PATH_COLOR\s*=/.test(src[f]));
    expect(defs).toEqual(['../editor/highlightStyle.ts']);
  });
});
