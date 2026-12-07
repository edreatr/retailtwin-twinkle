/** Store capacity: the fire-code occupant load (floor area ÷ 5 m² per person) unless the designer sets their own. */
import { describe, expect, it } from 'vitest';
import { capacityIsOwn, fireCodeCapacity, storeCapacity, storeFloorArea } from '../domain/capacity';
import { buildSampleProject } from '../domain/sample';
import { buildSimInput } from '../simulation/simInput';
import { room, roomGondolas, ROOM_D, ROOM_W } from './simFixtures';

describe('store capacity', () => {
  it('is the floor inside the walls ÷ 5 m² per person (SCDF Fire Code, shops)', () => {
    const fp = room(roomGondolas());
    expect(storeFloorArea(fp)).toBeCloseTo(ROOM_W * ROOM_D, 1); // walls overhanging the plan edge are not counted
    expect(fireCodeCapacity(fp)).toBe(Math.floor((ROOM_W * ROOM_D) / 5));
    const inner = { ...fp, widthM: 40, depthM: 30 }; // a plan bigger than the store: only the walled area counts
    expect(storeFloorArea(inner)).toBeCloseTo((ROOM_W + 0.2) * (ROOM_D + 0.2), 1);
    expect(fireCodeCapacity({ ...fp, objects: [] })).toBe((ROOM_W * ROOM_D) / 5); // no walls: the whole plan
  });

  it('a number typed in wins; older scenarios left at the old default of 60 follow the fire code', () => {
    const fp = room(roomGondolas());
    expect(storeCapacity({ maxConcurrent: 60 }, fp)).toBe(fireCodeCapacity(fp));
    expect(capacityIsOwn({ maxConcurrent: 120 })).toBe(true);
    expect(storeCapacity({ maxConcurrent: 120 }, fp)).toBe(120);
    expect(storeCapacity({ maxConcurrent: 120, capacitySource: 'fire-code' }, fp)).toBe(fireCodeCapacity(fp));
    expect(storeCapacity({ maxConcurrent: 60, capacitySource: 'manual' }, fp)).toBe(60);
  });

  it('the run uses it', () => {
    const p = buildSampleProject();
    const sc = { ...p.scenarios[0], maxConcurrent: 60, capacitySource: undefined };
    expect(buildSimInput(p, sc, 1).scenario.maxConcurrent).toBe(fireCodeCapacity(p.floorPlan));
    expect(fireCodeCapacity(p.floorPlan)).toBeGreaterThan(60); // the 24 × 16 m sample store holds about 77
  });
});
