import { expect, it } from 'vitest';
import { autoCapacity, capacityEdited, effectiveCapacity } from '../domain/capacity';
import { buildSampleProject } from '../domain/sample';

it('works capacity out from the walkable floor unless the designer typed one', () => {
  const p = buildSampleProject();
  const sc = p.scenarios[0];
  const auto = autoCapacity(p.floorPlan);
  expect(auto % 5).toBe(0);
  expect(auto).toBeGreaterThanOrEqual(10);
  expect(effectiveCapacity({ maxConcurrent: 60 }, p.floorPlan)).toBe(auto); // old default, never edited
  expect(effectiveCapacity({ ...sc, maxConcurrent: 140, capacityEdited: true }, p.floorPlan)).toBe(140);
  expect(capacityEdited({ maxConcurrent: 75 })).toBe(true); // older save with a typed value
});
