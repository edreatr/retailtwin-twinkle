import { describe, expect, it } from 'vitest';
import { applyStationVolume, LTA_AREA, LTA_MONTHS } from '../domain/ltaAreaDemand';
import { deriveAreaDemand, stationName, type StationVolume } from '../domain/ltaDerive';
import { STATION_CODES } from '../domain/mrt';
import snapshot from '../domain/ltaStationVolume.json';

describe('LTA station data', () => {
  it('reads LTA station codes, including interchanges and the airport branch', () => {
    expect(stationName('TE14/NS22')).toBe('Orchard');
    expect(stationName('NS24/NE6/CC1')).toBe('Dhoby Ghaut');
    expect(stationName('CG2')).toBe('Changi Airport');
    expect(stationName('NS7')).toBe('Kranji'); // no NS6
    expect(stationName('TE22')).toBe('Gardens by the Bay'); // no TE21
    expect(stationName('BP6/DT1')).toBe('Bukit Panjang');
    expect(stationName('PE5')).toBeNull(); // LRT only
    expect(STATION_CODES.CC34).toBe('Bayfront');
  });

  it('every MRT station in the snapshot is matched to a name', () => {
    const d = deriveAreaDemand(snapshot as StationVolume);
    expect(d.unmatched).toEqual([]);
    expect(d.stations).toBeGreaterThan(140);
  });

  it('area volumes compare shopping hours with the average station on a weekday', () => {
    const { areas } = deriveAreaDemand(snapshot as StationVolume);
    expect(areas.general.volume.weekday).toBe(1);
    expect(areas.shopping.volume.weekend).toBeGreaterThan(areas.shopping.volume.weekday);
    expect(areas.cbd.volume.weekend).toBeLessThan(areas.cbd.volume.weekday);
    for (const a of Object.values(areas)) for (const s of [a.shape.weekday, a.shape.weekend]) {
      expect(s).toHaveLength(24);
      expect(Math.max(...s)).toBe(1);
    }
  });

  it('newer months from the backend replace the numbers in place; older or partial data is ignored', () => {
    const volume = LTA_AREA.shopping.volume; // AREA_PROFILES holds this same object
    const before = { ...volume };
    expect(applyStationVolume({ ...(snapshot as StationVolume), months: ['2020-01'] })).toBe(false);
    expect(applyStationVolume({ ...(snapshot as StationVolume), months: ['2099-01'], stations: { CG2: { weekday: Array(24).fill(1), weekend: Array(24).fill(1) } } })).toBe(false);
    // Same stations, Orchard's weekday arrivals doubled, a later month: the shopping belt rises, in the same object.
    const doubled = JSON.parse(JSON.stringify(snapshot)) as StationVolume;
    doubled.stations['TE14/NS22'].weekday = doubled.stations['TE14/NS22'].weekday.map((v) => v * 2);
    doubled.months = ['2099-01'];
    expect(applyStationVolume(doubled)).toBe(true);
    expect(LTA_AREA.shopping.volume).toBe(volume);
    expect(volume.weekday).toBeGreaterThan(before.weekday);
    expect(LTA_MONTHS).toEqual(['2099-01']);
  });
});
