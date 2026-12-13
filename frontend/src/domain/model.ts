/**
 * TwinKle shopper model: every behavioural parameter with its value, evidence status, citation and calibration note.
 * docs/MODEL.md explains each decision; keep the two in step. Nothing here is a measurement of a real store.
 *
 * Shoppers differ by mission only. Each mission has a goal orientation g and an engagement e (0–1); every behaviour is
 * derived from g, e and the global parameters below:
 *
 *   stop chance per pass   = max(0, stopBase − stopGoalSlope · g)
 *   walking speed (m/s)    = baseSpeed · (speedIntercept + speedSlope · g) · U(1 ± speedSpread) · (group ? 1 − groupSlowdown : 1)
 *   dwell multiplier       = dwellMultBase + dwellMultSlope · e
 *   browsing legs          = roundHalfUp(browsingLegsMax · (1 − g))
 *   dwell per stop (s)     = max(dwellMinSec, categoryBaseline · dwellMultiplier · (planned ? 1 : unplannedDwellFactor) · R),
 *                            R log-uniform on [1/dwellSpread, dwellSpread]; while browsing, the stay runs down faster when the
 *                            fixture is crowded: at crowd tolerance it lasts (1 − crowdDwellCut) as long (never under dwellMinSec)
 *   target draw weight     = categoryWeight / max(1 m, pathDistance)^decay           (Huff 1963, without replacement)
 */
import type { MissionType } from './types';

/** sourced: from a cited study; assumption: chosen; calibrated: replaced with the user's own data; ai-suggested: an accepted AI suggestion (an editable hypothesis). */
export type ParamStatus = 'sourced' | 'assumption' | 'calibrated' | 'ai-suggested';

/** One model parameter as stored in a scenario: the value used, and why it has that value. */
export interface ParamValue {
  value: number;
  status: ParamStatus;
  /** Key into CITATIONS, or null when there is nothing to cite. */
  cite: CitationKey | null;
  /** What the value rests on, and how to calibrate it. A calibrated value says where the data came from. */
  note: string;
}

/* ------------------------------------------------------------------ */
/* Sources                                                             */
/* ------------------------------------------------------------------ */

export type CitationKey =
  | 'anic2008'
  | 'levine1999'
  | 'hui2009'
  | 'inman2009'
  | 'unilever2005'
  | 'nielsenShelf'
  | 'dwellPatent'
  | 'tobiiAisle'
  | 'williams1985'
  | 'babin1994'
  | 'zanlungo2014'
  | 'bohannon2011'
  | 'inman2004'
  | 'huff1963'
  | 'eroglu1990'
  | 'seyfried2005'
  | 'harrell1980'
  | 'moussaid2010'
  | 'zanlungo2015'
  | 'james1953'
  | 'hall1966'
  | 'sargent2013'
  | 'kleinrock1975'
  | 'hart1968'
  | 'helbing1995'
  | 'larson2005'
  | 'conversion'
  | 'payTime';

export interface Citation {
  short: string;
  full: string;
  /** How much weight the source can carry for the decision it supports. */
  strength: 'strong' | 'moderate' | 'weak';
}

