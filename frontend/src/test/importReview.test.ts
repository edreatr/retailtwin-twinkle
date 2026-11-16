import { describe, expect, it } from 'vitest';
import type { ImportResult } from '../api/importApi';
import { importSummary, importUnderlay, planFromImport } from '../domain/importers';
import { buildSampleProject, makeObject } from '../domain/sample';
import type { FloorPlanObject, Zone } from '../domain/types';

const cats = buildSampleProject().context.categories;
const imported = (o: FloorPlanObject, confidence?: number): FloorPlanObject => ({ ...o, provenance: 'imported', confidence });
const zone: Zone = { id: 'imp-zone-1', name: 'Skincare zone', categoryId: null, x: 3.8, y: 4.15, width: 7, depth: 7.7, confidence: 0.9 };

function result(over: Partial<ImportResult['scale']> = {}): ImportResult {
  return {
    scale: { metresPerUnit: 0.001, source: 'file-units', needsConfirmation: false, ...over },
    origin: { x: 0, y: 0 },
    floorPlan: {
      widthM: 24.0000001,
      depthM: 16.04,
      objects: [
        imported(makeObject('wall', 12, 0, { id: 'imp-wall-1', width: 24.2, depth: 0.2 }), 0.9),
        imported(makeObject('pillar', 8, 6.5, { id: 'imp-pillar-1' }), 0.4),
        imported(makeObject('shelf', 0.55, 1.5, { id: 'imp-shelf-1' })),
      ],
      zones: [zone],
    },
    warnings: ['3 primitives ignored'],
  };
}
const opts = { name: 'store_24x16.svg', type: 'svg' as const, categories: cats, underlay: null };

describe('import result → floor plan', () => {
  it('keeps the size exactly (no rounding up to 17 m)', () => {
    const fp = planFromImport(result(), opts)!;
    expect(fp.widthM).toBe(24.0000001);
    expect(fp.depthM).toBe(16.04);
  });

  it('blocks confirm until a scale is set (never assumed)', () => {
    expect(planFromImport(result({ metresPerUnit: null, source: null, needsConfirmation: true }), opts)).toBeNull();
  });

  it('keeps provenance and flags low confidence as "(check)" and unlocked', () => {
    const fp = planFromImport(result(), opts)!;
    expect(fp.objects.every((o) => o.provenance === 'imported')).toBe(true);
    const pillar = fp.objects.find((o) => o.kind === 'pillar')!;
    expect(pillar.name).toMatch(/\(check\)$/);
    expect(pillar.locked).toBe(false);
    const wall = fp.objects.find((o) => o.kind === 'wall')!;
    expect(wall.name).not.toMatch(/check/);
    expect(wall.locked).toBe(true);
    expect(fp.source.notes.join(' ')).toMatch(/1 item/);
  });

  it('tints a zone whose label matches a category', () => {
    expect(planFromImport(result(), opts)!.zones[0].categoryId).toBe('cat-skincare');
  });

  it('records the source and that the scale is confirmed', () => {
    const fp = planFromImport(result({ source: 'dimension-text', metresPerUnit: 0.0353, evidence: '24.0 m' }), opts)!;
    expect(fp.source).toMatchObject({ type: 'svg', status: 'confirmed', scaleConfirmed: true });
    expect(fp.source.notes).toContain('3 primitives ignored');
  });

  it('summarises counts for the review hint', () => {
    expect(importSummary(result())).toBe('1 wall · 1 zone · 1 fixture · 1 to check');
  });

  it('places a raster underlay from the origin and scale', () => {
    const r = { ...result({ metresPerUnit: 0.02, source: 'user' }), origin: { x: 100, y: 150 } };
    const u = importUnderlay(r, { x: 0, y: 0, w: 1400 }, 'data:,', 'store_24x16.png', 1400, 1050)!;
    expect(u.widthM).toBeCloseTo(28);
    expect([u.offsetX, u.offsetY]).toEqual([-2, -3]);
    expect(importUnderlay(result({ metresPerUnit: null }), { x: 0, y: 0, w: 1 }, 'data:,', 'a.png', 1, 1)).toBeNull();
  });
});
