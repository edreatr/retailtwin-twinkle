import { describe, expect, it } from 'vitest';
import type { ImportResult } from '../api/importApi';
import { planFromImport } from '../domain/importers';
import { makeObject } from '../domain/sample';
import { buildTileMap, canPick, nearestPickable, pathEndsAtDoor, pickPoint, sameTile, tileCentre, tileMapFor, tileOf, tilesInPlan, tileState } from '../domain/tiles';
import A102 from './fixtures/A102.import.json';

// A102 as the app imports it (backend map of fixtures/test_pack/A102_existing_fixtures.dxf).
const a102 = planFromImport(A102 as unknown as ImportResult, { name: 'A102', type: 'dxf', underlay: null })!;

describe('tile coordinates (PLAN-5 §2.1)', () => {
  it('tileOf / tileCentre round-trip', () => {
    for (const t of [{ i: 0, j: 0 }, { i: 7, j: 3 }, { i: 173, j: 135 }]) expect(tileOf(tileCentre(t))).toEqual(t);
    expect(tileCentre({ i: 2, j: 1 })).toEqual({ x: 1.25, y: 0.75 });
    expect(tileOf({ x: 0.49, y: 0.5 })).toEqual({ i: 0, j: 1 });
    expect(sameTile({ x: 1.01, y: 1.4 }, { x: 1.49, y: 1.01 })).toBe(true);
    expect(sameTile({ x: 0.99, y: 1 }, { x: 1.01, y: 1 })).toBe(false);
  });

  it('only tiles wholly inside the plan exist', () => {
    expect(tilesInPlan({ widthM: 20, depthM: 15 })).toEqual({ cols: 40, rows: 30 });
    expect(tilesInPlan({ widthM: 87.05, depthM: 68.09 })).toEqual({ cols: 174, rows: 136 }); // BASE MODEL: 23,664 tiles
    expect(tileState({ i: 40, j: 0 }, a102)).toBeNull();
    expect(tileState({ i: -1, j: 0 }, a102)).toBeNull();
  });
});

describe('tile state on A102 (hand-checked)', () => {
  it('a gondola tile is occupied', () => expect(tileState(tileOf({ x: 10.25, y: 5.25 }), a102)).toBe('occupied')); // Gondola 1: x 9.0-11.1, y 4.7-5.6
  it('a pillar tile is occupied', () => expect(tileState(tileOf({ x: 6.25, y: 4.75 }), a102)).toBe('occupied'));
  it('open floor is free', () => expect(tileState(tileOf({ x: 1.25, y: 12.25 }), a102)).toBe('free'));
  it('a tile on the south wall at the entrance is a door tile', () => expect(tileState(tileOf({ x: 8.25, y: 14.75 }), a102)).toBe('door')); // Entrance 1: x 6.5-9.5 on Wall 4
  it('a tile on the east wall at the exit is a door tile', () => expect(tileState(tileOf({ x: 19.75, y: 5.25 }), a102)).toBe('door'));
  it('a tile beside the entrance on the same wall is not a door tile', () => expect(tileState(tileOf({ x: 10.25, y: 14.75 }), a102)).toBe('free'));

  it('an entrance wins over occupied; a staff door stays shut; windows and hidden objects do not block', () => {
    const wall = makeObject('wall', 5, 2.25, { width: 10, depth: 0.5, rotation: 0 }); // covers row 4 (y 2-2.5)
    const door = makeObject('entrance', 5.1, 2.25, { width: 1, depth: 0.5 });
    const staff = makeObject('door', 8.1, 2.25, { width: 1, depth: 0.5 });
    const win = makeObject('window', 2.25, 4.25, { width: 2, depth: 0.5 });
    const hidden = { ...makeObject('gondola', 7.25, 6.25, {}), visible: false };
    const fp = { widthM: 10, depthM: 10, objects: [wall, door, staff, win, hidden] };
    expect(tileState({ i: 2, j: 4 }, fp)).toBe('occupied');
    expect(tileState({ i: 10, j: 4 }, fp)).toBe('door');
    expect(tileState({ i: 16, j: 4 }, fp)).toBe('occupied'); // staff only: shoppers' paths cannot cross it
    expect(tileState({ i: 4, j: 8 }, fp)).toBe('free');
    expect(tileState({ i: 14, j: 12 }, fp)).toBe('free');
  });

  it('memoised on the objects array: same map until objects change', () => {
    const m = tileMapFor(a102);
    expect(tileMapFor({ ...a102 })).toBe(m);
    expect(tileMapFor({ ...a102, objects: [...a102.objects] })).not.toBe(m);
  });

  it('builds a BASE MODEL-sized plan (87 x 68 m, 400 walls, 300 fixtures) in <= 50 ms', () => {
    const objects = [
      ...Array.from({ length: 400 }, (_, k) => makeObject('wall', (k % 20) * 4.3 + 2, Math.floor(k / 20) * 3.4 + 1, { width: 4, depth: 0.2, rotation: (k * 37) % 180 })),
      ...Array.from({ length: 300 }, (_, k) => makeObject('gondola', (k % 30) * 2.8 + 1.5, Math.floor(k / 30) * 6.5 + 2, {})),
      ...Array.from({ length: 31 }, (_, k) => makeObject('door', k * 2.7 + 1, 0.1, {})),
    ];
    const fp = { widthM: 87.05, depthM: 68.09, objects };
    buildTileMap(fp); // warm-up
    const times = Array.from({ length: 5 }, () => {
      const t = performance.now();
      buildTileMap(fp);
      return performance.now() - t;
    }).sort((a, b) => a - b);
    expect(times[2]).toBeLessThanOrEqual(50);
  });
});

