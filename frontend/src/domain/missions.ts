import { crowdArrivals } from './baseRate';
import { SITE_ORDER, type SiteType } from './site';
import { builtInTargets, DEFAULT_MIX, defaultModel } from './model';
import type { MissionType, MixSource, RetailType, Scenario, ScenarioPreset, ShopperMission } from './types';
import type { RefKey } from './sources';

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
  /** Sources for the mix and for the direction of the occasion's shift (domain/sources.ts). */
  sources: RefKey[];
}

/**
 * Every preset's mix is the normal-day mix for the kind of store, shifted for the occasion.
 *
 * Normal day (most stores): 58% of shoppers shop for enjoyment, "recreational shoppers" (Williams, Slama & Rogers 1985;
 * 69% in Bellenger & Korgaonkar 1980, which its authors say is inflated by sampling in shopping centres). They are the
 * browsing and social trips; the other 42% are quick and planned trips. Inside each pair the split is kept from the
 * app's earlier mix (quick : considered = 32 : 43, browsing : social = 14 : 11): not measured.
 * Grocery: supermarket trip goals measured over 3,014 trips by 441 households (Bell, Corsten & Knox 2011): fill-in 43%,
 * major 26%, meals for the day 15%, immediate consumption 11%, special offers 3% (2% other).
 * Occasions shift that mix in the direction published motives give (Arnold & Reynolds 2003: value shopping on a sale,
 * adventure and idea shopping at a launch, role shopping for gifts in the festive season); the size of each shift is a
 * judgement, kept from the app's earlier presets.
 */
export const GENERAL_MIX: Record<MissionType, number> = { ...DEFAULT_MIX };
export const GROCERY_MIX: Record<MissionType, number> = { quick: 43 + 15 + 11, considered: 26, exploratory: 3, social: 2 };
/** Each occasion's multiplier on the normal-day share of each kind of shopper (then scaled back to 100). */
export const OCCASION_SHIFT: Record<ScenarioPreset, Record<MissionType, number>> = {
  normal: { quick: 1, considered: 1, exploratory: 1, social: 1 },
  promo: { quick: 27 / 32, considered: 50 / 43, exploratory: 13 / 14, social: 10 / 11 },
  collab: { quick: 20 / 32, considered: 30 / 43, exploratory: 2, social: 2 },
  festive: { quick: 25 / 32, considered: 38 / 43, exploratory: 20 / 14, social: 17 / 11 },
  custom: { quick: 1, considered: 1, exploratory: 1, social: 1 },
};
/** The normal-day mix for a kind of store. */
export const normalMixFor = (retailType?: RetailType | null) => (retailType === 'grocery' ? GROCERY_MIX : GENERAL_MIX);
/** The built-in mix for an occasion in a kind of store. */
export function presetMix(preset: ScenarioPreset, retailType?: RetailType | null): Record<MissionType, number> {
  const base = normalMixFor(retailType);
  const shift = OCCASION_SHIFT[preset] ?? OCCASION_SHIFT.normal;
  return normaliseMix(Object.fromEntries(MISSION_ORDER.map((m) => [m, base[m] * shift[m]])) as Record<MissionType, number>);
}

const NORMAL_SOURCES: RefKey[] = ['williams1985', 'bellenger1980', 'bell2011'];