export const CITATIONS: Record<CitationKey, Citation> = {
  anic2008: {
    short: 'Anić & Radas 2006',
    full: 'Anić, I.-D. & Radas, S. (2006). The relationships between shopping trip type, purchases made on promotion, and unplanned purchases for a high/low hypermarket retailer: Croatian evidence. Privredna kretanja i ekonomska politika, 107, 27–45. Major versus fill-in trips in a Croatian hypermarket. (Previously cited as Anić, Radas & Miller 2008 for the mix; it is no longer used for it.)',
    strength: 'weak',
  },
  williams1985: {
    short: 'Williams, Slama & Rogers 1985',
    full: 'Williams, T., Slama, M. & Rogers, J. (1985). Behavioral characteristics of the recreational shopper and implications for retail management. Journal of the Academy of Marketing Science, 13(3). 58% of shoppers recreational (they enjoy shopping); the rest shop to get things done. Basis of the normal-day mission mix.',
    strength: 'moderate',
  },
  babin1994: {
    short: 'Babin, Darden & Griffin 1994',
    full: 'Babin, B. J., Darden, W. R. & Griffin, M. (1994). Work and/or fun: measuring hedonic and utilitarian shopping value. Journal of Consumer Research, 20(4), 644–656.',
    strength: 'moderate',
  },
  zanlungo2014: {
    short: 'Zanlungo, Ikeda & Kanda 2014',
    full: 'Zanlungo, F., Ikeda, T. & Kanda, T. (2014). Potential for the dynamics of pedestrians in a socially interacting group. Physical Review E, 89(1), 012811. Groups observed in a shopping mall walk slower than individuals.',
    strength: 'moderate',
  },
  bohannon2011: {
    short: 'Bohannon & Andrews 2011',
    full: 'Bohannon, R. W. & Andrews, A. W. (2011). Normal walking speed: a descriptive meta-analysis. Physiotherapy, 97(3), 182–189.',
    strength: 'strong',
  },
  inman2004: {
    short: 'Inman, Ferraro & Winer 2004 (working paper)',
    full: 'Inman, J. J., Ferraro, R. & Winer, R. S. (2004). Where the rubber meets the road: a model of in-store consumer decision making. Working paper. Unplanned purchasing falls as shopping becomes more goal-directed.',
    strength: 'weak',
  },
  huff1963: {
    short: 'Huff 1963',
    full: 'Huff, D. L. (1963). A probabilistic analysis of shopping center trade areas. Land Economics, 39(1), 81–90. Choice probability ∝ attraction / distance^λ.',
    strength: 'strong',
  },
  eroglu1990: {
    short: 'Eroglu & Machleit 1990',
    full: 'Eroglu, S. A. & Machleit, K. A. (1990). An empirical study of retail crowding: antecedents and consequences. Journal of Retailing, 66(2), 201–221. Perceived crowding reduces approach behaviour; tolerance differs with shopping motive.',
    strength: 'moderate',
  },
  seyfried2005: {
    short: 'Seyfried et al. 2005',
    full: 'Seyfried, A., Steffen, B., Klingsch, W. & Boltes, M. (2005). The fundamental diagram of pedestrian movement revisited. Journal of Statistical Mechanics, P10002. Basis for an optional density slowdown (not implemented yet).',
    strength: 'strong',
  },
  harrell1980: {
    short: 'Harrell, Hutt & Anderson 1980',
    full: 'Harrell, G. D., Hutt, M. D. & Anderson, J. C. (1980). Path analysis of buyer behavior under conditions of crowding. Journal of Marketing Research, 17(1), 45–51. Shoppers who feel crowded adapt by shortening their shopping and browsing less.',
    strength: 'moderate',
  },
  moussaid2010: {
    short: 'Moussaïd et al. 2010',
    full: 'Moussaïd, M., Perozo, N., Garnier, S., Helbing, D. & Theraulaz, G. (2010). The walking behaviour of pedestrian social groups and its impact on crowd dynamics. PLoS ONE, 5(4), e10047. In a shopping street, 55% of pedestrians walked in groups on a working-day afternoon and 70% on a Saturday; groups of 2–4 were the most frequent; groups walk abreast and slower as they grow.',
    strength: 'strong',
  },
  zanlungo2015: {
    short: 'Zanlungo, Brščić & Kanda 2015',
    full: 'Zanlungo, F., Brščić, D. & Kanda, T. (2015). Spatial-size scaling of pedestrian groups under growing density conditions. Physical Review E, 91(6), 062810. ATC mall, Osaka: 9973 groups of 24 565 people (about 2.5 per group); among groups walking together, 3305 pairs and 602 threes. Data: dil.atr.jp/sets/groups.',
    strength: 'strong',
  },
  james1953: {
    short: 'James 1953',
    full: 'James, J. (1953). The distribution of free-forming small group size. American Sociological Review, 18(5), 569–570. Sizes of groups formed freely (shoppers, pedestrians) follow a truncated Poisson: pairs most common, larger groups increasingly rare. Cited here via Moussaïd et al. 2010.',
    strength: 'moderate',
  },
  conversion: {
    short: 'Retail conversion benchmarks',
    full: 'Published in-store conversion ranges (purchases ÷ people who walked in) from people-counting and retail-analytics vendors: Shopify, TruRating, T-ROC, Bumbee Labs (2024–2026). Grocery and convenience about 40–75%, fashion about 15–35%, electronics and furniture about 8–20%; the sources disagree, so these are ranges, not measurements. Singapore: no local figure is published; Shopify Singapore quotes the same general 20–40% for physical stores, and a Sensormatic survey (2022, 300 adults in Singapore) found about 3 in 4 like walking through physical stores. Used only to decide who walks to a checkout, never as sales.',
    strength: 'weak',
  },
  payTime: {
    short: 'Checkout time (NACS 2023)',
    full: 'NACS Magazine (2023), "The Need for Speed": a cashier checkout takes up to about a minute (vendor estimate); Retail Dive (2018): about 1 min 3 s waiting and paying in convenience stores; RetailWire (2008, about 13,000 customers): satisfaction stays high with waits up to about four minutes. Industry figures, not peer-reviewed. Used for the time to pay (30 s to 2 min, about a minute on average) and the long-wait warning.',
    strength: 'weak',
  },
  hall1966: {
    short: 'Hall 1966',
    full: 'Hall, E. T. (1966). The Hidden Dimension. Doubleday. Proxemics: people keep distance zones from others; about 1.2 m and more ("social distance") between strangers. Used for where shoppers stand at a fixture.',
    strength: 'moderate',
  },
  levine1999: {
    short: 'Levine & Norenzayan 1999',
    full: 'Levine, R. V. & Norenzayan, A. (1999). The pace of life in 31 countries. Journal of Cross-Cultural Psychology, 30(2), 178–205. Walking speed rises with the pace of life and time pressure: hurried people walk faster.',
    strength: 'moderate',
  },
  hui2009: {
    short: 'Hui, Fader & Bradlow 2009',
    full: 'Hui, S. K., Fader, P. S. & Bradlow, E. T. (2009). The traveling salesman goes shopping: the systematic deviations of grocery paths from TSP optimality. Marketing Science, 28(3), 566–572. About 1,000 tracked shoppers walked well beyond the shortest route between their purchases, more so with larger baskets.',
    strength: 'moderate',
  },
  inman2009: {
    short: 'Inman, Winer & Ferraro 2009',
    full: 'Inman, J. J., Winer, R. S. & Ferraro, R. (2009). The interplay among category characteristics, customer characteristics, and customer activities on in-store decision making. Journal of Marketing, 73, 19–29. Each category bought is planned specifically, planned generally, or decided in the store; trip type and aisles shopped drive the difference.',
    strength: 'moderate',
  },
  unilever2005: {
    short: 'Unilever Trip Management (Chief Marketer 2005)',
    full: 'Unilever, "Trip Management" research, reported in Chief Marketer, "Walk This Way" (1 July 2005). Supermarket basket size by trip: quick trip (a few items) 3.5 items, quick trip for a meal 4.8, fill-in 9.1, stock-up 16.2. Industry research; the sample size is not published.',
    strength: 'weak',
  },
  nielsenShelf: {
    short: 'Nielsen / Ehrenberg-Bass: the 20-second window',
    full: 'Nielsen (2015), Make the most of your brand’s 20-second window, citing Ehrenberg-Bass Institute research: shoppers spend about 13 seconds choosing a brand in store. A browsing stop at a category is longer than one brand choice.',
    strength: 'weak',
  },
  dwellPatent: {
    short: 'US patent 8,872,922 (shopper tracking)',
    full: 'US patent 8,872,922, System and method for capturing, storing, analyzing and displaying data related to the movements of objects: pauses of about 5–10 seconds in a short aisle are typical of shoppers walking through, not stopping to shop.',
    strength: 'weak',
  },
  tobiiAisle: {
    short: 'Tobii Pro via WARC: shopper eye-tracking',
    full: 'WARC, Busting shopper marketing myths: Tobii Pro eye-tracking of real shoppers found 86 seconds on average in an aisle and 40 seconds deciding, an average that hides large differences across 44 categories.',
    strength: 'weak',
  },
  kleinrock1975: {
    short: 'Kleinrock 1975',
    full: 'Kleinrock, L. (1975). Queueing Systems, Volume 1: Theory. Wiley. Independent random arrivals at a given rate (a Poisson process), the standard model for customers arriving at a service.',
    strength: 'strong',
  },
  hart1968: {
    short: 'Hart, Nilsson & Raphael 1968',
    full: 'Hart, P. E., Nilsson, N. J. & Raphael, B. (1968). A formal basis for the heuristic determination of minimum cost paths. IEEE Transactions on Systems Science and Cybernetics, 4(2), 100–107. The A* search used to find each shortest walking route.',
    strength: 'strong',
  },
  helbing1995: {
    short: 'Helbing & Molnár 1995',
    full: 'Helbing, D. & Molnár, P. (1995). Social force model for pedestrian dynamics. Physical Review E, 51(5), 4282–4286. Pedestrians keep a personal distance and steer round one another.',
    strength: 'strong',
  },
  larson2005: {
    short: 'Larson, Bradlow & Fader 2005',
    full: 'Larson, J. S., Bradlow, E. T. & Fader, P. S. (2005). An exploratory look at supermarket shopping paths. International Journal of Research in Marketing, 22(4), 395–414. Shoppers visit only part of the store, with short excursions off their main route.',
    strength: 'moderate',
  },
  sargent2013: {
    short: 'Sargent 2013',
    full: 'Sargent, R. G. (2013). Verification and validation of simulation models. Journal of Simulation, 7(1), 12–24. Basis for replications with seed ranges and for sensitivity analysis.',
    strength: 'strong',
  },
};

