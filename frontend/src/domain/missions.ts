import type { MissionParams, MissionType, Scenario, ScenarioPreset, ShopperMission } from './types';

export const MISSION_ORDER: MissionType[] = ['quick', 'considered', 'exploratory', 'social'];

/** Mission colours are fixed across the whole application (editor, simulation, results). */
export const MISSIONS: Record<MissionType, ShopperMission> = {
  quick: {
    type: 'quick',
    label: 'Quick Trip',
    color: '#2f6fed',
    description: 'Goal-oriented. Knows what they want, prioritises speed, visits few categories, low distance tolerance.',
  },
  considered: {
    type: 'considered',
    label: 'Considered Purchase',
    color: '#7c4dff',
    description: 'Compares products before buying. Visits a few relevant categories with longer decision time.',
  },
  exploratory: {
    type: 'exploratory',
    label: 'Exploratory',
    color: '#f08c1a',
    description: 'Discovery-minded. Willing to wander into unfamiliar categories; wider spatial coverage.',
  },
  social: {
    type: 'social',
    label: 'Social Leisure',
    color: '#2fa36b',
    description: 'Shopping as leisure or a shared activity. Browses without a strong goal; long pauses; drawn to event zones.',
  },
};

/**
 * Initial behavioural model (documented in docs/MODEL.md):
 *   U(i,c) = alpha*Attractiveness(c) + beta*CategoryPreference(i,c) - gamma*TravelCost(i,c)
 *            + delta*DiscoveryFactor(i,c) - eta*CongestionCost(i,c)
 *   P(c) = softmax(U) over accessible categories.
 * ALL values below are illustrative starting hypotheses, not calibrated against observed data.
 */
export const DEFAULT_MISSION_PARAMS: Record<MissionType, MissionParams> = {
  quick: { alpha: 1.0, beta: 1.6, gamma: 1.4, delta: 0.1, eta: 0.8, exploration: 0.1, distanceTolerance: 14, walkingSpeed: 1.45, dwellMeanSec: 40, queueToleranceSec: 60, goalDirectedness: 0.9, categoriesMean: 1.4 },
  considered: { alpha: 1.1, beta: 1.2, gamma: 0.8, delta: 0.3, eta: 0.6, exploration: 0.3, distanceTolerance: 22, walkingSpeed: 1.25, dwellMeanSec: 150, queueToleranceSec: 150, goalDirectedness: 0.65, categoriesMean: 2.4 },
  exploratory: { alpha: 0.8, beta: 0.6, gamma: 0.4, delta: 1.2, eta: 0.4, exploration: 0.8, distanceTolerance: 40, walkingSpeed: 1.1, dwellMeanSec: 110, queueToleranceSec: 120, goalDirectedness: 0.3, categoriesMean: 3.6 },
  social: { alpha: 0.7, beta: 0.4, gamma: 0.3, delta: 1.0, eta: 0.2, exploration: 0.6, distanceTolerance: 40, walkingSpeed: 0.95, dwellMeanSec: 200, queueToleranceSec: 240, goalDirectedness: 0.2, categoriesMean: 3.2 },
};

/**
 * How much each mission wants each category, multiplied into the category weight to form Preference
 * (see docs/MODEL.md). Keyed by category id; a missing entry means 1.0, so until this is tuned
 * Preference equals the Store Context weight for every mission. Illustrative, not calibrated.
 */
export const DEFAULT_MISSION_AFFINITY: Record<MissionType, Record<string, number>> = {
  quick: {},
  considered: {},
  exploratory: {},
  social: {},
};

export const DEFAULT_TEMPERATURE = 1;

/**
 * Unplanned (impulse) stops driven by exposure while walking — see docs/MODEL.md. All values are illustrative
 * starting hypotheses, not calibrated against observed behaviour.
 *
 *   λ(c) = baseRate × exploration(mission) × Attractiveness(c) × proximity(c) × novelty(c)     [stops per second]
 *   P(stop this step) = 1 − exp(−Σ λ · dt)
 */
export interface ImpulseParams {
  /** Base hazard rate, per second, at full exploration, attractiveness, proximity and novelty. 0 turns the feature off. */
  baseRate: number;
  /** A browse spot is seen within this distance (metres) and with a clear line of sight. */
  viewDistance: number;
  /** Only spots within ±coneDeg of the walking direction are seen. */
  coneDeg: number;
  /** Novelty factor for categories already visited (or impulse-stopped at) this trip; unvisited = 1. */
  revisitNovelty: number;
  /** No impulse stop within this many seconds after the end of any stop. */
  cooldownSec: number;
  /** Impulse-stop dwell is uniform in [dwellMin, dwellMax] × the mission's dwellMeanSec. */
  dwellMin: number;
  dwellMax: number;
}

export const DEFAULT_IMPULSE: ImpulseParams = {
  baseRate: 0.5,
  viewDistance: 3,
  coneDeg: 60,
  revisitNovelty: 0.3,
  cooldownSec: 20,
  dwellMin: 0.2,
  dwellMax: 0.3,
};

export interface MissionImpulse {
  /** Most unplanned stops per trip. */
  maxStops: number;
  /** Chance an unplanned stop turns into a full visit, for the category this mission wants most; scaled by Preference / max Preference for others. */
  conversion: number;
}

export const DEFAULT_MISSION_IMPULSE: Record<MissionType, MissionImpulse> = {
  quick: { maxStops: 1, conversion: 0.15 },
  considered: { maxStops: 1, conversion: 0.15 },
  exploratory: { maxStops: 3, conversion: 0.15 },
  social: { maxStops: 2, conversion: 0.15 },
};