export const SCENARIO_PRESETS: PresetDef[] = [
  {
    id: 'normal', label: 'Normal day', blurb: 'Regular shoppers on a typical day.', mix: presetMix('normal'), mixSource: 'survey-proxy', crowd: 'moderate',
    rationale: '58% of shoppers shop for enjoyment (Williams, Slama & Rogers 1985): the browsing and social trips; the rest come for quick or planned purchases. Grocery stores use measured supermarket trip goals (Bell, Corsten & Knox 2011).',
    why: { quick: 'Errands and top-ups: part of the 42% who shop to get things done.', considered: 'Planned purchases with comparison: the rest of that 42%.', exploratory: 'Browsing for enjoyment: part of the 58% recreational shoppers.', social: 'Outings with others: the rest of that 58%.' },
    sources: NORMAL_SOURCES,
  },
  {
    id: 'promo', label: 'Sale or promotion', blurb: 'Busier, with more bargain hunters.', mix: presetMix('promo'), mixSource: 'illustrative-preset', crowd: 'high',
    rationale: 'Sales draw value shoppers who hunt for bargains and compare prices (Arnold & Reynolds 2003); errand shoppers avoid crowded stores (Eroglu & Machleit 1990). The normal-day mix, shifted that way; the size of the shift is a judgement.',
    why: { quick: 'Slightly fewer: errand shoppers avoid sale crowds.', considered: 'More: deals attract shoppers who compare prices.', exploratory: 'About the same: some come to see what is on offer.', social: 'Slightly fewer: sales are task-focused.' },
    sources: [...NORMAL_SOURCES, 'arnold2003', 'eroglu1990'],
  },
  {
    id: 'collab', label: 'Launch or pop-up', blurb: 'Busier, with more browsers and groups.', mix: presetMix('collab'), mixSource: 'illustrative-preset', crowd: 'high',
    rationale: 'New things draw adventure and idea shoppers who come to look, and social shoppers who come with friends (Arnold & Reynolds 2003). The normal-day mix, shifted that way; the size of the shift is a judgement.',
    why: { quick: 'Fewer: the event, not an errand, is the reason to come.', considered: 'Fewer: limited-edition buyers are a minority.', exploratory: 'More: curious visitors come to look around.', social: 'More: fans and friends visit together.' },
    sources: [...NORMAL_SOURCES, 'arnold2003'],
  },
  {
    id: 'festive', label: 'Festive season', blurb: 'Busier, with more gift hunters and families.', mix: presetMix('festive'), mixSource: 'illustrative-preset', crowd: 'high',
    rationale: 'Buying gifts for others ("role shopping") means browsing for ideas, often with family (Arnold & Reynolds 2003). The normal-day mix, shifted that way; the size of the shift is a judgement.',
    why: { quick: 'Fewer: fewer routine errands in holiday weeks.', considered: 'Slightly fewer: gift lists are part-planned.', exploratory: 'More: gift hunting means browsing for ideas.', social: 'More: family and friends shop together.' },
    sources: [...NORMAL_SOURCES, 'arnold2003'],
  },
  {
    id: 'custom', label: 'Describe your own', blurb: 'Tell the AI what is happening and it estimates how many shoppers come and why.', mix: presetMix('custom'), mixSource: 'survey-proxy', crowd: 'moderate',
    rationale: 'Describe the scenario and ask the AI for shoppers per hour and the mix. Until then it uses the normal-day mix and a normal crowd.',
    why: { quick: 'Normal-day mix until the AI suggests one.', considered: 'Normal-day mix until the AI suggests one.', exploratory: 'Normal-day mix until the AI suggests one.', social: 'Normal-day mix until the AI suggests one.' },
    sources: NORMAL_SOURCES,
  },
];

/** The built-in mixes before they were sourced (engine 0.16.0 and earlier); a saved scenario still on one is updated. */
const OLD_PRESET_MIXES: Record<MissionType, number>[] = [
  { quick: 32, considered: 43, exploratory: 14, social: 11 },
  { quick: 27, considered: 50, exploratory: 13, social: 10 },
  { quick: 20, considered: 30, exploratory: 28, social: 22 },
  { quick: 25, considered: 38, exploratory: 20, social: 17 },
];