/* ------------------------------------------------------------------ */
/* Parameters                                                          */
/* ------------------------------------------------------------------ */

export type GlobalKey =
  | 'baseSpeed'
  | 'speedIntercept'
  | 'speedSlope'
  | 'speedSpread'
  | 'groupSlowdown'
  | 'stopBase'
  | 'stopGoalSlope'
  | 'dwellMultBase'
  | 'dwellMultSlope'
  | 'dwellMinSec'
  | 'dwellSpread'
  | 'unplannedDwellFactor'
  | 'crowdDwellCut'
  | 'browsingLegsMax'
  | 'offPathCost';

export type MissionKey = 'goal' | 'engagement' | 'decay' | 'tolerance' | 'targets' | 'groupShare';

export interface ParamSpec {
  label: string;
  unit?: string;
  min: number;
  max: number;
  step: number;
  /** Whole numbers only (counts). */
  integer?: boolean;
  help: string;
}

const p = (value: number, status: ParamStatus, cite: CitationKey | null, note: string): ParamValue => ({ value, status, cite, note });

export const GLOBAL_SPECS: Record<GlobalKey, ParamSpec> = {
  baseSpeed: { label: 'Base walking speed', unit: 'm/s', min: 0.5, max: 1.6, step: 0.05, help: 'Multiplied by the goal factor below to give each mission its free walking speed.' },
  speedIntercept: { label: 'Speed factor at g = 0', min: 0.5, max: 1.2, step: 0.01, help: 'Speed = base × (intercept + slope × g).' },
  speedSlope: { label: 'Speed factor per unit g', min: 0, max: 0.8, step: 0.01, help: 'More goal-directed shoppers walk faster.' },
  speedSpread: { label: 'Speed spread per shopper', unit: '±', min: 0, max: 0.3, step: 0.01, help: 'Each shopper’s speed is multiplied by a uniform factor in [1 − spread, 1 + spread].' },
  groupSlowdown: { label: 'Group slowdown', unit: '×', min: 0, max: 0.4, step: 0.01, help: 'Shoppers in a group walk this much slower.' },
  stopBase: { label: 'Stop chance at g = 0', min: 0, max: 1, step: 0.01, help: 'Chance of an unplanned stop each time a shopper passes a fixture, for a shopper with no goal.' },
  stopGoalSlope: { label: 'Stop chance drop per unit g', min: 0, max: 1, step: 0.01, help: 'Stop chance = stopBase − slope × g (never below 0).' },
  dwellMultBase: { label: 'Dwell multiplier at e = 0', min: 0, max: 3, step: 0.05, help: 'Dwell multiplier = base + slope × e.' },
  dwellMultSlope: { label: 'Dwell multiplier per unit e', min: 0, max: 4, step: 0.05, help: 'More engaged shoppers browse longer at each stop.' },
  dwellMinSec: { label: 'Minimum dwell', unit: 's', min: 0, max: 60, step: 1, help: 'No stop is shorter than this.' },
  unplannedDwellFactor: { label: 'Unplanned stop length', unit: '×', min: 0.1, max: 1, step: 0.05, help: 'An unplanned stop (caught the eye while walking past) lasts this share of a planned stop at the same zone.' },
  crowdDwellCut: { label: 'Shorter stays when crowded', min: 0, max: 0.8, step: 0.05, help: 'At a fixture holding the shopper’s crowd tolerance, a stop lasts this much less (0.3 = 30% shorter); in between, proportionally.' },
  dwellSpread: { label: 'Dwell spread factor', unit: '×', min: 1, max: 4, step: 0.05, help: 'Each stop’s dwell is multiplied by R, log-uniform on [1/spread, spread].' },
  browsingLegsMax: { label: 'Browsing legs at g = 0', min: 0, max: 12, step: 1, integer: true, help: 'Browsing legs = round-half-up(this × (1 − g)): extra walks towards fixtures with no planned stop.' },
  offPathCost: { label: 'Off-walkpath cost', unit: '×', min: 1, max: 4, step: 0.05, help: 'Route cost per metre off a marked walkpath (on a walkpath = 1). Restricted walkpaths cost twice this.' },
};

