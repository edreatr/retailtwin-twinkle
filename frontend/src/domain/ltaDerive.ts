/**
 * Area arrival volumes and hourly patterns from LTA station passenger counts.
 *
 * Input: the backend's LTA cache (backend/app/lta/station_volume.py) or the bundled snapshot (ltaStationVolume.json):
 * per station code, the average number of TAP-OUTS per day for each hour 0–23, on weekdays and on weekend days
 * (public holidays count with weekends, as LTA reports them).
 *
 * People leaving the train at a station stand in for people arriving in that area. For each area and each station:
 *   raw    = average tap-outs per station between 10:00 and 22:00 (typical shopping hours), relative to the stations of
 *            the reference malls (Woodlands, Hougang) on a weekday. The starting shoppers an hour come from those malls,
 *            so they already include their stations' traffic: an area as busy as theirs is x1, not counted again;
 *   volume = raw^0.5 (LOCATION_ELASTICITY): station traffic overstates shop traffic (interchange transfers, commuters,
 *            and more shops sharing a busier crowd), so 4x the station traffic gives 2x the shoppers. A judgement;
 *   shape  = tap-outs per hour, scaled so the busiest hour is 1.
 * "General" (no location given) is x1 on weekdays: the reference malls as they are; its weekend follows the network.
 */
import { REFERENCE_STATIONS } from './baseRate';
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
  /** Shoppers multiplier: raw softened by LOCATION_ELASTICITY. */
  volume: Record<Kind, number>;
  /** Station arrivals relative to the reference malls' stations on a weekday (before softening). */
  raw: Record<Kind, number>;
  shape: Record<Kind, number[]>;
}
/** One station's arrivals: the same measures as an area's, for that station alone. */
export interface StationDemand { volume: Record<Kind, number>; raw: Record<Kind, number> }

/** How strongly station traffic carries through to shoppers (0 = not at all, 1 = in proportion). A judgement. */
export const LOCATION_ELASTICITY = 0.5;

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

export function deriveAreaDemand(data: StationVolume): { areas: Record<AreaType, AreaDemandData>; byStation: Record<string, StationDemand>; stations: number; unmatched: string[] } {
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
  // The reference: the reference malls' stations (the average station if they are missing from the data).
  const refs = REFERENCE_STATIONS.filter((n) => byName.has(n));
  const ref = refs.length ? inHours(total(refs, 'weekday')) / refs.length : inHours(total(all, 'weekday')) / all.length;
  const soften = (raw: number) => round2(raw ** LOCATION_ELASTICITY);
  const measure = (names: string[]): StationDemand => {
    const raw = { weekday: round2(inHours(total(names, 'weekday')) / names.length / ref), weekend: round2(inHours(total(names, 'weekend')) / names.length / ref) };
    return { raw, volume: { weekday: soften(raw.weekday), weekend: soften(raw.weekend) } };
  };
  const areas = {} as Record<AreaType, AreaDemandData>;
  for (const a of AREAS) {
    const names = a === 'general' ? all : all.filter((n) => areaForStation(n) === a);
    const wk = total(names, 'weekday');
    const we = total(names, 'weekend');
    // General: no location given, so the reference as it is on weekdays; at weekends the network's own weekend : weekday.
    const net = round2(inHours(we) / inHours(wk));
    const m = a === 'general' ? { raw: { weekday: 1, weekend: net }, volume: { weekday: 1, weekend: soften(net) } } : measure(names);
    areas[a] = { stations: a === 'general' ? [] : names.sort(), ...m, shape: { weekday: peakOne(wk), weekend: peakOne(we) } };
  }
  const byStation: Record<string, StationDemand> = {};
  for (const n of all) byStation[n] = measure([n]);
  return { areas, byStation, stations: all.length, unmatched };
}
