import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { openingOnWall, rotateGroup } from '../editor/actions';
import { ringFor, turnAngle } from '../editor/Rotate3D';
import { emptyFloorPlan, makeObject } from '../domain/sample';

describe('3D rotation ring', () => {
  it('turn angle is clockwise on the plan (y down), wraps, and snaps to the step', () => {
    expect(turnAngle(0, 0, { x: 1, y: 0 }, { x: 0, y: 1 }, 15)).toBe(90); // east → south = clockwise
    expect(turnAngle(0, 0, { x: 1, y: 0 }, { x: 0, y: -1 }, 15)).toBe(-90);
    expect(turnAngle(0, 0, { x: 1, y: 0 }, { x: Math.cos(0.4), y: Math.sin(0.4) }, 15)).toBe(30); // 22.9° → 30
    expect(turnAngle(0, 0, { x: 1, y: 0 }, { x: Math.cos(0.4), y: Math.sin(0.4) }, 0)).toBe(23);
    expect(turnAngle(0, 0, { x: -1, y: 0.01 }, { x: -1, y: -0.01 }, 0)).toBe(1); // across ±180° without a jump
  });

  it('the ring sits round the unlocked fixtures only, and any angle turns the group about its centre', () => {
    const a = makeObject('gondola', 2, 2, { rotation: 0 });
    const b = makeObject('gondola', 6, 2, { rotation: 0 });
    const wall = makeObject('wall', 4, 0, { width: 8 });
    const ring = ringFor([a, b, wall], [a.id, b.id, wall.id])!;
    expect(ring.cx).toBeCloseTo(4, 6);
    expect(ring.cy).toBeCloseTo(2, 6);
    const [ra, rb] = rotateGroup([a, b], [a.id, b.id], 90);
    expect(ra.rotation).toBe(90);
    expect(ra.x).toBeCloseTo(4, 6);
    expect(ra.y).toBeCloseTo(0, 6);
    expect(rb.y).toBeCloseTo(4, 6);
  });
});

describe('openings snap onto walls when dragged', () => {
  const fp = { ...emptyFloorPlan('t', 12, 10), objects: [makeObject('wall', 6, 0, { width: 12, rotation: 0 }), makeObject('wall', 12, 5, { width: 10, rotation: 90 })] };
  it('a window near a wall moves onto its centre line and turns with it', () => {
    const w = makeObject('window', 3, 3);
    expect(openingOnWall(w, { x: 3.12, y: 0.4 }, fp)).toEqual({ x: 3.1, y: 0, rotation: 0 });
    expect(openingOnWall(w, { x: 11.5, y: 6.02 }, fp)).toEqual({ x: 12, y: 6, rotation: 90 });
  });
  it('far from every wall, or for a fixture, nothing snaps', () => {
    expect(openingOnWall(makeObject('window', 3, 3), { x: 5, y: 5 }, fp)).toBeNull();
    expect(openingOnWall(makeObject('gondola', 3, 3), { x: 3, y: 0.2 }, fp)).toBeNull();
  });
});