export const DEFAULT_GLOBAL: Record<GlobalKey, ParamValue> = {
  baseSpeed: p(1.0, 'assumption', 'bohannon2011', 'Healthy adults walk 1.2–1.4 m/s on open ground (meta-analysis). 1.0 m/s is set lower for walking while shopping; calibrate from timed in-store walks.'),
  speedIntercept: p(0.85, 'assumption', 'levine1999', 'Hurried people walk faster (Levine & Norenzayan), so goal-directed missions walk faster; the factor is an assumption. Calibrate from walking speeds observed per mission.'),
  speedSlope: p(0.3, 'assumption', 'levine1999', 'Direction from Levine & Norenzayan; the size is an assumption. Calibrate together with the intercept.'),
  speedSpread: p(0.1, 'assumption', 'bohannon2011', 'Spread between individuals; the meta-analysis reports a wide between-person spread. Calibrate from observed speed variance.'),
  groupSlowdown: p(0.15, 'sourced', 'zanlungo2014', 'Groups walked roughly 10–20% slower than individuals in a shopping mall. Check the figure against the paper before quoting it.'),
  stopBase: p(0.30, 'assumption', 'inman2004', 'Direction (fewer unplanned stops for goal-directed trips) follows Inman et al.; the number is an assumption. Calibrate from passes vs stops counted on video.'),
  stopGoalSlope: p(0.28, 'assumption', 'inman2004', 'Assumption. Calibrate together with stopBase.'),
  dwellMultBase: p(0.5, 'assumption', 'babin1994', 'Hedonic (engaged) shopping lasts longer; the numbers are assumptions. Calibrate from dwell observed per mission.'),
  dwellMultSlope: p(1.5, 'assumption', 'babin1994', 'Assumption. Calibrate together with the base.'),
  dwellMinSec: p(5, 'assumption', 'dwellPatent', 'Pauses of about 5–10 s are shoppers walking through (shopper-tracking patent). A glance shorter than this is not counted as a stop. Match it to the stop definition used when coding video.'),
  dwellSpread: p(1.5, 'assumption', 'tobiiAisle', 'Time at a shelf varies widely from category to category (Tobii Pro eye-tracking); the spread factor is an assumption. Spread between stops. Calibrate from the observed dwell distribution.'),
  unplannedDwellFactor: p(0.5, 'assumption', 'inman2004', 'Unplanned stops are reactions to in-store cues (Inman et al.); that they are shorter than planned ones is TwinKle logic and 0.5 is an assumption. Calibrate from video: dwell at stops shoppers walked straight to vs stops made in passing.'),
  crowdDwellCut: p(0.3, 'assumption', 'harrell1980', 'Crowded shoppers cut their shopping time short and browse less (Harrell et al.; Eroglu & Machleit). The size (30% shorter at a full fixture) is an assumption. Calibrate from dwell at busy vs quiet times.'),
  browsingLegsMax: p(5, 'assumption', 'hui2009', 'Shoppers walk well beyond the shortest route between purchases (Hui et al. 2009); 5 extra walks for a shopper with no fixed goal is an assumption. Calibrate from path length or number of zones entered per trip.'),
  offPathCost: p(1.5, 'assumption', null, 'Labelled assumption: how strongly shoppers keep to marked walkpaths. Calibrate from observed path choice.'),
};

