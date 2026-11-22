import { describe, expect, it } from 'vitest';
import { DEFAULT_MISSION_IMPULSE, DEFAULT_MISSION_PARAMS, MISSION_ORDER } from '../domain/missions';
import { isEdited, missionProfile, roughTripMin } from '../domain/missionProfile';
import { expectedTripSec } from '../sim/engine';

const rowOf = (m: (typeof MISSION_ORDER)[number], key: string) => missionProfile(m, DEFAULT_MISSION_PARAMS[m]).flatMap((s) => s.rows).find((r) => r.key === key)!;

describe('mission profile popover', () => {
  it('describes every mission with the same traits, bars within 0–1', () => {
    for (const m of MISSION_ORDER) {
      const rows = missionProfile(m, DEFAULT_MISSION_PARAMS[m]).flatMap((s) => s.rows);
      expect(rows.map((r) => r.key)).toEqual(['walkingSpeed', 'categoriesMean', 'dwellMeanSec', 'distanceTolerance', 'eta', 'queueToleranceSec', 'exploration', 'alpha', 'impulse']);
      for (const r of rows) {
        expect(r.fraction).toBeGreaterThanOrEqual(0);
        expect(r.fraction).toBeLessThanOrEqual(1);
        expect(r.text.length).toBeGreaterThan(0);
      }
    }
  });

  it('only shows parameters the engine uses (goal-directedness is not used, so it is left out)', () => {
    const keys = missionProfile('quick', DEFAULT_MISSION_PARAMS.quick).flatMap((s) => s.rows.map((r) => r.key));
    expect(keys).not.toContain('goalDirectedness');
  });

  it('bars share one scale per trait, so missions compare: Quick Trip walks faster and avoids crowds more than Social Leisure', () => {
    expect(rowOf('quick', 'walkingSpeed').fraction).toBeGreaterThan(rowOf('social', 'walkingSpeed').fraction);
    expect(rowOf('quick', 'eta').fraction).toBeGreaterThan(rowOf('social', 'eta').fraction);
    expect(rowOf('exploratory', 'exploration').fraction).toBeGreaterThan(rowOf('quick', 'exploration').fraction);
    expect(rowOf('exploratory', 'impulse').text).toBe(`up to ${DEFAULT_MISSION_IMPULSE.exploratory.maxStops} per trip`);
  });

  it('formats values with units people read easily', () => {
    expect(rowOf('quick', 'dwellMeanSec').text).toBe('40 s');
    expect(rowOf('social', 'dwellMeanSec').text).toBe('3.3 min');
    expect(rowOf('quick', 'exploration').text).toBe('10%');
    expect(rowOf('considered', 'walkingSpeed').text).toBe('1.25 m/s');
  });

  it('reflects the scenario’s edited values and says so', () => {
    const edited = { ...DEFAULT_MISSION_PARAMS.quick, walkingSpeed: 1.0 };
    expect(isEdited('quick', DEFAULT_MISSION_PARAMS.quick)).toBe(false);
    expect(isEdited('quick', edited)).toBe(true);
    expect(missionProfile('quick', edited)[0].rows[0].text).toBe('1.00 m/s');
  });

  it('the typical trip uses the same estimate as the engine’s time budget', () => {
    for (const m of MISSION_ORDER) expect(roughTripMin(DEFAULT_MISSION_PARAMS[m])).toBeCloseTo(expectedTripSec(DEFAULT_MISSION_PARAMS[m]) / 60, 9);
  });
});