export const PARAM_SPECS: { key: keyof MissionParams; label: string; min: number; max: number; step: number; unit?: string; help: string }[] = [
  { key: 'alpha', label: 'α Attractiveness', min: 0, max: 3, step: 0.1, help: 'Weight on category attractiveness in destination utility.' },
  { key: 'beta', label: 'β Preference', min: 0, max: 3, step: 0.1, help: 'Weight on the shopper’s category preference (mission-driven).' },
  { key: 'gamma', label: 'γ Travel cost', min: 0, max: 3, step: 0.1, help: 'Penalty per unit of normalised travel distance.' },
  { key: 'delta', label: 'δ Discovery', min: 0, max: 3, step: 0.1, help: 'Bonus for unvisited / unfamiliar categories.' },
  { key: 'eta', label: 'η Congestion', min: 0, max: 3, step: 0.1, help: 'Penalty for crowded destinations.' },
  { key: 'exploration', label: 'Exploration tendency', min: 0, max: 1, step: 0.05, help: 'Probability of detouring into non-target categories.' },
  { key: 'distanceTolerance', label: 'Distance tolerance', min: 5, max: 80, step: 1, unit: 'm', help: 'Path length beyond which a destination becomes unattractive.' },
  { key: 'walkingSpeed', label: 'Walking speed', min: 0.6, max: 1.8, step: 0.05, unit: 'm/s', help: 'Free-flow speed before congestion slows the shopper.' },
  { key: 'dwellMeanSec', label: 'Dwell time (mean)', min: 10, max: 600, step: 5, unit: 's', help: 'Mean time spent browsing per category visit.' },
  { key: 'queueToleranceSec', label: 'Queue tolerance', min: 0, max: 600, step: 10, unit: 's', help: 'Maximum wait before abandoning a queue.' },
  { key: 'goalDirectedness', label: 'Goal-directedness', min: 0, max: 1, step: 0.05, help: 'How directly the shopper heads for their target.' },
  { key: 'categoriesMean', label: 'Categories per trip', min: 1, max: 6, step: 0.1, help: 'Mean number of categories visited.' },
];

export interface PresetDef {
  id: ScenarioPreset;
  label: string;
  mix: Record<MissionType, number>;
  rationale: string;
  crowd: Scenario['crowd']['level'];
}

/** Illustrative hypotheses — NOT validated data. */
export const SCENARIO_PRESETS: PresetDef[] = [
  { id: 'normal', label: 'Normal Operating Day', mix: { quick: 35, considered: 30, exploratory: 20, social: 15 }, rationale: 'Balanced baseline hypothesis: a mix of errand-driven and browsing shoppers.', crowd: 'moderate' },
  { id: 'promo', label: 'Promotional / Sales Event', mix: { quick: 30, considered: 40, exploratory: 15, social: 15 }, rationale: 'Hypothesis: promotions pull in price-comparing, deal-seeking shoppers.', crowd: 'high' },
  { id: 'collab', label: 'Brand Collaboration Event', mix: { quick: 15, considered: 20, exploratory: 35, social: 30 }, rationale: 'Hypothesis: events draw curious visitors and groups who browse around feature zones.', crowd: 'high' },
  { id: 'festive', label: 'Holiday / Festive Period', mix: { quick: 25, considered: 25, exploratory: 25, social: 25 }, rationale: 'Hypothesis: gift shopping and leisure outings raise exploratory and social shares.', crowd: 'high' },
  { id: 'custom', label: 'Custom Scenario', mix: { quick: 25, considered: 25, exploratory: 25, social: 25 }, rationale: 'User-defined. Starts from an even split.', crowd: 'moderate' },
];

export const CROWD_ARRIVALS: Record<'low' | 'moderate' | 'high', number> = { low: 30, moderate: 90, high: 180 };
export const DURATION_HOURS: Record<'hour' | 'several' | 'day' | 'week', number> = { hour: 1, several: 4, day: 12, week: 84 };

export function mixTotal(mix: Record<MissionType, number>): number {
  return MISSION_ORDER.reduce((s, m) => s + (mix[m] || 0), 0);
}

/** Scale to total 100 (integers; remainder goes to the largest share). Even split if everything is zero. */
export function normaliseMix(mix: Record<MissionType, number>): Record<MissionType, number> {
  const total = mixTotal(mix);
  if (total <= 0) return { quick: 25, considered: 25, exploratory: 25, social: 25 };
  const out = {} as Record<MissionType, number>;
  let sum = 0;
  for (const m of MISSION_ORDER) {
    out[m] = Math.floor((mix[m] / total) * 100);
    sum += out[m];
  }
  const biggest = MISSION_ORDER.reduce((a, b) => (mix[a] >= mix[b] ? a : b));
  out[biggest] += 100 - sum;
  return out;
}

export function expectedVisitors(arrivalsPerHour: number, hours: number): number {
  return Math.round(arrivalsPerHour * hours);
}

export function createScenario(preset: ScenarioPreset, layoutVersion: number, name?: string): Scenario {
  const def = SCENARIO_PRESETS.find((p) => p.id === preset)!;
  return {
    id: `scn-${Math.random().toString(36).slice(2, 9)}`,
    name: name ?? def.label,
    preset,
    missionMix: { ...def.mix },
    missionMixSource: 'illustrative-preset',
    missionParams: JSON.parse(JSON.stringify(DEFAULT_MISSION_PARAMS)),
    dayType: preset === 'normal' ? 'weekday' : 'weekend',
    duration: { kind: 'day', hours: 12 },
    crowd: { level: def.crowd, arrivalsPerHour: def.crowd === 'custom' ? 90 : CROWD_ARRIVALS[def.crowd as 'low' | 'moderate' | 'high'] },
    maxConcurrent: 60,
    seed: 20240601,
    deterministic: true,
    notes: def.rationale,
    layoutVersion,
  };
}