export const MISSION_SPECS: Record<MissionKey, ParamSpec> = {
  goal: { label: 'Goal orientation g', min: 0, max: 1, step: 0.05, help: '0 = no fixed goal, 1 = fully goal-directed. Drives speed, stop chance and browsing legs.' },
  engagement: { label: 'Engagement e', min: 0, max: 1, step: 0.05, help: '0 = detached, 1 = fully engaged. Drives dwell per stop.' },
  decay: { label: 'Distance decay λ', min: 0, max: 1, step: 0.01, help: 'Huff exponent: target draw weight ∝ category weight / distance^λ. Higher = sticks to nearby categories.' },
  tolerance: { label: 'Crowd tolerance', unit: 'people', min: 1, max: 20, step: 1, integer: true, help: 'A shopper skips a stop when this many people are already stopped at the fixture.' },
  targets: { label: 'Planned targets', unit: 'categories', min: 1, max: 8, step: 1, integer: true, help: 'Categories drawn per trip (without replacement).' },
  groupShare: { label: 'Share in groups', min: 0, max: 1, step: 0.05, help: 'Probability that a shopper of this mission is part of a group (walks slower).' },
};

const mission = (g: number, e: number, decay: number, tolerance: number, targets: number, groupShare: number): Record<MissionKey, ParamValue> => ({
  goal: p(g, 'assumption', 'babin1994', 'Utilitarian vs hedonic orientation (Babin et al.) sets the axis; the value is TwinKle logic. Calibrate from a short exit survey.'),
  engagement: p(e, 'assumption', 'babin1994', 'Hedonic engagement (Babin et al.) sets the axis; the value is TwinKle logic. Calibrate from a short exit survey.'),
  decay: p(decay, 'assumption', 'huff1963', 'The Huff form is sourced; the exponent per mission is an assumption. Calibrate by fitting target choices to observed visits.'),
  tolerance: p(tolerance, 'assumption', 'eroglu1990', 'Crowding lowers approach and the tolerance depends on motive (Eroglu & Machleit); the counts are assumptions. Calibrate from skip events on video.'),
  targets: p(targets, 'assumption', 'inman2009', 'Some categories are planned before the trip, others decided in the store (Inman et al. 2009). Number of planned categories per trip. Calibrate from receipts (categories per basket) or exit interviews.'),
  groupShare: p(groupShare, 'assumption', 'moussaid2010', 'Most shoppers in a shopping street walk with others (Moussaïd et al. 2010); who comes with whom is set under Who they come with. Social trips are modelled as group trips. Calibrate from counts of group arrivals.'),
});