/** Starting shoppers an hour for a store with no setting picked (the mall reference; see baseRate.ts for each setting). */
export const CROWD_ARRIVALS: Record<'low' | 'moderate' | 'high', number> = { low: crowdArrivals('low', null), moderate: crowdArrivals('moderate', null), high: crowdArrivals('high', null) };
/** The defaults before they were derived (engine 0.16.0 and earlier); a saved scenario still on one is updated. */
export const OLD_CROWD_ARRIVALS = { low: 30, moderate: 90, high: 180 } as const;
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
    missionMix: presetMix(preset),
    missionMixSource: def.mixSource,
    model: defaultModel(),
    inputVariant: 'base',
    useFixtureAttractiveness: false,
    replications: DEFAULT_REPLICATIONS,
    dayType: preset === 'normal' ? 'weekday' : 'weekend',
    duration: { kind: 'day', hours: 12 },
    crowd: { level: def.crowd, arrivalsPerHour: def.crowd === 'custom' ? CROWD_ARRIVALS.moderate : CROWD_ARRIVALS[def.crowd as 'low' | 'moderate' | 'high'] },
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

/**
 * A scenario whose crowd is still a built-in starting figure follows the store setting: on a change of setting, on
 * adding a scenario and when an older save opens (its figure may be one of the old defaults, 30 / 90 / 180). A crowd
 * the designer typed, the client gave (form or sheet), the AI suggested or a door count supplied is never touched.
 */
export function withSiteCrowd(s: Scenario, site: SiteType | null | undefined): Scenario {
  const level = s.crowd.level;
  if (level === 'custom' || (s.crowd.source && s.crowd.source !== 'assumption') || s.from?.crowd) return s;
  const defaults = new Set<number>([OLD_CROWD_ARRIVALS[level], ...SITE_ORDER.map((k) => crowdArrivals(level, k))]);
  const want = crowdArrivals(level, site);
  return defaults.has(s.crowd.arrivalsPerHour) && s.crowd.arrivalsPerHour !== want ? { ...s, crowd: { ...s.crowd, arrivalsPerHour: want } } : s;
}

/**
 * A scenario whose mix is still a built-in one follows the kind of store (grocery has its own normal day): on a change
 * of store type, on adding a scenario and when an older save opens (its mix may be one of the old built-in ones). A mix
 * the designer set, the client gave, or the AI suggested is never touched.
 */
export function withBuiltInMix(s: Scenario, retailType: RetailType | null | undefined): Scenario {
  return withBuiltInTrips(mixFollowingStore(s, retailType), retailType);
}

/**
 * Planned categories per trip follow the kind of store too: a grocery stock-up covers more of the store than a
 * considered purchase elsewhere (GROCERY_TARGETS in model.ts). Only a value still at a built-in default (an assumption)
 * changes; one the designer set is kept.
 */
export function withBuiltInTrips(s: Scenario, retailType: RetailType | null | undefined): Scenario {
  const grocery = retailType === 'grocery';
  let missions = s.model.missions;
  for (const m of MISSION_ORDER) {
    const cur = missions[m].targets;
    // Built in = exactly one of the two defaults, value and source (an edit keeps the source but changes the value).
    const isDefault = (d: { value: number; cite: unknown }) => cur.status === 'assumption' && cur.value === d.value && cur.cite === d.cite;
    const builtIn = isDefault(builtInTargets(m, false)) || isDefault(builtInTargets(m, true));
    const want = builtInTargets(m, grocery);
    if (builtIn && (cur.value !== want.value || cur.cite !== want.cite)) missions = { ...missions, [m]: { ...missions[m], targets: want } };
  }
  return missions === s.model.missions ? s : { ...s, model: { ...s.model, missions } };
}

function mixFollowingStore(s: Scenario, retailType: RetailType | null | undefined): Scenario {
  if ((s.missionMixSource !== 'survey-proxy' && s.missionMixSource !== 'illustrative-preset') || s.from?.missionMix) return s;
  const same = (a: Record<MissionType, number>, b: Record<MissionType, number>) => MISSION_ORDER.every((m) => a[m] === b[m]);
  const known = [...OLD_PRESET_MIXES, ...SCENARIO_PRESETS.map((p) => presetMix(p.id, 'grocery')), ...SCENARIO_PRESETS.map((p) => presetMix(p.id))];
  const want = presetMix(s.preset, retailType);
  return known.some((k) => same(k, s.missionMix)) && !same(want, s.missionMix) ? { ...s, missionMix: want } : s;
}
