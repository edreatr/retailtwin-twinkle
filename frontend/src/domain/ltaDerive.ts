/**
 * Area arrival volumes and hourly patterns from LTA station passenger counts.
 *
 * Input: the backend's LTA cache (backend/app/lta/station_volume.py) or the bundled snapshot (ltaStationVolume.json):
 * per station code, the average number of TAP-OUTS per day for each hour 0–23, on weekdays and on weekend days
 * (public holidays count with weekends, as LTA reports them).
 *
 * People leaving the train at a station stand in for people arriving in that area. For each area:
 *   volume = average tap-outs per station between 10:00 and 22:00 (typical shopping hours), relative to the average
 *            station on a weekday;
 *   shape  = tap-outs per hour, scaled so the busiest hour is 1.
 * "General" (no location effect) is the average station on the network.
 */
import { STATION_CODES } from './mrt';
import { areaForStation } from './stationArea';
import type { AreaType } from './types';

export interface StationVolume {
  source: string;
  url: string;
  months: string[];
  fetchedAt?: string;
  stations: Record<string, { weekday: number[]; weekend: number[] }>;
}

type Kind = 'weekday' | 'weekend';
export interface AreaDemandData {
  stations: string[];
  volume: Record<Kind, number>;
  shape: Record<Kind, number[]>;
}

const AREAS: AreaType[] = ['shopping', 'regional', 'cbd', 'tourist', 'heartland', 'general'];
const LRT = /^(BP|SE|SW|PE|PW|STC|PTC)/;
const OPEN_FROM = 10;
const OPEN_TO = 22;

/** Station name for an LTA code such as "NS24/NE6/CC1"; null for LRT-only stations and codes not on the MRT list. */
export function stationName(code: string): string | null {
  const parts = code.split('/');
  if (parts.every((c) => LRT.test(c))) return null;
  for (const c of parts) if (STATION_CODES[c]) return STATION_CODES[c];
  return null;
}

const sum = (a: number[]) => a.reduce((t, v) => t + v, 0);
const inHours = (a: number[]) => sum(a.slice(OPEN_FROM, OPEN_TO));
const round2 = (v: number) => Math.round(v * 100) / 100;
const peakOne = (a: number[]) => {
  const mx = Math.max(...a) || 1;
  return a.map((v) => round2(v / mx));
};

export function deriveAreaDemand(data: StationVolume): { areas: Record<AreaType, AreaDemandData>; stations: number; unmatched: string[] } {
  const byName = new Map<string, Record<Kind, number[]>>();
  const unmatched: string[] = [];
  for (const [code, v] of Object.entries(data.stations)) {
    const name = stationName(code);
    if (name) byName.set(name, v);
    else if (!code.split('/').every((c) => LRT.test(c))) unmatched.push(code);
  }
  const total = (names: string[], kind: Kind) => {
    const out = Array(24).fill(0) as number[];
    for (const n of names) byName.get(n)![kind].forEach((v, h) => (out[h] += v));
    return out;
  };
  const all = [...byName.keys()];
  const ref = inHours(total(all, 'weekday')) / all.length;
  const areas = {} as Record<AreaType, AreaDemandData>;
  for (const a of AREAS) {
    const names = a === 'general' ? all : all.filter((n) => areaForStation(n) === a);
    const wk = total(names, 'weekday');
    const we = total(names, 'weekend');
    areas[a] = {
      stations: a === 'general' ? [] : names.sort(),
      volume: a === 'general'
        ? { weekday: 1, weekend: round2(inHours(we) / names.length / ref) }
        : { weekday: round2(inHours(wk) / names.length / ref), weekend: round2(inHours(we) / names.length / ref) },
      shape: { weekday: peakOne(wk), weekend: peakOne(we) },
    };
  }
  return { areas, stations: all.length, unmatched };
}