export const DEFAULT_MISSION_MODEL: Record<MissionType, Record<MissionKey, ParamValue>> = {
  quick: mission(0.9, 0.2, 0.2, 3, 1, 0),
  considered: mission(0.8, 0.9, 0.1, 6, 2, 0),
  exploratory: mission(0.2, 0.4, 0.03, 5, 1, 0),
  social: mission(0.25, 0.9, 0.15, 8, 1, 1),
};

/**
 * Planned categories per trip in a grocery store. In grocery the quick mission stands for fill-in, meal and
 * immediate-need trips and the considered mission for the major (stock-up) trip (Bell, Corsten & Knox 2011; see
 * missions.ts). Unilever's trip research gives supermarket basket sizes: fill-in 9.1 items, a meal 4.8, a few items 3.5,
 * stock-up 16.2. Weighted by the grocery trip shares (fill-in 43, meals 15, immediate 11), a quick-mission trip buys
 * about 7.3 items and a stock-up 2.2 times that. Two planned categories for the quick mission, so 2 × 2.2 ≈ 4 for the
 * stock-up (about 3.6 and 4 items a category). Exploratory and social trips (5% of grocery shoppers) are unchanged.
 * The item counts are sourced (industry, weak); turning items into categories is an assumption.
 */
export const GROCERY_TARGETS: Record<MissionType, number> = { quick: 2, considered: 4, exploratory: 1, social: 1 };
export const GENERAL_TARGETS: Record<MissionType, number> = {
  quick: DEFAULT_MISSION_MODEL.quick.targets.value,
  considered: DEFAULT_MISSION_MODEL.considered.targets.value,
  exploratory: DEFAULT_MISSION_MODEL.exploratory.targets.value,
  social: DEFAULT_MISSION_MODEL.social.targets.value,
};
const GROCERY_TARGET_NOTE: Record<MissionType, string> = {
  quick: 'Grocery: fill-in, meal and immediate-need trips buy about 7 items (Unilever: 9.1 / 4.8 / 3.5, weighted by trip share), so 2 planned categories. Calibrate from receipts (categories per basket).',
  considered: 'Grocery: the major (stock-up) trip buys about 16 items (Unilever), 2.2 times a fill-in or meal trip, so 4 planned categories against 2. Calibrate from receipts (categories per basket).',
  exploratory: DEFAULT_MISSION_MODEL.exploratory.targets.note,
  social: DEFAULT_MISSION_MODEL.social.targets.note,
};
/** The built-in planned-categories parameter of a mission for a kind of store. */
export const builtInTargets = (m: MissionType, grocery: boolean): ParamValue =>
  grocery && (m === 'quick' || m === 'considered')
    ? p(GROCERY_TARGETS[m], 'assumption', 'unilever2005', GROCERY_TARGET_NOTE[m])
    : { ...DEFAULT_MISSION_MODEL[m].targets };

