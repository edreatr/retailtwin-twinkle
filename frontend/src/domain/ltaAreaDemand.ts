/**
 * The area volumes and hourly patterns in use, from LTA station data (see ltaDerive.ts).
 *
 * At first they come from the snapshot bundled with the app (ltaStationVolume.json, written by
 * `python -m app.lta.station_volume --snapshot ../frontend/src/domain/ltaStationVolume.json`). When the backend has
 * newer months (it checks LTA every 12 hours), applyStationVolume swaps them in before the app renders
 * (api/ltaApi.ts). The objects below are updated in place, so AREA_PROFILES, which holds references to them, follows.
 */
import { deriveAreaDemand, type AreaDemandData, type StationDemand, type StationVolume } from './ltaDerive';
import snapshot from './ltaStationVolume.json';
import type { AreaType } from './types';

const monthLabel = (months: string[]) => (months.length ? `${months[0]} to ${months[months.length - 1]}` : 'no months');

const initial = deriveAreaDemand(snapshot as StationVolume);
export const LTA_AREA = initial.areas;
/** Each MRT station's own arrivals (by station name), used when a station is picked. */
export const LTA_STATION: Record<string, StationDemand> = initial.byStation;
/** The months the numbers come from, e.g. ["2026-08", "2026-09", "2026-10"]. Part of a run's demand signature. */
export const LTA_MONTHS: string[] = [...snapshot.months];
export const LTA_SOURCE = { label: `LTA DataMall: Passenger Volume by Train Stations (${monthLabel(snapshot.months)})`, url: snapshot.url };

/** Use newer station data (from the backend). Returns false, changing nothing, if it is not newer than what is in use. */
export function applyStationVolume(data: StationVolume): boolean {
  const latest = (m: string[]) => m[m.length - 1] ?? '';
  if (!data.months?.length || latest(data.months) <= latest(LTA_MONTHS)) return false;
  const fresh = deriveAreaDemand(data);
  if (fresh.stations < 100) return false; // not a full network: keep what we have
  for (const a of Object.keys(LTA_AREA) as AreaType[]) {
    const cur: AreaDemandData = LTA_AREA[a];
    cur.stations = fresh.areas[a].stations;
    Object.assign(cur.volume, fresh.areas[a].volume);
    Object.assign(cur.raw, fresh.areas[a].raw);
    Object.assign(cur.shape, fresh.areas[a].shape);
  }
  for (const k of Object.keys(LTA_STATION)) delete LTA_STATION[k];
  Object.assign(LTA_STATION, fresh.byStation);
  LTA_MONTHS.splice(0, LTA_MONTHS.length, ...data.months);
  LTA_SOURCE.label = `LTA DataMall: Passenger Volume by Train Stations (${monthLabel(data.months)})`;
  return true;
}
