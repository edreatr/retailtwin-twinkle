/**
 * Store setting: the immediate space the store sits in (inside a mall, an MRT linkway, a street front…). It is finer
 * than the district area type in domain/demand.ts (shopping belt, CBD, heartland…, detected from the MRT station) and
 * only tilts the mission mix: who walks past the door. It does not change how many shoppers arrive.
 *
 * Every tilt is a REASONED ASSUMPTION. `sources` (domain/sources.ts) back its direction where published work does;
 * no source measures the multipliers. Replace them with an intercept survey at the store when available.
 */
import type { MissionType } from './types';
import type { RefKey } from './sources';

export type SiteType = 'mall' | 'mrt' | 'street' | 'neighbourhood' | 'office' | 'attraction' | 'other';

export interface SiteProfile {
  id: SiteType;
  label: string;
  /** One line about the space. */
  description: string;
  /** How it shifts the mix, in plain words (shown under the picker). */
  effect: string;
  /** Mission-mix multipliers, renormalised after applying (with the area and day tilts). */
  tilt: Record<MissionType, number>;
  /** Public sources for the direction of the tilt (none = a reasoned assumption only). */
  sources: RefKey[];
}

export const SITE_PROFILES: Record<SiteType, SiteProfile> = {
  mall: {
    id: 'mall', label: 'Inside a shopping mall',
    description: 'Shoppers are already out shopping and walk past many stores in one visit.',
    effect: 'More exploratory and social trips; slightly fewer quick trips.',
    tilt: { quick: 0.85, considered: 1.0, exploratory: 1.2, social: 1.15 },
    sources: ['bloch1994', 'babin1994'],
  },
  mrt: {
    id: 'mrt', label: 'MRT station or linkway',
    description: 'Commuters pass the door on their way to or from a train, often in a hurry.',
    effect: 'Many more quick trips; fewer exploratory and social trips.',
    tilt: { quick: 1.5, considered: 0.9, exploratory: 0.8, social: 0.65 },
    sources: ['iyer1989', 'networkRail'],
  },
  street: {
    id: 'street', label: 'Street front or shophouse',
    description: 'A store on the street; most visitors come on purpose rather than passing through.',
    effect: 'Slightly more considered purchases; fewer social trips.',
    tilt: { quick: 1.0, considered: 1.15, exploratory: 0.95, social: 0.85 },
    sources: [],
  },
  neighbourhood: {
    id: 'neighbourhood', label: 'Neighbourhood centre (HDB)',
    description: 'Serves residents nearby, close to markets and daily errands.',
    effect: 'More quick trips; fewer exploratory trips.',
    tilt: { quick: 1.25, considered: 1.0, exploratory: 0.85, social: 0.95 },
    sources: ['hdbNC'],
  },
  office: {
    id: 'office', label: 'Office building or podium',
    description: 'Office workers drop in before work, at lunch or after work, with little time.',
    effect: 'Many more quick trips; far fewer social trips.',
    tilt: { quick: 1.45, considered: 0.95, exploratory: 0.75, social: 0.6 },
    sources: ['iyer1989'],
  },
  attraction: {
    id: 'attraction', label: 'Tourist attraction or airport',
    description: 'Visitors and travellers with time to spare, often in groups.',
    effect: 'More exploratory and social trips; fewer quick trips.',
    tilt: { quick: 0.75, considered: 0.95, exploratory: 1.3, social: 1.3 },
    sources: ['crawford2003', 'omar2001'],
  },
  other: {
    id: 'other', label: 'Other / not sure',
    description: 'No particular setting.',
    effect: 'No change to the mix.',
    tilt: { quick: 1, considered: 1, exploratory: 1, social: 1 },
    sources: [],
  },
};

export const SITE_ORDER: SiteType[] = ['mall', 'mrt', 'street', 'neighbourhood', 'office', 'attraction', 'other'];
