import { describe, expect, it } from 'vitest';
import type { ImportResult } from '../api/importApi';
import { planFromImport } from '../domain/importers';

// PLAN-4 §1B / decision 5: the automatic scale is always prefilled and applied; Confirm is enabled; Calibrate is optional.

function result(scale: Partial<ImportResult['scale']>): ImportResult {
  return {
    scale: { metresPerUnit: 0.037031, source: 'dimension-text', needsConfirmation: false, evidence: '"20.00 m" on a 540 pt line', ...scale },
    origin: { x: 0, y: 0 },
    floorPlan: { widthM: 20, depthM: 15, objects: [], zones: [] },
    warnings: [],
  };
}
const opts = { name: 'A101.pdf', type: 'pdf' as const, underlay: null };

describe('planFromImport notes (PLAN-4: no "Scale confirmed" for automatic scales)', () => {
  it.each(['dimension-text', 'scale-bar', 'scale-notation', 'units-text', 'assumed'] as const)('%s: a plan is made, not called "confirmed"', (source) => {
    const fp = planFromImport(result({ source, needsConfirmation: source === 'assumed' || source === 'units-text' }), opts)!;
    expect(fp).not.toBeNull();
    expect(fp.widthM).toBe(20);
    expect(fp.source.notes.join(' ')).not.toMatch(/Scale confirmed/);
  });

  it('file units still say so', () => {
    const fp = planFromImport(result({ source: 'file-units', metresPerUnit: 1 }), opts)!;
    expect(fp.source.notes[0]).toMatch(/file units/i);
  });
});

describe('ImportPage (source checks; there is no React render setup in this repo)', () => {
  const files = import.meta.glob<string>('../pages/ImportPage.tsx', { query: '?raw', import: 'default', eager: true });
  const page = files['../pages/ImportPage.tsx'] ?? '';

  it('never switches to Calibrate by itself', () => {
    expect(page).not.toMatch(/setScaleMode\(\s*['"]calibrate['"]\s*\)/);
  });

  it('prefills the drawing width from the backend scale', () => {
    expect(page).toMatch(/setDrawingWidth\(\s*mpu\s*\?/);
  });

  it('Confirm is gated only on a mapped plan, not on needsConfirmation', () => {
    // Also waits for zones when no zone layout was given (needsZones), but never on needsConfirmation.
    expect(page).toMatch(/disabled=\{!mapped \|\| !draftPlan( \|\| needsZones)?\}/);
    expect(page).not.toMatch(/needsConfirmation/);
  });

  it('the existing hint line shows the scale note', () => {
    expect(page).toMatch(/scale\.note/);
    expect(page).toMatch(/landing-scale-hint/);
  });
});
