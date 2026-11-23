import { describe, expect, it } from 'vitest';
import { snapGridCorner } from '../domain/geometry';
import { snapWallPoint } from '../editor/wallDraw';
import { emptyFloorPlan } from '../domain/sample';

describe('magnetic grid corners', () => {
  it('jumps to the nearest corner only within the radius', () => {
    expect(snapGridCorner({ x: 2.93, y: 4.04 }, 1, 0.2)).toEqual({ x: 3, y: 4 });
    expect(snapGridCorner({ x: 2.6, y: 4.4 }, 1, 0.2)).toBeNull();
    expect(snapGridCorner({ x: 1.27, y: 0.49 }, 0.25, 0.1)).toEqual({ x: 1.25, y: 0.5 });
  });

  it('wall ends lock onto a grid corner when no wall, line or pillar is nearer', () => {
    const fp = emptyFloorPlan('t', 10, 8);
    const s = snapWallPoint({ x: 4.94, y: 2.05 }, fp, { snap: true, radiusM: 0.2, grid: { stepM: 1, radiusM: 0.2 } });
    expect(s).toMatchObject({ kind: 'corner', pt: { x: 5, y: 2 } });
    expect(snapWallPoint({ x: 4.6, y: 2.4 }, fp, { snap: true, radiusM: 0.2, grid: { stepM: 1, radiusM: 0.2 } }).kind).toBe('grid');
    expect(snapWallPoint({ x: 4.94, y: 2.05 }, fp, { snap: false, radiusM: 0.2, grid: { stepM: 1, radiusM: 0.2 } }).kind).toBe('none');
  });
});
