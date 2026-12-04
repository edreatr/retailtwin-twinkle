/** Round 11, T4 data side: a zoning plan's response applied to the model's plan (withZoning). UI tests live elsewhere. */
import { describe, expect, it } from 'vitest';
import type { ZoningResponse } from '../api/importApi';
import { withZoning } from '../domain/importers';
import { emptyFloorPlan } from '../domain/sample';
import type { FloorPlan, FloorPlanObject } from '../domain/types';

const obj = (id: string, kind: FloorPlanObject['kind'], x: number, y: number, extra: Partial<FloorPlanObject> = {}): FloorPlanObject => ({
  id, kind, name: id, x, y, rotation: 0, width: 1, depth: 0.2, height: 2.4, locked: true, visible: true, permanent: true, provenance: 'imported', ...extra,
});

function model(): FloorPlan {
  return {
    ...emptyFloorPlan('S1_store.obj', 30, 20),
    objects: [
      obj('main', 'entrance', 5.5, 19.9, { width: 3 }),
      obj('boh', 'entrance', 26.5, 0.1),
      obj('esc', 'entrance', 20.06, 9, { name: 'Escalator 1', source: 'escalator' }),
      obj('run', 'wall', 20.06, 9, { source: 'escalator' }), // a run block: never takes a label
    ],
  };
}

const zone = (id: string, name: string, staffOnly?: boolean) => ({
  id, name, categoryId: null, x: 25, y: 2, width: 7.8, depth: 3.3, suggestedCategory: name, ...(staffOnly && { staffOnly }),
  from: { name: { kind: 'zoning-plan' as const, file: 'S1_zoning.pdf', page: 1, label: name } },
});

const res: ZoningResponse = {
  zones: [zone('imp-zone-1', 'BOH', true), zone('imp-zone-2', 'Make Up')],
  entrances: [
    { name: 'Main Entrance', kind: 'entrance', x: 5.5, y: 19.9, width: 3, rotation: 0 },
    { name: 'BOH Door', kind: 'door', x: 26.5, y: 0.1, width: 1, rotation: 0 },
    { name: 'New Opening', kind: 'entrance', x: 0.5, y: 10, width: 1, rotation: 90 },
  ],
  escalatorLabels: [{ name: 'Escalator FROM L2', x: 20.06, y: 9 }],
  transform: { scale: 1, rotation: 0, dx: 0, dy: 0 },
  fitError: 0.1,
  needsPoints: false,
};

describe('withZoning', () => {
  it('puts the plan zones on the model with their source, names as categories to come', () => {
    const fp = withZoning(model(), res, 'S1_zoning.pdf');
    expect(fp.zones.map((z) => [z.name, z.categoryId, z.staffOnly ?? false])).toEqual([['BOH', null, true], ['Make Up', null, false]]);
    expect(fp.zones[1].from?.name).toEqual({ kind: 'zoning-plan', file: 'S1_zoning.pdf', page: 1, label: 'Make Up' });
  });

  it('names and types the matching openings, and adds the ones the model lacks', () => {
    const byId = new Map(withZoning(model(), res, 'S1_zoning.pdf').objects.map((o) => [o.id, o]));
    expect(byId.get('main')).toMatchObject({ name: 'Main Entrance', kind: 'entrance', from: { name: { kind: 'zoning-plan', file: 'S1_zoning.pdf', label: 'Main Entrance' } } });
    expect(byId.get('boh')).toMatchObject({ name: 'BOH Door', kind: 'door', from: { kind: { kind: 'zoning-plan', label: 'BOH Door' } } });
    const added = [...byId.values()].find((o) => o.name === 'New Opening');
    expect(added).toMatchObject({ kind: 'entrance', x: 0.5, y: 10, rotation: 90, permanent: true });
  });

  it('names escalator landings only, never the run blocks', () => {
    const fp = withZoning(model(), res, 'S1_zoning.pdf');
    expect(fp.objects.find((o) => o.id === 'esc')).toMatchObject({ name: 'Escalator FROM L2', source: 'escalator', from: { name: { kind: 'zoning-plan' } } });
    expect(fp.objects.find((o) => o.id === 'run')?.name).toBe('run');
  });

  it('applies nothing while the fit needs two points', () => {
    const m = model();
    expect(withZoning(m, { ...res, needsPoints: true }, 'S1_zoning.pdf')).toBe(m);
  });
});
