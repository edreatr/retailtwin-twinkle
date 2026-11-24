import { describe, expect, it } from 'vitest';
import { layoutChecks } from '../domain/progress';
import { makeObject } from '../domain/sample';
import { createScenario } from '../domain/missions';
import { room, ROOM_CATS, ROOM_D, makeZone } from './simFixtures';
import type { FloorPlan, Project } from '../domain/types';

const project = (fp: FloorPlan): Project => ({ floorPlan: fp, context: { categories: ROOM_CATS }, scenarios: [createScenario('normal', 1)] } as unknown as Project);
const reach = (fp: FloorPlan) => layoutChecks(project(fp)).find((c) => c.id === 'reach')!;

describe('“Zones reachable from entrance” matches the simulation', () => {
  it('a zone whose middle is covered by a big table is still reachable (people walk round it)', () => {
    const fp = room([makeObject('table', 3.4, 2.6, { width: 5.4, depth: 4 })], [makeZone('a', 0.3, 0.3, 6.5, 5)]);
    expect(reach(fp).status).toBe('pass');
  });

  it('every entrance counts, from both sides of its wall', () => {
    // Plan larger than the room, so there is floor outside the south wall next to the entrance.
    const fp = room([], [makeZone('a', 0.3, 0.3, 6.5, 5)]);
    const bigger = { ...fp, depthM: ROOM_D + 4 };
    expect(reach(bigger).status).toBe('pass');
  });

  it('a zone walled in on every side is flagged, as a warning (the run is not blocked)', () => {
    const box = [makeObject('wall', 10, 6.5, { width: 4, depth: 0.2 }), makeObject('wall', 10, 9.5, { width: 4, depth: 0.2 }), makeObject('wall', 8, 8, { width: 3.2, depth: 0.2, rotation: 90 }), makeObject('wall', 12, 8, { width: 3.2, depth: 0.2, rotation: 90 })];
    const fp = room(box, [makeZone('a', 0.3, 0.3, 6.5, 5), makeZone('b', 8.6, 7, 11.4, 9)]);
    const c = reach(fp);
    expect(c.status).toBe('warn');
    expect(c.detail).toContain('b');
  });
});
