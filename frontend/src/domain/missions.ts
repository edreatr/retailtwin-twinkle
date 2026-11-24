import { DEFAULT_MIX, defaultModel } from './model';
import type { MissionType, MixSource, Scenario, ScenarioPreset, ShopperMission } from './types';

export const MISSION_ORDER: MissionType[] = ['quick', 'considered', 'exploratory', 'social'];

/**
 * Shoppers differ by mission only (no demographics). Mission colours are fixed across the whole application.
 * Behaviour per mission comes from its goal orientation g and engagement e (domain/model.ts, docs/MODEL.md).
 */
export const MISSIONS: Record<MissionType, ShopperMission> = {
  quick: {
    type: 'quick',
    label: 'Quick Trip',
    color: '#2f6fed',
    description: 'High goal, low engagement (g 0.90, e 0.20). Walks fast, few unplanned stops, short dwell, sticks to nearby categories.',
  },
  considered: {
    type: 'considered',
    label: 'Considered Purchase',
    color: '#7c4dff',
    description: 'High goal, high engagement (g 0.80, e 0.90). Two planned categories, long dwell when it stops.',
  },
  exploratory: {
    type: 'exploratory',
    label: 'Exploratory',
    color: '#f08c1a',
    description: 'Low goal, moderate engagement (g 0.20, e 0.40). Many browsing legs, frequent unplanned stops, travels far.',
  },
  social: {
    type: 'social',
    label: 'Social Leisure',
    color: '#2fa36b',
    description: 'Low goal, high engagement (g 0.25, e 0.90). Shops in a group (slower), long dwell, tolerates crowds.',
  },
};

export interface PresetDef {
  id: ScenarioPreset;
  label: string;
  /** One plain line for the scenario picker. */
  blurb: string;
  mix: Record<MissionType, number>;
  mixSource: MixSource;
  rationale: string;
  /** One short line per mission: why its share is what it is in this preset (lookup table justification). */
  why: Record<MissionType, string>;
  crowd: Scenario['crowd']['level'];
}

/**
 * Only 'normal' has a cited mix (a weak survey-weight proxy). The event presets are hypotheses that shift the
 * proxy mix in the direction described; they are not data.
 */
export const SCENARIO_PRESETS: PresetDef[] = [
  {
    id: 'normal', label: 'Normal day', blurb: 'Regular shoppers on a typical day.', mix: { ...DEFAULT_MIX }, mixSource: 'survey-proxy', crowd: 'moderate',
    rationale: 'Survey-weight proxy from shopping-trip types (Anić, Radas & Miller 2008). Weak evidence: a different country and store format.',
    why: { quick: 'Top-up and errand trips in the survey.', considered: 'Largest group: planned purchases with comparison.', exploratory: 'Browsing trips without a fixed goal.', social: 'Leisure outings, often with others.' },
  },
  {
    id: 'promo', label: 'Sale or promotion', blurb: 'Busier, with more bargain hunters.', mix: { quick: 27, considered: 50, exploratory: 13, social: 10 }, mixSource: 'illustrative-preset', crowd: 'high',
    rationale: 'Hypothesis: promotions pull in more price-comparing shoppers. Shifted from the proxy mix; not data.',
    why: { quick: 'Slightly fewer: errand shoppers avoid sale crowds.', considered: 'More: deals attract shoppers who compare prices.', exploratory: 'About the same: some come to see what is on offer.', social: 'Slightly fewer: sales are task-focused.' },
  },
  {
    id: 'collab', label: 'Launch or pop-up', blurb: 'Busier, with more browsers and groups.', mix: { quick: 20, considered: 30, exploratory: 28, social: 22 }, mixSource: 'illustrative-preset', crowd: 'high',
    rationale: 'Hypothesis: events draw curious visitors and groups. Shifted from the proxy mix; not data.',
    why: { quick: 'Fewer: the event, not an errand, is the reason to come.', considered: 'Fewer: limited-edition buyers are a minority.', exploratory: 'More: curious visitors come to look around.', social: 'More: fans and friends visit together.' },
  },
  {
    id: 'festive', label: 'Festive season', blurb: 'Busier, with more gift hunters and families.', mix: { quick: 25, considered: 38, exploratory: 20, social: 17 }, mixSource: 'illustrative-preset', crowd: 'high',
    rationale: 'Hypothesis: gift shopping and outings raise exploratory and social shares. Shifted from the proxy mix; not data.',
    why: { quick: 'Fewer: fewer routine errands in holiday weeks.', considered: 'Slightly fewer: gift lists are part-planned.', exploratory: 'More: gift hunting means browsing for ideas.', social: 'More: family and friends shop together.' },
  },
  {
    id: 'custom', label: 'Describe your own', blurb: 'Tell the AI what is happening and it estimates how many shoppers come and why.', mix: { ...DEFAULT_MIX }, mixSource: 'survey-proxy', crowd: 'moderate',
    rationale: 'Describe the scenario and ask the AI for shoppers per hour and the mix. Until then it uses the survey-proxy mix and a moderate crowd.',
    why: { quick: 'Survey proxy until the AI suggests a mix.', considered: 'Survey proxy until the AI suggests a mix.', exploratory: 'Survey proxy until the AI suggests a mix.', social: 'Survey proxy until the AI suggests a mix.' },
  },
];