describe('picking', () => {
  it('Preferred refuses an occupied tile, Blocked takes it; snap on gives the centre, off the raw point', () => {
    expect(pickPoint({ x: 10.1, y: 5.4 }, a102, 'preferred', true)).toBeNull();
    expect(pickPoint({ x: 10.1, y: 5.4 }, a102, 'blocked', true)).toEqual({ x: 10.25, y: 5.25 });
    expect(pickPoint({ x: 1.1, y: 12.4 }, a102, 'preferred', true)).toEqual({ x: 1.25, y: 12.25 });
    expect(pickPoint({ x: 1.1234, y: 12.4 }, a102, 'preferred', false)).toEqual({ x: 1.123, y: 12.4 });
    expect(pickPoint({ x: 8.1, y: 14.9 }, a102, 'restricted', true)).toEqual({ x: 8.25, y: 14.75 }); // door tile
    expect(pickPoint({ x: 30, y: 1 }, a102, 'blocked', true)).toBeNull(); // outside the plan
    expect(canPick({ i: 20, j: 10 }, a102, 'restricted')).toBe(false);
  });

  it('nearestPickable skips occupied tiles', () => {
    expect(nearestPickable({ x: 10.25, y: 5.25 }, a102, 'blocked')).toEqual({ x: 10.25, y: 5.25 });
    const p = nearestPickable({ x: 10.25, y: 5.25 }, a102, 'preferred')!; // inside Gondola 1 (y 4.7-5.6)
    expect(tileState(tileOf(p), a102)).toBe('free');
    expect(Math.abs(p.y - 5.25)).toBeLessThanOrEqual(0.5);
  });

  it('pathEndsAtDoor: both ends on door tiles', () => {
    expect(pathEndsAtDoor({ nodes: [{ x: 8.25, y: 14.75 }, { x: 12, y: 8 }, { x: 19.75, y: 5.25 }] }, a102)).toBe(true);
    expect(pathEndsAtDoor({ nodes: [{ x: 8.25, y: 14.75 }, { x: 12.25, y: 8.25 }] }, a102)).toBe(false);
  });
});