/** Category dwell baseline when a category has none of its own (seconds). */
export const DEFAULT_DWELL_BASELINE: ParamValue = p(30, 'assumption', 'nielsenShelf', 'About 13 s to choose one brand (Nielsen / Ehrenberg-Bass); a browsing stop at a category is set longer, 30 s. Placeholder dwell for a category. Replace with the median stop time observed at that category.');

/** Model parameters stored on a scenario. */
export interface ModelParams {
  global: Record<GlobalKey, ParamValue>;
  missions: Record<MissionType, Record<MissionKey, ParamValue>>;
}

export const defaultModel = (): ModelParams => JSON.parse(JSON.stringify({ global: DEFAULT_GLOBAL, missions: DEFAULT_MISSION_MODEL }));

/** Default mission mix: survey-weight proxy (Anić, Radas & Miller 2008). Weak evidence. */
/** The normal-day mix for most stores: 42% quick or planned, 58% recreational (Williams, Slama & Rogers 1985); see missions.ts. */
export const DEFAULT_MIX: Record<MissionType, number> = { quick: 18, considered: 24, exploratory: 32, social: 26 };

/* ------------------------------------------------------------------ */
/* Derived behaviour                                                   */
/* ------------------------------------------------------------------ */

/**
 * Round half up (0.5 → 1), for non-negative values. The tolerance absorbs floating-point error: 5 × (1 − 0.9) is
 * 0.49999999999999994 in IEEE doubles and must still round to 1.
 */
export const roundHalfUp = (x: number) => Math.floor(x + 0.5 + 1e-9);