export const CROWD_ARRIVALS: Record<'low' | 'moderate' | 'high', number> = { low: 30, moderate: 90, high: 180 };
export const DURATION_HOURS: Record<'hour' | 'several' | 'day' | 'week', number> = { hour: 1, several: 4, day: 12, week: 84 };

/** Replications per full run (Sargent 2013: report results across replications, not one seed). */
export const DEFAULT_REPLICATIONS = 20;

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
    missionMixSource: def.mixSource,
    model: defaultModel(),
    inputVariant: 'base',
    useFixtureAttractiveness: false,
    replications: DEFAULT_REPLICATIONS,
    dayType: preset === 'normal' ? 'weekday' : 'weekend',
    duration: { kind: 'day', hours: 12 },
    crowd: { level: def.crowd, arrivalsPerHour: def.crowd === 'custom' ? 90 : CROWD_ARRIVALS[def.crowd as 'low' | 'moderate' | 'high'] },
    maxConcurrent: 60,
    seed: 20240601,
    deterministic: true,
    // For a custom scenario, notes hold the user's description (sent to the AI), so it starts empty.
    notes: preset === 'custom' ? '' : def.rationale,
    adjustForContext: true, // on by default: location, setting and day shape arrivals and the mix (illustrative assumptions, labelled as such)
    layoutVersion,
  };
}

/** "Quick Trip 24% · Considered 22% · …" in mission order. */
export const formatMix = (mix: Record<MissionType, number>) => MISSION_ORDER.map((m) => `${MISSIONS[m].label} ${mix[m]}%`).join(' · ');

/**
 * Set one mission's share and rebalance the others in proportion so the mix still totals 100 (whole percentages).
 * If the others are all zero, the rest is shared equally.
 */
export function setShare(mix: Record<MissionType, number>, m: MissionType, value: number): Record<MissionType, number> {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const others = MISSION_ORDER.filter((k) => k !== m);
  const rest = others.reduce((t, k) => t + Math.max(0, mix[k] || 0), 0);
  const raw = others.map((k) => (rest > 0 ? (Math.max(0, mix[k] || 0) / rest) * (100 - v) : (100 - v) / others.length));
  const out = { [m]: v } as Record<MissionType, number>;
  const floors = raw.map(Math.floor);
  let left = 100 - v - floors.reduce((t, x) => t + x, 0);
  // Largest remainders get the leftover points.
  const order = raw.map((x, i) => [x - floors[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) if (left > 0) { floors[i]++; left--; }
  others.forEach((k, i) => (out[k] = floors[i]));
  return out;
}
