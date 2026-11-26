import { describe, expect, it } from 'vitest';
import { MISSION_ORDER } from '../domain/missions';
import { defaultModel } from '../domain/model';
import { isEdited, missionProfile, roughTripMin } from '../domain/missionProfile';

const model = defaultModel();
const rowOf = (m: (typeof MISSION_ORDER)[number], key: string, mdl = model) => missionProfile(m, mdl).flatMap((s) => s.rows).find((r) => r.key === key)!;

describe('mission profile popover', () => {
  it('describes every mission with the same traits, bars within 0–1', () => {
    for (const m of MISSION_ORDER) {
      const rows = missionProfile(m, model).flatMap((s) => s.rows);
      expect(rows.map((r) => r.key)).toEqual(['goal', 'engagement', 'speed', 'targets', 'dwell', 'decay', 'tolerance', 'stop', 'legs']);
      for (const r of rows) {
        expect(r.fraction).toBeGreaterThanOrEqual(0);
        expect(r.fraction).toBeLessThanOrEqual(1);
        expect(r.text.length).toBeGreaterThan(0);
      }
    }
  });

  it('bars share one scale per trait, so missions compare', () => {
    expect(rowOf('quick', 'speed').fraction).toBeGreaterThan(rowOf('social', 'speed').fraction);
    expect(rowOf('social', 'tolerance').fraction).toBeGreaterThan(rowOf('quick', 'tolerance').fraction);
    expect(rowOf('exploratory', 'stop').fraction).toBeGreaterThan(rowOf('quick', 'stop').fraction);
    expect(rowOf('exploratory', 'legs').text).toBe('4 per trip');
  });

  it('formats values with units people read easily, from the derived model values', () => {
    expect(rowOf('quick', 'speed').text).toBe('1.12 m/s (0.95 in a group)'); // any mission can come in a group
    expect(rowOf('social', 'speed').text).toBe('0.92 m/s (0.79 in a group)');
    expect(rowOf('quick', 'stop').text).toBe('4.8% per pass');
    expect(rowOf('considered', 'dwell').text).toBe('1.85× baseline (≈ 56 s)');
    expect(rowOf('quick', 'tolerance').text).toBe('3 people at a fixture');
  });

  it('reflects the scenario’s edited values and says so', () => {
    const edited = defaultModel();
    edited.missions.quick.goal.value = 0.5;
    expect(isEdited('quick', model)).toBe(false);
    expect(isEdited('quick', edited)).toBe(true);
    expect(rowOf('quick', 'goal', edited).text).toBe('0.50');
    expect(rowOf('quick', 'stop', edited).text).toBe('16.0% per pass');
  });

  it('gives a rough trip time that grows with engagement', () => {
    for (const m of MISSION_ORDER) expect(roughTripMin(m, model)).toBeGreaterThan(1);
    expect(roughTripMin('considered', model)).toBeGreaterThan(roughTripMin('quick', model));
  });
});
