/**
 * Plain-language profile of a shopper mission, for the "about this mission" popover in the Scenario builder.
 * Built from the scenario's current model (domain/model.ts), so it reflects any edits. Every row is a value the
 * engine uses, derived from the mission's goal orientation g and engagement e plus the global parameters.
 */
import { DEFAULT_DWELL_BASELINE, DEFAULT_GLOBAL, DEFAULT_MISSION_MODEL, deriveMission, type GlobalKey, type MissionKey, type ModelParams } from './model';
import type { MissionType } from './types';

export interface ProfileRow {
  key: string;
  label: string;
  /** Position on a fixed scale for the trait, 0–1, so bars compare across missions. */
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

/** Fixed scales for the bars (the full range a mission can sensibly take). */
const SCALE = { goal: [0, 1], engagement: [0, 1], speed: [0.6, 1.4], targets: [1, 4], dwell: [0.5, 2], decay: [0, 0.3], tolerance: [1, 10], stop: [0, 0.3], legs: [0, 5] } as const;
const frac = (k: keyof typeof SCALE, v: number) => Math.min(1, Math.max(0, (v - SCALE[k][0]) / (SCALE[k][1] - SCALE[k][0])));
const secs = (s: number) => (s >= 90 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);

export function missionProfile(m: MissionType, model: ModelParams, baselineSec = DEFAULT_DWELL_BASELINE.value): ProfileSection[] {
  const mp = model.missions[m];
  const d = deriveMission(model, m);
  const groupSpeed = d.speed * (1 - model.global.groupSlowdown.value);
  return [
    {
      title: 'Who they are',
      explain: 'Goal orientation drives speed, unplanned stops and browsing; engagement drives how long each stop lasts.',
      rows: [
        { key: 'goal', label: 'Goal orientation (g)', fraction: frac('goal', mp.goal.value), text: mp.goal.value.toFixed(2) },
        { key: 'engagement', label: 'Engagement (e)', fraction: frac('engagement', mp.engagement.value), text: mp.engagement.value.toFixed(2) },
      ],
    },
    {
      title: 'Pace and time',
      explain: 'How fast they walk, how many categories they come for, and how long a stop lasts.',
      rows: [
        { key: 'speed', label: 'Walking speed', fraction: frac('speed', d.speed), text: d.groupShare > 0 ? `${d.speed.toFixed(2)} m/s (${groupSpeed.toFixed(2)} in a group)` : `${d.speed.toFixed(2)} m/s` },
        { key: 'targets', label: 'Planned categories', fraction: frac('targets', d.targets), text: `${d.targets} per trip` },
        { key: 'dwell', label: 'Time per stop', fraction: frac('dwell', d.dwellMultiplier), text: `${d.dwellMultiplier.toFixed(2)}× baseline (≈ ${secs(baselineSec * d.dwellMultiplier)})` },
      ],
    },
    {
      title: 'What puts them off',
      explain: 'Distance makes far categories less likely to be drawn; a fixture already holding their tolerance makes them skip the stop.',
      rows: [
        { key: 'decay', label: 'Sticks to nearby categories', fraction: frac('decay', d.decay), text: `λ ${d.decay.toFixed(2)}` },
        { key: 'tolerance', label: 'Crowd tolerance', fraction: frac('tolerance', d.tolerance), text: `${d.tolerance} people at a fixture` },
      ],
    },
    {
      title: 'Curiosity',
      explain: 'How often a pass becomes an unplanned stop, and how many extra walks they take towards fixtures.',
      rows: [
        { key: 'stop', label: 'Stops when passing', fraction: frac('stop', d.stopChance), text: `${(d.stopChance * 100).toFixed(1)}% per pass` },
        { key: 'legs', label: 'Browsing legs', fraction: frac('legs', d.browsingLegs), text: `${d.browsingLegs} per trip` },
      ],
    },
  ];
}

/** Rough trip length in minutes: planned stops plus expected unplanned ones, times dwell, plus about a minute of walking. */
export function roughTripMin(m: MissionType, model: ModelParams, baselineSec = DEFAULT_DWELL_BASELINE.value): number {
  const d = deriveMission(model, m);
  // Expected unplanned stops ≈ stop chance × passes; passes ≈ browsing legs + 4 fixtures walked past (rough).
  return ((d.targets + d.stopChance * (d.browsingLegs + 4)) * baselineSec * d.dwellMultiplier + 60) / 60;
}

/** True when any value this mission uses differs from its default. */
export function isEdited(m: MissionType, model: ModelParams): boolean {
  const mk = Object.keys(DEFAULT_MISSION_MODEL[m]) as MissionKey[];
  const gk = Object.keys(DEFAULT_GLOBAL) as GlobalKey[];
  return mk.some((k) => model.missions[m][k].value !== DEFAULT_MISSION_MODEL[m][k].value) || gk.some((k) => model.global[k].value !== DEFAULT_GLOBAL[k].value);
}
