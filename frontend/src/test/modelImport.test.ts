import { describe, expect, it } from 'vitest';
import type { ImportResult } from '../api/importApi';
import { formatFor, planFromImport } from '../domain/importers';
import { readGlbJson } from '../store/modelAssets';

const result: ImportResult = {
  scale: { metresPerUnit: 1, source: 'file-units', needsConfirmation: false, confidence: 1, evidence: 'SketchUp model units' },
  origin: { x: 0, y: 0 },
  floorPlan: {
    widthM: 12, depthM: 8, zones: [],
    objects: [
      { id: 'w1', kind: 'wall', name: 'Wall 1', x: 6, y: 0.1, rotation: 0, width: 12, depth: 0.2, height: 3, locked: true, visible: true, permanent: true, provenance: 'imported', confidence: 0.65 },
      { id: 'm3d-1', kind: 'gondola', name: 'Gondola_01', x: 4, y: 4, rotation: -30, width: 2.4, depth: 0.9, height: 1.5, locked: false, visible: true, permanent: false, provenance: 'imported', confidence: 0.9, mesh: { node: 'm3d-1', width: 2.4, depth: 0.9, height: 1.5 } },
      { id: 'm3d-2', kind: 'fixture', name: 'Display / counter', x: 2, y: 2, rotation: 0, width: 1.2, depth: 0.8, height: 0.9, locked: false, visible: true, permanent: false, provenance: 'imported', confidence: 0.45, mesh: { node: 'm3d-2', width: 1.2, depth: 0.8, height: 0.9 } },
    ],
  },
  warnings: ['No entrance or exit was found by name. Add one in Design so shoppers can enter.'],
  model: { format: 'skp', triangles: 1234, backdropTriangles: 800, floorLevel: 0, summary: 'From SketchUp: 1 gondola, 1 display / counter.' },
};

describe('3D model import', () => {
  it('lists SketchUp, COLLADA, glTF and OBJ as readable 3D formats', () => {
    for (const f of ['a.skp', 'a.dae', 'a.glb', 'a.gltf', 'a.obj']) {
      expect(formatFor(f)?.support).toBe('model');
      expect(formatFor(f)?.dim).toBe('3D');
    }
  });

  it('keeps each object’s mesh, links the plan to its model and marks guesses to check', () => {
    const fp = planFromImport(result, { name: 'store.skp', type: 'skp', underlay: null, model3d: { asset: 'model-x', fileName: 'store.skp', format: 'skp', triangles: 1234, showShell: true } })!;
    expect(fp.model3d?.asset).toBe('model-x');
    const g = fp.objects.find((o) => o.id === 'm3d-1')!;
    expect(g.mesh).toEqual({ node: 'm3d-1', width: 2.4, depth: 0.9, height: 1.5 });
    expect(g.rotation).toBe(-30);
    expect(fp.objects.find((o) => o.id === 'm3d-2')!.name).toMatch(/\(check\)$/);
    expect(fp.source.notes[0]).toMatch(/From SketchUp/);
    expect(fp.source.notes.join(' ')).toMatch(/No entrance/);
  });

  it('a 2D import has no model', () => {
    const { model: _m, ...flat } = result;
    expect(planFromImport(flat, { name: 'plan.dxf', type: 'dxf', underlay: null })!.model3d).toBeNull();
  });

  it('reads the JSON chunk of a GLB', () => {
    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, scenes: [{ extras: { retailTwin: { ok: 1 } } }] }).padEnd(64, ' '));
    const buf = new ArrayBuffer(20 + json.length);
    const dv = new DataView(buf);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, buf.byteLength, true);
    dv.setUint32(12, json.length, true);
    dv.setUint32(16, 0x4e4f534a, true);
    new Uint8Array(buf, 20).set(json);
    expect((readGlbJson(buf).scenes as { extras: { retailTwin: { ok: number } } }[])[0].extras.retailTwin.ok).toBe(1);
    expect(() => readGlbJson(new ArrayBuffer(24))).toThrow(/Not a GLB/);
  });
});

describe('imported pieces that touch', () => {
  it('a few cm of overlap between imported model pieces is not a collision; the same overlap drawn by hand is', async () => {
    const { findInvalidObjectIds } = await import('../domain/geometry');
    const base = { rotation: 0, depth: 0.4, height: 1.9, locked: false, visible: true, permanent: false };
    const a = { ...base, id: 'a', kind: 'gondola' as const, name: 'a', x: 2, y: 2, width: 1, provenance: 'imported' as const, mesh: { node: 'a', width: 1, depth: 0.4, height: 1.9 } };
    const b = { ...a, id: 'b', name: 'b', x: 2.97, mesh: { node: 'b', width: 1, depth: 0.4, height: 1.9 } }; // 3 cm into a
    expect(findInvalidObjectIds([a, b], 10, 10).size).toBe(0);
    const handA = { ...a, provenance: 'user' as const, mesh: undefined };
    const handB = { ...b, provenance: 'user' as const, mesh: undefined };
    expect(findInvalidObjectIds([handA, handB], 10, 10).size).toBe(2);
    const deep = { ...b, x: 2.8 }; // 20 cm in: still a collision
    expect(findInvalidObjectIds([a, deep], 10, 10).size).toBe(2);
  });
});

describe('crowding on long fixtures', () => {
  it('a fixture up to 2.4 m keeps its crowd tolerance; a longer run holds proportionally more', async () => {
    const { buildSimGrid } = await import('../sim/grid');
    const { buildTargets } = await import('../sim/targets');
    const { buildFixtureIndex, CROWD_REF_M } = await import('../sim/fixtures');
    const { makeObject } = await import('../domain/sample');
    const { room, ROOM_CATS } = await import('./simFixtures');
    const fp = room([makeObject('gondola', 5, 3, { width: 2.4 }), makeObject('gondola', 5, 8, { width: 6.4 })]);
    const g = buildSimGrid(fp, 0.25, 0.25);
    const fx = buildFixtureIndex(fp, g, ROOM_CATS, buildTargets(fp, g).entranceCells);
    const scales = fx.fixtures.map((f) => f.crowdScale).sort((a, b) => a - b);
    expect(scales[0]).toBe(1);
    expect(scales[scales.length - 1]).toBeCloseTo(6.4 / CROWD_REF_M, 6);
  });
});
