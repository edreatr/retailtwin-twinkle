/**
 * Plain-language profile of a shopper mission, for the "about this mission" popover in the Scenario builder.
 * Built from the scenario's current parameters, so it reflects any edits. Only parameters the simulation engine
 * actually uses appear here (goalDirectedness is defined but not used by the engine, so it is left out).
 */
import { DEFAULT_MISSION_IMPULSE, DEFAULT_MISSION_PARAMS, PARAM_SPECS } from './missions';
import type { MissionParams, MissionType } from './types';

export interface ProfileRow {
  key: string;
  label: string;
  /** Position on the parameter's full range, 0–1, so bars compare across missions. */
  fraction: number;
  /** The value, formatted with its unit. */
  text: string;
}

export interface ProfileSection {
  title: string;
  /** One sentence on what this group of traits does in the simulation. */
  explain: string;
  rows: ProfileRow[];
}

const range = (key: keyof MissionParams) => PARAM_SPECS.find((s) => s.key === key)!;
const frac = (key: keyof MissionParams, v: number) => {
  const s = range(key);
  return Math.min(1, Math.max(0, (v - s.min) / (s.max - s.min)));
};
const secs = (s: number) => (s >= 90 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);
const row = (key: keyof MissionParams, label: string, v: number, text: string): ProfileRow => ({ key, label, fraction: frac(key, v), text });

export function missionProfile(m: MissionType, p: MissionParams): ProfileSection[] {
  const imp = DEFAULT_MISSION_IMPULSE[m];
  return [
    {
      title: 'Pace and time',
      explain: 'How fast they walk and how long they spend at each category they visit.',
      rows: [
        row('walkingSpeed', 'Walking speed', p.walkingSpeed, `${p.walkingSpeed.toFixed(2)} m/s`),
        row('categoriesMean', 'Categories per trip', p.categoriesMean, `${p.categoriesMean.toFixed(1)} on average`),
        row('dwellMeanSec', 'Time per category', p.dwellMeanSec, secs(p.dwellMeanSec)),
      ],
    },
    {
      title: 'What puts them off',
      explain: 'Distance and crowds make a category less likely to be chosen; a full store makes them wait at the door, then leave.',
      rows: [
        row('distanceTolerance', 'Willing to walk', p.distanceTolerance, `${Math.round(p.distanceTolerance)} m`),
        row('eta', 'Avoids crowds', p.eta, `${p.eta.toFixed(1)} of 3`),
        row('queueToleranceSec', 'Waits at a full entrance', p.queueToleranceSec, secs(p.queueToleranceSec)),
      ],
    },
    {
      title: 'Curiosity',
      explain: 'How much they wander into categories they didn’t come for, and how strongly the store layout pulls them.',
      rows: [
        row('exploration', 'Tries unfamiliar categories', p.exploration, `${Math.round(p.exploration * 100)}%`),
        row('alpha', 'Pulled by layout and displays', p.alpha, `${p.alpha.toFixed(1)} of 3`),
        { key: 'impulse', label: 'Unplanned stops', fraction: imp.maxStops / 3, text: `up to ${imp.maxStops} per trip` },
      ],
    },
  ];
}

/** Rough planned trip length in minutes (browsing plus walking), excluding unplanned stops and crowding. */
export function roughTripMin(p: MissionParams): number {
  return (p.categoriesMean * p.dwellMeanSec + (p.categoriesMean + 1) * (p.distanceTolerance / p.walkingSpeed)) / 60;
}

/** True when any engine-used parameter differs from the mission's default. */
export function isEdited(m: MissionType, p: MissionParams): boolean {
  const d = DEFAULT_MISSION_PARAMS[m];
  return (['walkingSpeed', 'categoriesMean', 'dwellMeanSec', 'distanceTolerance', 'eta', 'queueToleranceSec', 'exploration', 'alpha', 'beta', 'gamma', 'delta'] as const).some((k) => p[k] !== d[k]);
}