export interface DerivedMission {
  stopChance: number;
  /** Free walking speed before the per-shopper spread and group slowdown, m/s. */
  speed: number;
  dwellMultiplier: number;
  browsingLegs: number;
  decay: number;
  tolerance: number;
  targets: number;
  groupShare: number;
}

/** A saved model's globals, with any parameter added since it was saved at its default. */
export const withGlobalDefaults = (g: Partial<Record<GlobalKey, ParamValue>>): Record<GlobalKey, ParamValue> => ({ ...DEFAULT_GLOBAL, ...g });

export function deriveMission(model: ModelParams, m: MissionType): DerivedMission {
  const gl = withGlobalDefaults(model.global);
  const mp = model.missions[m];
  const g = clamp01(mp.goal.value);
  const e = clamp01(mp.engagement.value);
  return {
    stopChance: Math.min(1, Math.max(0, gl.stopBase.value - gl.stopGoalSlope.value * g)),
    speed: gl.baseSpeed.value * (gl.speedIntercept.value + gl.speedSlope.value * g),
    dwellMultiplier: Math.max(0, gl.dwellMultBase.value + gl.dwellMultSlope.value * e),
    browsingLegs: Math.max(0, roundHalfUp(gl.browsingLegsMax.value * (1 - g))),
    decay: Math.max(0, mp.decay.value),
    tolerance: Math.max(1, Math.round(mp.tolerance.value)),
    targets: Math.max(1, Math.round(mp.targets.value)),
    groupShare: clamp01(mp.groupShare.value),
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/* ------------------------------------------------------------------ */
/* Sensitivity                                                         */
/* ------------------------------------------------------------------ */

/**
 * A family of assumed parameters varied together in the sensitivity mode: a global parameter, one mission parameter
 * across all four missions, or every category's dwell baseline.
 */
export type SensitivityFamily =
  | { kind: 'global'; key: GlobalKey }
  | { kind: 'mission'; key: MissionKey }
  | { kind: 'dwellBaseline' };

export const familyId = (f: SensitivityFamily) => (f.kind === 'dwellBaseline' ? 'dwellBaseline' : `${f.kind}:${f.key}`);

export const familyLabel = (f: SensitivityFamily) =>
  f.kind === 'global' ? GLOBAL_SPECS[f.key].label : f.kind === 'mission' ? `${MISSION_SPECS[f.key].label} (all missions)` : 'Category dwell baselines (all categories)';

/** Every parameter family that contains at least one value with status 'assumption'. */
export function assumedFamilies(model: ModelParams, dwellBaselinesAssumed: boolean): SensitivityFamily[] {
  const out: SensitivityFamily[] = [];
  // offPathCost only matters with walkpaths, which were removed: varying it would change nothing.
  for (const k of Object.keys(model.global) as GlobalKey[]) if (model.global[k].status === 'assumption' && k !== 'offPathCost') out.push({ kind: 'global', key: k });
  for (const k of Object.keys(MISSION_SPECS) as MissionKey[]) {
    // groupShare is 0 for three missions, so ±25% would only move the social share; it still counts.
    if (Object.values(model.missions).some((mp) => mp[k].status === 'assumption')) out.push({ kind: 'mission', key: k });
  }
  if (dwellBaselinesAssumed) out.push({ kind: 'dwellBaseline' });
  return out;
}

/** Scale a family by `factor` (e.g. 0.75 or 1.25), clamped to each parameter's valid range. */
export function scaleFamily(model: ModelParams, f: SensitivityFamily, factor: number): ModelParams {
  const out: ModelParams = JSON.parse(JSON.stringify(model));
  const fit = (spec: ParamSpec, v: number) => {
    const x = Math.min(spec.max, Math.max(spec.min, v * factor));
    return spec.integer ? Math.max(spec.min, Math.round(x)) : x;
  };
  if (f.kind === 'global') out.global[f.key].value = fit(GLOBAL_SPECS[f.key], model.global[f.key].value);
  else if (f.kind === 'mission')
    for (const m of Object.keys(out.missions) as MissionType[]) out.missions[m][f.key].value = fit(MISSION_SPECS[f.key], model.missions[m][f.key].value);
  return out;
}
