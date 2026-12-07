/**
 * Newer LTA station data from the backend (backend/app/api/v1/lta.py), which checks LTA every 12 hours. Asked once when
 * the app starts, before it renders. If the backend is not running, has no key, or has nothing newer, the bundled
 * snapshot stays in use; this never blocks the app for more than the timeout.
 */
import { applyStationVolume } from '../domain/ltaAreaDemand';
import type { StationVolume } from '../domain/ltaDerive';

export async function loadLatestStationVolume(timeoutMs = 2000): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch('/api/v1/lta/station-volume', { signal: ctrl.signal });
    if (!res.ok) return false;
    return applyStationVolume((await res.json()) as StationVolume);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
