/**
 * Shopper simulation engine (TwinKle model). Pure TypeScript, no React, no DOM, no Math.random — safe to run in a Web
 * Worker. The model is documented in docs/MODEL.md and its parameters (with sources) in domain/model.ts; keep the
 * three in step. ENGINE_VERSION goes up whenever results would change.
 *
 * Usage:
 *   const sim = createSimulation({ floorPlan, categories, scenario });
 *   while (!sim.done) sim.step(1000);          // any chunk size gives the same result
 *   const result = sim.result({ id, createdAt });
 */
import { DURATION_HOURS, MISSION_ORDER } from '../domain/missions';
import { deriveMission, withGlobalDefaults, type DerivedMission, type ModelParams } from '../domain/model';
import type { AgentStatus, Category, DemandMeta, FloorPlan, MissionCategoryStats, MissionFixtureStats, MissionResult, MissionType, Scenario, SimulationCounts, SimulationResult, WeightBasis } from '../domain/types';
import { buildFixtureIndex, type FixtureIndex } from './fixtures';
import { buildSimGrid, cellCentre, type SimGrid } from './grid';
import { categoryAreas, dwellForVariant, effectiveMix, runWeights, stopMultiplier } from './inputs';
import { cellAt, lineOfSight, planRoute, walkableAt, type Pt } from './path';
import { exponential, mulberry32, pickWeighted, streamSeed, type Rng } from './rng';
import { buildTargets, type Targets } from './targets';
import { partyCheckoutChance } from '../domain/checkout';

/** 0.5.0 = TwinKle model (0.4.0 on the weichien branch) + hourly location / day / time-of-day demand (0.4.0 on main). */
export const ENGINE_VERSION = '0.19.0'; // … 0.19.0 shoppers give up on a checkout line longer than they will wait, paying takes 20–60 s; … 0.9.0 personal space; 0.10.0 blocked walkers detour, browsers scoot, squeeze until past; 0.10.1 also records distinct shoppers passing each fixture / category, a per-mission split and per-seed values (no behaviour change); 0.11.0 unplanned stops are shorter, crowded stops end sooner; 0.12.0 parties: people who come together arrive, walk, stop and leave together (same people per hour); spots taken in the same step are respected; 0.12.1 shoppers spread along a fixture (polite distance from strangers, Hall 1966); 0.13.0 shoppers keep out of staff-only zones; 0.14.0 a sales zone with no fixtures is browsed on its open floor, fixtures up to 0.5 m outside a zone belong to it; 0.15.0 checkout counters (main's 0.13.0): shoppers who buy queue at the counter with the shortest expected wait, look at what is beside the queue, pay (about a minute) and leave; 0.16.0 with location and time adjustments on, area arrival volumes and hourly patterns come from LTA station data; 0.16.1 time standing in a checkout queue or paying counts on the stopping map; 0.17.0 shoppers stand beside a fixture's faces (shelves and gondolas: long faces only, never ends or corners), and a planned stop spreads along the fixture; 0.17.2 queueing and paying at the checkout are no longer on the dwell map (looks from the queue are; no behaviour change); 0.18.0 walkers pass corners with room: each bend of a route is nudged up to 0.45 m off the obstacle's corner (routes no longer funnel through gondola corners)

/** Fixed simulation time step, seconds. */
export const DT = 0.5;
export const NAV_CELL = 0.25;
export const AGENT_RADIUS = 0.2;
/** Cell size of the footfall / dwell / congestion result grids, metres. */
export const RESULT_CELL = 0.5;
/** Cell size of the density grid used for separation lookups and the congestion metric (1 m² cells). */
export const DENSITY_CELL = 1;
/** Shortest distance used in the Huff draw: a numerical safeguard that caps the pull of very near fixtures (assumption). */
export const MIN_DRAW_DISTANCE = 1;
/** Walkers drift away from anyone within SEPARATION_RADIUS, by up to SEPARATION_SPEED m/s (capped per step). Collision avoidance; assumption. */
export const SEPARATION_RADIUS = 0.7;
export const SEPARATION_SPEED = 0.8;
export const SEPARATION_MAX_STEP = 0.15;
/** Personal space (assumption): two bodies of AGENT_RADIUS. A walker does not step closer than this to someone standing
 *  still (browsing) unless it is moving away; separation then steers it round. Walkers keep apart by separation only. Collision avoidance, not a density
 *  rule: it can delay a walker briefly where someone stands in a narrow aisle. */
export const BODY_GAP = 2 * AGENT_RADIUS;
/** A walker held up this long squeezes past ("excuse me") for SQUEEZE_SEC, so nobody is ever stuck. Assumption. */
export const PATIENCE_SEC = 3;
export const SQUEEZE_SEC = 2;
/** Held up this long, a walker looks for another way round the people standing still (a longer route is fine), and
 *  if there is none, asks the person browsing in the way to scoot to another free spot at their fixture. */
export const REROUTE_SEC = 1;
/** A detour is taken unless it is absurdly long: at most 3 × the remaining route + 15 m. */
const DETOUR_MAX_FACTOR = 3;
const DETOUR_MAX_EXTRA_M = 15;
/** An unplanned stop steps to a free standing spot of the fixture within this distance (in sight); else stays put. */
export const SPOT_REACH = 1.2;
/** Stepping back into a fixture's front within this many seconds of leaving it is the same pass (no new pass or roll):
 *  personal-space nudges at the edge of a front must not create passes. */
export const PASS_REENTRY_SEC = 3;
/** Sideways offsets tried (metres, + = left of heading) to step round someone standing in the way. */
const SIDESTEPS = [0.3, -0.3, 0.5, -0.5];
/** Separation pushes harder away from someone standing still (they do not move aside themselves). */
const STOPPED_PUSH = 2;
/** Extra sideways drift to the walker's left when meeting someone head-on (Singapore keeps left). */
export const KEEP_LEFT = 0.5;
/** Safety limit: a shopper still inside after this long heads for the exit (timeout). Assumption. */
export const MAX_TIME_IN_STORE_SEC = 2 * 3600;
/** Time to pay at a checkout counter, seconds: log-uniform between PAY_MIN_SEC and PAY_MAX_SEC (about 35 s on
 *  average, never more than a minute: a retail cashier checkout takes up to about a minute, NACS 2023). One party is
 *  served at a time per counter; others queue. Assumption, the same for every store. */
export const PAY_MIN_SEC = 20;
export const PAY_MAX_SEC = 60;
/** Mean time to pay (log-uniform), and so the parties one counter serves in an hour when it never stands idle (~99). */
export const PAY_MEAN_SEC = (PAY_MAX_SEC - PAY_MIN_SEC) / Math.log(PAY_MAX_SEC / PAY_MIN_SEC);
export const PARTIES_PER_COUNTER_HOUR = Math.round(3600 / PAY_MEAN_SEC);
/** Expected wait per party already queueing, when choosing a counter (seconds; the geometric mean of the pay time). */
const PAY_TYPICAL_SEC = Math.sqrt(PAY_MIN_SEC * PAY_MAX_SEC);
/** How long a party will stand in a checkout line before giving up and leaving without buying, seconds: log-uniform
 *  between these, drawn per party (about 8 min typical). A party that sees a line it expects to take longer does not
 *  join it. Without this, a store with too few tills builds a line that never clears and shoppers wait for hours.
 *  Assumption, the same for every store. */
export const QUEUE_PATIENCE_MIN_SEC = 5 * 60;
export const QUEUE_PATIENCE_MAX_SEC = 15 * 60;
/** Entrance-queue wait before balking, all missions. Assumption. */
export const ENTRANCE_WAIT_SEC = 300;
/** Safety net: after arrivals stop, shoppers still inside this long are removed and counted as stuck. */
export const DRAIN_LIMIT_SEC = 6 * 3600;

const STREAM_ARRIVALS = 1;
const STREAM_BEHAVIOUR = 2;
const STREAM_PATIENCE = 3;

export interface SimulationInput {
  floorPlan: FloorPlan;
  categories: readonly Category[];
  scenario: Scenario;
  /** Defaults to scenario.seed. */
  seed?: number;
  /** Overrides scenario.model (the sensitivity mode varies parameters through this). */
  model?: ModelParams;
  /** Multiplies every category's dwell baseline (sensitivity mode). Default 1. */
  dwellScale?: number;
  /** What sets each category's pull: zoned floor area or the popularity percentages. Default 'popularity' here; the app
   *  passes the store's setting (default 'area'). */
  weightBasis?: WeightBasis;
  /** Turn walker separation off (for comparisons in tests). Default on. */
  separation?: boolean;
  /**
   * Hour-by-hour arrivals and mission mix (from domain/demand.ts: location, day type, time of day). The run lasts
   * hours.length hours; arrivals in hour i come at rate hours[i].rate per hour with mission mix hours[i].mix.
   * Missing = a flat rate (scenario.crowd) and the scenario's mix (as used, after the low / base / high variant).
   */
  demand?: { hours: { rate: number; mix: Record<MissionType, number>; dayKind?: 'weekday' | 'weekend' }[]; meta: DemandMeta };
  /**
   * Party-size probabilities per mission (index 0 = alone, 1 = two people, ...), for weekdays and weekends. Rates and
   * mission mixes stay in people: parties arrive less often so the people still add up. Missing = everyone alone.
   */
  parties?: Record<'weekday' | 'weekend', Record<MissionType, number[]>>;
  /** Day kind of a flat-arrivals run (no demand hours). Default weekday. */
  dayKind?: 'weekday' | 'weekend';
  /**
   * Chance that a shopper buys and walks to a checkout counter before leaving (0–1; domain/checkout.ts). Not a sales
   * figure: it decides who walks to the counter, to show how its position changes the zones on the way. A group goes
   * if anyone in it buys. Missing, 0, or no checkout counter on the plan = nobody walks to one.
   */
  checkoutRate?: number;
}

export interface SimProgress {
  simSec: number;
  durationSec: number;
  /** simSec / durationSec, capped at 1. Stays at 1 while the store drains after arrivals stop. */
  fraction: number;
  draining: boolean;
  done: boolean;
}

export interface AgentSnapshot {
  id: number;
  mission: MissionType;
  x: number;
  y: number;
  status: AgentStatus;
  /** Index into the input categories of the current planned target, or -1. */
  target: number;
  /** True while browsing at an unplanned stop. */
  impulse: boolean;
  timedOut: boolean;
  /** Party id when in a group of two or more, else -1 (missing in older snapshots). */
  party?: number;
  /** For the "following" card (missing in older snapshots): party size, seconds since entering, stops so far
   *  (of which unplanned), the categories planned on arrival and those not yet reached, and the category of the
   *  fixture being browsed now (-1). Category values index the input categories. */
  partySize?: number;
  inStoreSec?: number;
  stops?: number;
  unplannedStops?: number;
  plan?: readonly number[];
  planLeft?: readonly number[];
  at?: number;
  /** The party will pay at a checkout; 'walking' there or 'paying' now (missing = not yet / not buying). */
  buys?: boolean;
  checkout?: 'walking' | 'queueing' | 'paying';
  paid?: boolean;
}

export interface ArrivalRecord {
  id: number;
  arrivalSec: number;
  mission: MissionType;
  /** Stable id of the entrance the shopper came in by. */
  doorId: string;
  /** Final walking speed, m/s. */
  speed: number;
  /** In a party of two or more. */
  group: boolean;
  /** Id of the party's first member (the one who decides where the party goes), and its size. */
  partyId: number;
  partySize: number;
  /** The party walks to a checkout before leaving. */
  buys: boolean;
}

/** Probabilities scaled to sum to 1 (all alone if none are positive). */
const normProbs = (p: readonly number[] | undefined): number[] => {
  const v = (p ?? []).map((x) => Math.max(0, Number.isFinite(x) ? x : 0));
  const s = v.reduce((a, b) => a + b, 0);
  return s > 0 ? v.map((x) => x / s) : [1];
};

/** Companions walk beside the leader (pairs abreast, Moussaïd et al. 2010), further ones a little behind. Metres. */
export const COMPANION_SIDE = 0.65;
export const COMPANION_BACK = 0.45;
/**
 * Where to stand at a fixture: shoppers keep a polite distance from strangers when there is room (Hall 1966: about
 * 1.2 m "social" distance between strangers). A spot within SPOT_SPACING of someone standing there, or of a spot
 * someone is already walking to, counts SPOT_CROWD_PENALTY metres further away; a little SPOT_JITTER (metres) keeps
 * shoppers from all picking the identical spot. Assumption values.
 */
export const SPOT_SPACING = 1.2;
const SPOT_CROWD_PENALTY = 3;
const SPOT_JITTER = 0.8;
/** A shopper who comes into a fixture's range at an end or corner steps to a free spot beside a face within this many
 *  metres (round the corner of a gondola, say) before browsing. */
const FACE_STEP_REACH = 2.5;

/** Furthest a companion's stopping spot may be from them, metres. */
const COMPANION_SPOT_REACH = 3;
/** A companion with no sight of its place re-plans a route to the leader at most this often, seconds. */
const COMPANION_REPLAN_SEC = 2;

/** The crowd check, shared by passes and planned stops: a fixture already holding `tolerance` shoppers is skipped. */
export const congested = (occupancy: number, tolerance: number) => occupancy >= tolerance;

export interface Simulation {
  readonly grid: SimGrid;
  readonly targets: Targets;
  readonly fixtures: FixtureIndex;
  readonly done: boolean;
  /** Everyone who arrived so far, in order, with what the arrivals stream gave them (tests compare these across layouts). */
  arrivals(): ArrivalRecord[];
  step(steps?: number): number;
  runToEnd(): void;
  progress(): SimProgress;
  counts(): SimulationCounts;
  snapshot(): AgentSnapshot[];
  result(meta?: { id?: string; createdAt?: string }): SimulationResult;
}

type InternalStatus = 'waiting' | 'moving' | 'approaching' | 'browsing' | 'queueing' | 'paying' | 'exiting' | 'following' | 'done';
type Task = 'target' | 'leg';

interface Agent {
  id: number;
  mission: MissionType;
  mi: number;
  arrivalSec: number;
  enteredSec: number;
  /** Final walking speed, m/s (mission speed × own pace × group factor). */
  speed: number;
  spawn: number;
  status: InternalStatus;
  x: number;
  y: number;
  hx: number;
  hy: number;
  path: Pt[];
  wp: number;
  /** Remaining trip, in order: planned-target visits and browsing legs. */
  tasks: Task[];
  /** Planned target categories not yet visited (visited nearest-first). */
  targetCats: number[];
  /** The standing spot this shopper is walking to (claimed so others spread out), or -1. */
  claim: number;
  /** The planned target categories drawn on entry (a companion shares its leader's). */
  plan: number[];
  /** Fixture the current walk is heading to, or -1. */
  fixture: number;
  /** Category of the current planned target, or -1. */
  targetCat: number;
  /** What the current walk is for. */
  leg: 'target' | 'leg' | 'checkout' | 'exit';
  /** The party buys: it walks to a checkout counter after its trip (decided by the leader's arrival draw). */
  buys: boolean;
  paid: boolean;
  /** In a checkout queue or paying: the counter (index into targets.checkouts, -1 = none), the cell stood on, the
   *  seconds of paying left, when the queue was joined, the fixture being looked at from the queue (-1) and the
   *  fixtures in front of the current queue place. */
  qk: number;
  payCell: number;
  payLeft: number;
  qJoined: number;
  /** Seconds this party will wait in a checkout line before leaving without buying. */
  qPatience: number;
  qLook: number;
  qFront: number[];
  /** While browsing: the fixture, whether the stop was planned, and the cell stood on. */
  stopFixture: number;
  stopPlanned: boolean;
  stopCell: number;
  /** Status to return to after an unplanned stop (the walk continues on the same route). */
  resume: 'moving' | 'exiting';
  /** The current walk's goal cell and its distance field, to re-plan after stepping aside to a stop. */
  goal: number;
  goalLB?: Float64Array;
  /** An unplanned stop at the fixture a browsing walk was heading to: the walk ends with it. */
  stopEndsLeg: boolean;
  /** When the shopper last left each fixture's front (for PASS_REENTRY_SEC). */
  leftFront: Map<number, number>;
  /** The walk interrupted by an unplanned stop, resumed afterwards. */
  savedPath: Pt[] | null;
  savedWp: number;
  /** Already tried a detour / scoot for the current hold-up. */
  triedDetour: boolean;
  /** The person being squeezed past: ignored as an obstacle until the walker is clear of them. */
  passing: Agent | null;
  /** Seconds held up by someone in the way; squeezing past until this time. */
  blockedSec: number;
  squeezeUntil: number;
  dwellLeft: number;
  /** Seconds spent in the current stop so far (a crowded stop runs down faster, but never ends before dwellMin). */
  stopT: number;
  /** Fixtures whose front contains the shopper's current cell, and that cell. */
  inFront: number[];
  lastCell: number;
  /** Fixtures already stopped at this trip: no second unplanned stop there. */
  stoppedAt: Set<number>;
  stoppedCats: Set<number>;
  /** Fixtures and categories walked past at least once (counted once per shopper, when they leave). */
  passedFix: Set<number>;
  passedCats: Set<number>;
  stops: number;
  unplanned: number;
  pathM: number;
  stopSec: number;
  resCell: number;
  timedOut: boolean;
  sx: number;
  sy: number;
  shx: number;
  shy: number;
  snapDensity: number;
  snapMoving: boolean;
  /** At the start of the step: not moving (browsing, or a walker paused behind someone). Others treat them as standing. */
  snapStill: boolean;
  /** Party: id (= the leader's id), the leader (null for the leader or someone alone), the leader's companions. */
  gid: number;
  leader: Agent | null;
  members: Agent[];
  /** A companion's place beside or behind the leader (0, 1, 2 ...). */
  slot: number;
  /** A companion standing still near the leader this step. */
  idle: boolean;
  /** When a companion without sight of its place next re-plans a route to the leader. */
  replanAt: number;
}

/** Scenario duration in seconds (the arrival window; the run continues until the store drains). */
export function scenarioDurationSec(s: Scenario): number {
  const h = s.duration.kind === 'custom' || s.duration.kind === 'several' ? s.duration.hours : DURATION_HOURS[s.duration.kind];
  return Math.max(0, h) * 3600;
}

/** Huff draw weight: attraction / max(MIN_DRAW_DISTANCE, distance)^decay; 0 when unreachable or unattractive. */
export const huffWeight = (attraction: number, metres: number, decay: number) =>
  attraction > 0 && Number.isFinite(metres) ? attraction / Math.pow(Math.max(MIN_DRAW_DISTANCE, metres), decay) : 0;

export function createSimulation(input: SimulationInput): Simulation {
  const { floorPlan: fp, categories, scenario: sc } = input;
  const seed = (input.seed ?? sc.seed) >>> 0;
  const separationOn = input.separation ?? true;
  const model = input.model ?? sc.model;
  const gl = withGlobalDefaults(model.global);
  const grid = buildSimGrid(fp, NAV_CELL, AGENT_RADIUS, gl.offPathCost.value);
  const targets = buildTargets(fp, grid, categories);
  if (!targets.entranceCells.length) throw new Error('The plan has no entrance on walkable floor; shoppers cannot spawn.');
  const fx = buildFixtureIndex(fp, grid, categories, targets.entranceCells);
  const fixtures = fx.fixtures;
  const nFix = fixtures.length;
  const nCat = categories.length;

  const demandHours = input.demand?.hours;
  const durationSec = demandHours ? demandHours.length * 3600 : scenarioDurationSec(sc);
  const derived: DerivedMission[] = MISSION_ORDER.map((m) => deriveMission(model, m));
  const mix = effectiveMix(sc);
  const weightBasis: WeightBasis = input.weightBasis ?? 'popularity';
  const weights = runWeights(categories, fp.zones, weightBasis, sc.inputVariant);
  const areas = categoryAreas(categories, fp.zones);
  const dwellScale = input.dwellScale ?? 1;
  const baseline = categories.map((c) => dwellForVariant(c, sc.inputVariant) * dwellScale);
  const catStop = categories.map(stopMultiplier);
  const useAttr = !!sc.useFixtureAttractiveness;
  const fixAttr = fixtures.map((f) => (useAttr ? f.attractiveness : 1));
  /** Shoppers fixture f can hold before this mission's shopper skips it as crowded. */
  // A party needs room for all of its members: its companions count towards the crowd it would join.
  const crowdFull = (a: Agent, f: number) => congested(occ[f] + companionsIn(a), derived[a.mi].tolerance * fixtures[f].crowdScale);
  const companionsIn = (a: Agent) => a.members.reduce((n, m) => n + (m.status !== 'done' && m.leader === a ? 1 : 0), 0);
  const catReachable = fx.byCategory.map((ks) => ks.some((k) => fixtures[k].front.length > 0));
  const dwellMin = Math.max(0, gl.dwellMinSec.value);
  const lnSpread = Math.log(Math.max(1, gl.dwellSpread.value));
  const unplannedDwell = Math.min(1, Math.max(0.05, gl.unplannedDwellFactor.value));
  const crowdCut = Math.min(0.9, Math.max(0, gl.crowdDwellCut.value));
  const checkoutRate = targets.checkouts.length ? Math.min(1, Math.max(0, input.checkoutRate ?? 0)) : 0;

  const arrivalRate = Math.max(0, sc.crowd.arrivalsPerHour) / 3600;

  // Parties. Rates and mixes are in people; a mission whose parties average m people sends parties at 1/m of its
  // people rate. So per hour: party mix ∝ people share / m, and party rate = people rate × Σ(share / m) / Σ share.
  const ALONE = MISSION_ORDER.map(() => [1]);
  const partyOf = (kind: 'weekday' | 'weekend') => {
    const t = input.parties?.[kind];
    return t ? MISSION_ORDER.map((m) => normProbs(t[m])) : ALONE;
  };
  const partyByKind = { weekday: partyOf('weekday'), weekend: partyOf('weekend') };
  const meanSize = (p: number[]) => p.reduce((s, v, i) => s + v * (i + 1), 0) || 1;
  const partyMix = (people: number[], probs: number[][]) => {
    const w = people.map((v, mi) => Math.max(0, v) / meanSize(probs[mi]));
    const tot = people.reduce((s, v) => s + Math.max(0, v), 0);
    return { weights: w, factor: tot > 0 ? w.reduce((s, v) => s + v, 0) / tot : 1 };
  };
  const flatKind = input.dayKind ?? 'weekday';
  const flatParty = partyMix(MISSION_ORDER.map((m) => mix[m]), partyByKind[flatKind]);
  const hourParty = demandHours?.map((h) => partyMix(MISSION_ORDER.map((m) => Math.max(0, h.mix[m] || 0)), partyByKind[h.dayKind ?? 'weekday']));
  const hourKind = (sec: number) => (demandHours ? demandHours[Math.min(demandHours.length - 1, Math.floor(sec / 3600))].dayKind ?? 'weekday' : flatKind);
  const maxConcurrent = Math.max(0, Math.floor(sc.maxConcurrent));
  const arrRng: Rng = mulberry32(streamSeed(seed, STREAM_ARRIVALS));
  const rng: Rng = mulberry32(streamSeed(seed, STREAM_BEHAVIOUR));
  // Checkout patience has its own stream, so drawing it leaves every other random choice as it was.
  const patRng: Rng = mulberry32(streamSeed(seed, STREAM_PATIENCE));

  // Density grid (1 m²) for the congestion metric and separation lookups, rebuilt at the start of each step.
  const dCols = Math.ceil(fp.widthM / DENSITY_CELL);
  const dRows = Math.ceil(fp.depthM / DENSITY_CELL);
  const density = new Uint16Array(Math.max(1, dCols * dRows));
  const buckets: Agent[][] = Array.from({ length: Math.max(1, dCols * dRows) }, () => []);
  const usedBuckets: number[] = [];
  const densityCell = (x: number, y: number) =>
    Math.min(dRows - 1, Math.max(0, Math.floor(y / DENSITY_CELL))) * dCols + Math.min(dCols - 1, Math.max(0, Math.floor(x / DENSITY_CELL)));

  // Per-fixture state and output.
  const occ = new Int32Array(nFix);
  // Checkout queues, one per counter, front first; and what they did (parties served, waits, longest line).
  const nTill = targets.checkouts.length;
  const queues: Agent[][] = targets.checkouts.map(() => []);
  const qPeak = new Float64Array(nTill);
  const qServed = new Float64Array(nTill);
  const qWaitSum = new Float64Array(nTill);
  let qWaitMax = 0;
  const standing = new Set<number>(); // cells where someone is stopped (planned stops avoid them)
  const fPasses = new Float64Array(nFix);
  const fPlanned = new Float64Array(nFix);
  const fUnplanned = new Float64Array(nFix);
  const fSkips = new Float64Array(nFix);
  const fDwell = new Float64Array(nFix);
  const fPeak = new Float64Array(nFix);
  const catDraws = new Float64Array(nCat);
  const catReach = new Float64Array(nCat);
  // Distinct shoppers who walked past each fixture / category, and the per-mission split of everything (mission-major).
  const nMis = MISSION_ORDER.length;
  const fShoppers = new Float64Array(nFix);
  const catPassed = new Float64Array(nCat);
  const mfPasses = new Float64Array(nMis * nFix);
  const mfPlanned = new Float64Array(nMis * nFix);
  const mfUnplanned = new Float64Array(nMis * nFix);
  const mfShoppers = new Float64Array(nMis * nFix);
  const mfSkips = new Float64Array(nMis * nFix);
  const mcPassed = new Float64Array(nMis * nCat);
  const mcStopped = new Float64Array(nMis * nCat);

  // Result grids.
  const rCols = Math.ceil(fp.widthM / RESULT_CELL);
  const rRows = Math.ceil(fp.depthM / RESULT_CELL);
  const footfall = new Float64Array(rCols * rRows);
  const dwellGrid = new Float64Array(rCols * rRows);
  const congGrid = new Float64Array(rCols * rRows);
  const resultCell = (x: number, y: number) =>
    Math.min(rRows - 1, Math.max(0, Math.floor(y / RESULT_CELL))) * rCols + Math.min(rCols - 1, Math.max(0, Math.floor(x / RESULT_CELL)));


  const counts: SimulationCounts = {
    arrived: 0, parties: 0, checkouts: 0, entered: 0, balked: 0, finished: 0, inStore: 0, waiting: 0, routeFailures: 0, passes: 0, plannedStops: 0, unplannedStops: 0, congestionSkips: 0, timeouts: 0, stuck: 0,
  };
  const perMission = MISSION_ORDER.map(() => ({ arrived: 0, entered: 0, balked: 0, finished: 0, timeouts: 0, timeInStoreSum: 0, stops: 0, unplanned: 0, pathSum: 0 }));
  let pathSum = 0;
  let stopSum = 0;
  let stopsSum = 0;
  let unplannedSum = 0;
  let leftCount = 0;
  let peakConcurrent = 0;
  // Visitors over time, sampled every stepSec through the arrival window (at most about 240 points; whole minutes).
  const timelineStep = Math.max(60, Math.ceil(durationSec / 240 / 60) * 60);
  const tlArrived: number[] = [0];
  const tlEntered: number[] = [0];
  const tlInStore: number[] = [0];

  let t = 0;
  let nextId = 0;
  /**
   * Next arrival after `from` when demand varies by hour: piecewise-constant Poisson rates. If the exponential draw
   * runs past the end of the hour, restart from the hour boundary at the next hour's rate (valid because the
   * exponential is memoryless). All draws come from the arrivals stream, so demand stays matched across layouts.
   */
  const nextDemandArrival = (from: number): number => {
    let at = from;
    for (;;) {
      const h = Math.floor(at / 3600);
      if (!demandHours || h >= demandHours.length) return Infinity;
      const rate = (Math.max(0, demandHours[h].rate) / 3600) * hourParty![h].factor; // parties per second
      const end = (h + 1) * 3600;
      if (rate > 0) {
        const next = at + exponential(arrRng, 1 / rate);
        if (next < end) return next;
      }
      at = end;
    }
  };
  const partyRate = arrivalRate * flatParty.factor;
  let nextArrival = demandHours ? nextDemandArrival(0) : partyRate > 0 ? exponential(arrRng, 1 / partyRate) : Infinity;
  let agents: Agent[] = [];
  const arrivalLog: ArrivalRecord[] = [];
  /** Door for a uniform draw u: entrances sorted by id, each taking a share of [0, 1) proportional to its width. */
  const totalWidth = targets.entranceWidths.reduce((s, w) => s + w, 0);
  const doorFor = (u: number) => {
    let acc = 0;
    for (let k = 0; k < targets.entranceWidths.length; k++) {
      acc += targets.entranceWidths[k] / totalWidth;
      if (u < acc) return k;
    }
    return targets.entranceWidths.length - 1;
  };
  const queue: Agent[] = [];
  let finishedFlag = false;

  const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;
  /** Distance from point p to segment ab. */
  const segPointDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
    const vx = bx - ax, vy = by - ay;
    const l2 = vx * vx + vy * vy;
    const k = l2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2)) : 0;
    return Math.hypot(px - (ax + k * vx), py - (ay + k * vy));
  };

  /**
   * Intended dwell per stop = max(dwellMin, baseline(category) × dwellMultiplier(mission) × (planned ? 1 : unplannedDwell) × R),
   * R log-uniform on [1/s, s]. An unplanned stop (caught the eye in passing) is a shorter look than a planned one.
   */
  function drawDwell(a: Agent, ci: number, planned: boolean): number {
    const r = Math.exp(lnSpread * (2 * rng() - 1));
    return Math.max(dwellMin, baseline[ci] * derived[a.mi].dwellMultiplier * (planned ? 1 : unplannedDwell) * r);
  }

  /**
   * How fast a stop's intended dwell runs down this tick: 1 when the shopper is alone at the fixture, rising with the
   * others stopped there, so that at the shopper's crowd tolerance the stay lasts (1 − crowdCut) as long. Crowded
   * shoppers cut their browsing short (Harrell et al. 1980; Eroglu & Machleit 1990).
   */
  function dwellRate(a: Agent): number {
    if (!(crowdCut > 0)) return 1;
    const f = a.stopFixture;
    const cap = Math.max(1, derived[a.mi].tolerance * fixtures[f].crowdScale - 1);
    const mates = a.members.reduce((n, m) => n + (m.stopFixture === f ? 1 : 0), 0); // one's own party is not a crowd
    const level = Math.min(1, Math.max(0, occ[f] - 1 - mates) / cap);
    return 1 / (1 - crowdCut * level);
  }

  /** Huff draw over categories from a cell. `exclude` = categories not allowed. -1 if none can be drawn. */
  function drawCategory(cell: number, decay: number, exclude?: (ci: number) => boolean): number {
    const w = new Array<number>(nCat);
    for (let ci = 0; ci < nCat; ci++) w[ci] = catReachable[ci] && !exclude?.(ci) ? huffWeight(weights[ci], fx.categoryMetres[ci][cell], decay) : 0;
    return pickWeighted(rng, w);
  }

  /** Which fixture of category ci: Huff over its reachable fixtures (attraction = observed multiplier, or 1). */
  function drawFixture(ci: number, cell: number, decay: number): number {
    const ks = fx.byCategory[ci];
    const k = pickWeighted(rng, ks.map((f) => (fixtures[f].front.length ? huffWeight(fixAttr[f], fixtures[f].metres[cell], decay) : 0)));
    return k < 0 ? -1 : ks[k];
  }

  /** Spots claimed by shoppers walking to them (cell → how many). */
  const claimed = new Map<number, number>();
  const claimSpot = (a: Agent, cell: number) => {
    releaseClaim(a);
    a.claim = cell;
    claimed.set(cell, (claimed.get(cell) ?? 0) + 1);
  };
  function releaseClaim(a: Agent) {
    if (a.claim < 0) return;
    const n = (claimed.get(a.claim) ?? 1) - 1;
    if (n > 0) claimed.set(a.claim, n);
    else claimed.delete(a.claim);
    a.claim = -1;
  }

  /** People standing at, or walking to, spots within SPOT_SPACING of `cell` (not counting `a` themselves). */
  function spotCrowd(a: Agent, cell: number): number {
    const p = cellCentre(grid, cell);
    const rc = Math.ceil(SPOT_SPACING / grid.cell);
    const c0 = Math.floor(p.x / grid.cell), r0 = Math.floor(p.y / grid.cell);
    let n = 0;
    for (let rr = r0 - rc; rr <= r0 + rc; rr++)
      for (let cc = c0 - rc; cc <= c0 + rc; cc++) {
        if (rr < 0 || cc < 0 || rr >= grid.rows || cc >= grid.cols) continue;
        const k = rr * grid.cols + cc;
        if (dist2((cc + 0.5) * grid.cell, (rr + 0.5) * grid.cell, p.x, p.y) > SPOT_SPACING * SPOT_SPACING) continue;
        if (standing.has(k) && k !== a.stopCell) n++;
        n += (claimed.get(k) ?? 0) - (k === a.claim ? 1 : 0);
      }
    return n;
  }

  /** How good a spot is (lower is better): its distance, plus a penalty for each stranger near it, plus a little jitter. */
  const spotScore = (a: Agent, cell: number, d: number) => d + SPOT_CROWD_PENALTY * spotCrowd(a, cell) + SPOT_JITTER * rng();

  /**
   * Where to stand for a planned stop at fixture f. What the shopper came for sits somewhere along the fixture's faces
   * (a spot drawn at random, so stops spread along the shelves instead of bunching at the end nearest the shopper);
   * they take the free spot nearest it, preferring ones with nobody close by (any spot if all are taken).
   */
  function chooseSpot(a: Agent, f: number): number {
    const spots = fixtures[f].spots;
    if (!spots.length) return -1;
    const item = cellCentre(grid, spots[Math.floor(rng() * spots.length)]);
    let best = -1;
    let bestS = Infinity;
    let any = -1;
    let anyD = Infinity;
    for (const cell of spots) {
      const p = cellCentre(grid, cell);
      const d = Math.sqrt(dist2(p.x, p.y, item.x, item.y));
      if (d < anyD) {
        any = cell;
        anyD = d;
      }
      if (standing.has(cell) || (claimed.get(cell) ?? 0) > (cell === a.claim ? 1 : 0)) continue;
      const sc = spotScore(a, cell, d);
      if (sc < bestS) {
        best = cell;
        bestS = sc;
      }
    }
    return best >= 0 ? best : any;
  }

  function goTo(a: Agent, goal: number, lowerBound?: Float64Array): boolean {
    const route = planRoute(grid, { x: a.x, y: a.y }, goal, lowerBound);
    if (!route) return false;
    a.path = route;
    a.wp = 0;
    a.goal = goal;
    a.goalLB = lowerBound;
    return true;
  }

  /** A free standing spot of fixture f within `reach` metres, in sight and clear of everyone, preferring ones with
   *  nobody close by; -1 if none. */
  function freeSpotNear(a: Agent, f: number, reach = SPOT_REACH): number {
    let best = -1;
    let bestS = Infinity;
    for (const cell of fixtures[f].spots) {
      if (standing.has(cell)) continue;
      const p = cellCentre(grid, cell);
      const d2 = dist2(p.x, p.y, a.x, a.y);
      if (d2 > reach * reach || !lineOfSight(grid, { x: a.x, y: a.y }, p) || someoneWithin(a, p.x, p.y, BODY_GAP)) continue;
      const sc = spotScore(a, cell, Math.sqrt(d2));
      if (sc < bestS) {
        best = cell;
        bestS = sc;
      }
    }
    return best;
  }

  /** Anyone else (start-of-step positions) within r of (x, y). */
  function someoneWithin(a: Agent, x: number, y: number, r: number): boolean {
    const dc0 = Math.min(dCols - 1, Math.max(0, Math.floor(x / DENSITY_CELL)));
    const dr0 = Math.min(dRows - 1, Math.max(0, Math.floor(y / DENSITY_CELL)));
    for (let rr = Math.max(0, dr0 - 1); rr <= Math.min(dRows - 1, dr0 + 1); rr++)
      for (let cc = Math.max(0, dc0 - 1); cc <= Math.min(dCols - 1, dc0 + 1); cc++)
        for (const b of buckets[rr * dCols + cc]) if (b !== a && b.gid !== a.gid && dist2(b.sx, b.sy, x, y) < r * r) return true;
    // Spots taken earlier in this same step are not in the snapshot yet: check the standing cells too, or two shoppers
    // starting a stop in the same step can stop on top of each other.
    const rc = Math.ceil(r / grid.cell);
    const c0 = Math.floor(x / grid.cell), r0 = Math.floor(y / grid.cell);
    for (let rr = r0 - rc; rr <= r0 + rc; rr++)
      for (let cc = c0 - rc; cc <= c0 + rc; cc++) {
        if (rr < 0 || cc < 0 || rr >= grid.rows || cc >= grid.cols) continue;
        const cell = rr * grid.cols + cc;
        if (cell === a.stopCell || !standing.has(cell)) continue;
        if (dist2((cc + 0.5) * grid.cell, (rr + 0.5) * grid.cell, x, y) < r * r) return true;
      }
    return false;
  }

  /** Would stepping to (x, y) bring a walker closer than BODY_GAP to someone standing still (and closer than now)? */
  function inTheWay(a: Agent, x: number, y: number): Agent | null {
    if (t < a.squeezeUntil) return null;
    const dc0 = Math.min(dCols - 1, Math.max(0, Math.floor(x / DENSITY_CELL)));
    const dr0 = Math.min(dRows - 1, Math.max(0, Math.floor(y / DENSITY_CELL)));
    const g2 = BODY_GAP * BODY_GAP;
    for (let rr = Math.max(0, dr0 - 1); rr <= Math.min(dRows - 1, dr0 + 1); rr++)
      for (let cc = Math.max(0, dc0 - 1); cc <= Math.min(dCols - 1, dc0 + 1); cc++)
        for (const b of buckets[rr * dCols + cc]) {
          if (b === a || b === a.passing || b.gid === a.gid || !b.snapStill) continue; // people standing still (browsing, or paused) block; walkers are kept apart by separation
          const dNew = dist2(b.sx, b.sy, x, y);
          if (dNew < g2 && dNew < dist2(b.sx, b.sy, a.x, a.y) - 1e-9) return b;
        }
    return null;
  }

  // One reusable copy of the walking grid for detours (its A* buffers are kept with it).
  const detourGrid: SimGrid = { ...grid, blocked: new Uint8Array(grid.blocked) };

  /** Another way to the walker's goal round everyone standing still (a longer route is fine). True if taken. */
  function detour(a: Agent): boolean {
    if (a.goal < 0) return false;
    const blk = detourGrid.blocked;
    blk.set(grid.blocked);
    const rc = Math.ceil(BODY_GAP / grid.cell);
    for (const b of agents) {
      if (b === a || b.gid === a.gid || !b.snapStill || b.snapDensity < 0) continue;
      const bc = Math.floor(b.sx / grid.cell), br = Math.floor(b.sy / grid.cell);
      for (let r = br - rc; r <= br + rc; r++)
        for (let c = bc - rc; c <= bc + rc; c++) {
          if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) continue;
          const cx = (c + 0.5) * grid.cell, cy = (r + 0.5) * grid.cell;
          if (dist2(cx, cy, b.sx, b.sy) < BODY_GAP * BODY_GAP) blk[r * grid.cols + c] = 1;
        }
    }
    // The walker's own cell and the goal cell (their spot or the exit) stay open.
    blk[cellAt(grid, a.x, a.y)] = 0;
    blk[a.goal] = 0;
    const route = planRoute(detourGrid, { x: a.x, y: a.y }, a.goal, a.goalLB);
    if (!route) return false;
    const len = (pts: Pt[]) => pts.reduce((m, q, i) => m + (i ? Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) : Math.hypot(q.x - a.x, q.y - a.y)), 0);
    const remaining = len(a.path.slice(a.wp));
    if (len(route) > remaining * DETOUR_MAX_FACTOR + DETOUR_MAX_EXTRA_M) return false;
    a.path = route;
    a.wp = 0;
    return true;
  }

  /** The person browsing in the way steps to another free spot of their fixture, away from the walker's line.
   *  Their stop and its remaining time carry on. True if they moved. */
  function scoot(b: Agent, a: Agent, wx: number, wy: number): boolean {
    if (b.status !== 'browsing' || b.stopFixture < 0) return false;
    let best = -1;
    let bestScore = -Infinity;
    for (const cell of fixtures[b.stopFixture].spots) {
      if (standing.has(cell)) continue;
      const p = cellCentre(grid, cell);
      if (dist2(p.x, p.y, b.x, b.y) > SPOT_REACH * SPOT_REACH || !lineOfSight(grid, { x: b.x, y: b.y }, p) || someoneWithin(b, p.x, p.y, BODY_GAP)) continue;
      const clear = segPointDist(p.x, p.y, a.x, a.y, wx, wy); // distance from the walker's way ahead
      if (clear < BODY_GAP + 0.1) continue;
      if (clear > bestScore) { bestScore = clear; best = cell; }
    }
    if (best < 0) return false;
    standing.delete(b.stopCell);
    b.stopCell = best;
    standing.add(best);
    b.status = 'approaching'; // a short step; the dwell carries on once there
    b.path = [cellCentre(grid, best)];
    b.wp = 0;
    return true;
  }

  function leave(a: Agent, how: 'finished' | 'stuck') {
    endStopState(a);
    a.status = 'done';
    // The leader is out: companions still inside walk out by themselves (they are a step or two behind).
    for (const m of a.members) {
      if (m.leader !== a || m.status === 'done' || m.status === 'waiting') continue;
      m.leader = null;
      startExit(m);
    }
    counts.inStore--;
    counts[how]++;
    const pm = perMission[a.mi];
    if (how === 'finished') {
      pm.finished++;
      pm.timeInStoreSum += t + DT - a.enteredSec;
    }
    pm.stops += a.stops;
    pm.unplanned += a.unplanned;
    pm.pathSum += a.pathM;
    leftCount++;
    pathSum += a.pathM;
    stopSum += a.stopSec;
    stopsSum += a.stops;
    unplannedSum += a.unplanned;
    for (const ci of a.stoppedCats) {
      catReach[ci]++;
      mcStopped[a.mi * nCat + ci]++;
    }
    for (const f of a.passedFix) {
      fShoppers[f]++;
      mfShoppers[a.mi * nFix + f]++;
    }
    for (const ci of a.passedCats) {
      catPassed[ci]++;
      mcPassed[a.mi * nCat + ci]++;
    }
  }

  /** Head for the cheapest exit (a random cell across its width); own entrance if no exit is reachable. */
  function startExit(a: Agent) {
    endStopState(a);
    a.fixture = -1;
    a.targetCat = -1;
    a.leg = 'exit';
    a.tasks.length = 0;
    const cell = cellAt(grid, a.x, a.y);
    const ranked = targets.exits.filter((o) => Number.isFinite(o.field[cell])).sort((p, q) => p.field[cell] - q.field[cell]);
    for (const o of ranked) {
      if (goTo(a, o.cells[Math.floor(rng() * o.cells.length)], o.field) || goTo(a, o.cells[0], o.field)) {
        a.status = 'exiting';
        return;
      }
    }
    if (goTo(a, a.spawn)) {
      a.status = 'exiting';
      return;
    }
    leave(a, 'stuck');
  }

  /** Start the next task of the trip: walk to a planned target (nearest remaining first) or a browsing leg, else exit. */
  function nextTask(a: Agent) {
    endStopState(a);
    const d = derived[a.mi];
    while (a.tasks.length) {
      const task = a.tasks.shift()!;
      const cell = cellAt(grid, a.x, a.y);
      let ci: number;
      if (task === 'target') {
        if (!a.targetCats.length) continue;
        let k = 0;
        for (let j = 1; j < a.targetCats.length; j++) if (fx.categoryMetres[a.targetCats[j]][cell] < fx.categoryMetres[a.targetCats[k]][cell]) k = j;
        ci = a.targetCats.splice(k, 1)[0];
      } else {
        ci = drawCategory(cell, d.decay);
        if (ci < 0) continue;
      }
      const f = drawFixture(ci, cell, d.decay);
      const spot = f >= 0 ? chooseSpot(a, f) : -1;
      if (spot < 0 || !goTo(a, spot, fixtures[f].cost)) {
        counts.routeFailures++;
        continue;
      }
      if (task === 'target') claimSpot(a, spot); // others then spread out along the fixture
      a.fixture = f;
      a.targetCat = task === 'target' ? ci : -1;
      a.leg = task;
      a.status = 'moving';
      return;
    }
    if (!toCheckout(a)) startExit(a);
  }

  /**
   * Trip done: a party that buys walks to the checkout counter with the cheapest route, to a free place in front of it
   * (others spread along the counter), before heading out. Returns false when it does not buy or no counter is reachable.
   */
  function toCheckout(a: Agent): boolean {
    if (!a.buys || a.paid || a.leader || a.timedOut) return false;
    const cell = cellAt(grid, a.x, a.y);
    // The counter with the shortest expected time: the walk there plus about a pay time per party already queueing.
    const ranked = targets.checkouts
      .map((o, k) => ({ o, k, s: o.field[cell] / Math.max(0.1, a.speed) + queues[k].length * PAY_TYPICAL_SEC }))
      .filter((c) => Number.isFinite(c.s) && c.o.queue.length)
      .sort((p, q) => p.s - q.s || p.k - q.k);
    // A line that looks longer than they will wait: they leave without buying (and are counted as having given up).
    a.qPatience = QUEUE_PATIENCE_MIN_SEC * Math.exp(patRng() * Math.log(QUEUE_PATIENCE_MAX_SEC / QUEUE_PATIENCE_MIN_SEC));
    if (ranked.length && Math.min(...ranked.map((c) => queues[c.k].length)) * PAY_TYPICAL_SEC > a.qPatience) {
      counts.checkoutGaveUp = (counts.checkoutGaveUp ?? 0) + 1 + companionsIn(a);
      return false;
    }
    for (const { o, k } of ranked) {
      // Head for the end of the line as it is now (the line may grow meanwhile: they join wherever it ends).
      const end = o.queue[Math.min(queues[k].length, o.queue.length - 1)];
      if (!goTo(a, cellAt(grid, end.x, end.y))) continue;
      a.qk = k;
      a.fixture = -1;
      a.targetCat = -1;
      a.leg = 'checkout';
      a.status = 'moving';
      return true;
    }
    return false;
  }

  /** At the end of the line: join the queue (the whole party is counted as having gone to a checkout). */
  function joinQueue(a: Agent) {
    queues[a.qk].push(a);
    a.status = 'queueing';
    a.qJoined = t;
    a.path = [];
    a.wp = 0;
    counts.checkouts = (counts.checkouts ?? 0) + 1 + companionsIn(a);
    if (queues[a.qk].length > qPeak[a.qk]) qPeak[a.qk] = queues[a.qk].length;
  }

  /** Stand on `cell` (a queue place): it counts as taken, so browsers and other queuers keep off it. */
  function holdCell(a: Agent, cell: number) {
    if (a.payCell === cell) return;
    if (a.payCell >= 0) standing.delete(a.payCell);
    a.payCell = cell;
    standing.add(cell);
  }

  /**
   * Reached a new place in the queue: walking up beside a fixture is a pass, with the usual chance of a look. A look is
   * an unplanned stop made without leaving the line; it lasts while they stand there (the time counts as dwell).
   */
  function queueArrive(a: Agent, cell: number) {
    a.qLook = -1;
    const now: number[] = [];
    for (let k = fx.frontStart[cell]; k < fx.frontStart[cell + 1]; k++) now.push(fx.frontList[k]);
    for (const f of now) {
      if (a.qFront.includes(f)) continue;
      fPasses[f]++;
      mfPasses[a.mi * nFix + f]++;
      a.passedFix.add(f);
      a.passedCats.add(fixtures[f].ci);
      counts.passes++;
      if (a.qLook >= 0 || a.stoppedAt.has(f)) continue;
      const p = Math.min(1, derived[a.mi].stopChance * catStop[fixtures[f].ci] * fixAttr[f]);
      if (!(p > 0) || rng() >= p) continue;
      a.qLook = f;
      a.stoppedAt.add(f);
      a.stoppedCats.add(fixtures[f].ci);
      a.stops++;
      a.unplanned++;
      fUnplanned[f]++;
      mfUnplanned[a.mi * nFix + f]++;
      counts.unplannedStops++;
    }
    a.qFront = now;
  }

  /** A queueing shopper's step: move up to their place in the line, look at what is beside them, pay at the front. */
  function queueStep(a: Agent) {
    // Waited longer than they will: out of the line and out of the store, without buying.
    if (t - a.qJoined > a.qPatience) {
      counts.checkoutGaveUp = (counts.checkoutGaveUp ?? 0) + 1 + companionsIn(a);
      startExit(a);
      return;
    }
    const line = targets.checkouts[a.qk].queue;
    const i = queues[a.qk].indexOf(a);
    if (i >= line.length) {
      // Past the end of the line (the counter is overwhelmed): wait on free floor near its end until a place frees up.
      if (a.payCell < 0) {
        const c = freeCellNear(targets.checkouts[a.qk].queueCells[line.length - 1]);
        if (c >= 0) {
          const p = cellCentre(grid, c);
          if (lineOfSight(grid, { x: a.x, y: a.y }, p)) {
            a.x = p.x;
            a.y = p.y;
          }
          holdCell(a, c);
        }
      }
      return;
    }
    const spot = line[i];
    if (Math.hypot(spot.x - a.x, spot.y - a.y) > 0.05) {
      a.qLook = -1; // moving up: the look ends
      const last = a.path[a.path.length - 1];
      if (a.wp >= a.path.length || !last || last.x !== spot.x || last.y !== spot.y) {
        // Straight up the line when in sight (the usual case); round whatever is in the way otherwise.
        if (lineOfSight(grid, { x: a.x, y: a.y }, spot)) {
          a.path = [spot];
          a.wp = 0;
        } else if (goTo(a, cellAt(grid, spot.x, spot.y))) a.path.push(spot);
      }
      move(a, a.speed * DT);
      if (a.wp < a.path.length) return;
      const cell = cellAt(grid, a.x, a.y);
      holdCell(a, cell);
      queueArrive(a, cell);
    } else if (a.payCell < 0) {
      const cell = cellAt(grid, a.x, a.y);
      holdCell(a, cell);
      queueArrive(a, cell);
    }
    if (i === 0) {
      // At the front: pay (one party at a time per counter).
      a.qLook = -1;
      a.status = 'paying';
      a.payLeft = PAY_MIN_SEC * Math.exp(rng() * Math.log(PAY_MAX_SEC / PAY_MIN_SEC));
      const w = t - a.qJoined;
      qWaitSum[a.qk] += w;
      qServed[a.qk]++;
      if (w > qWaitMax) qWaitMax = w;
      return;
    }
    if (a.qLook >= 0) {
      fDwell[a.qLook] += DT;
      dwellGrid[resultCell(a.x, a.y)] += DT; // a look from the queue is browsing: on the dwell map where they stand
      a.stopSec += DT;
    }
  }

  /** The nearest walkable cell to `from` (breadth-first, up to 4 m) that nobody stands on and is clear of everyone. */
  function freeCellNear(from: number): number {
    const seen = new Set([from]);
    let ring = [from];
    const lim = Math.ceil(4 / grid.cell);
    for (let d = 0; d <= lim && ring.length; d++) {
      const next: number[] = [];
      for (const c of ring) {
        const p = cellCentre(grid, c);
        if (!grid.blocked[c] && !standing.has(c) && ![...standing].some((s) => dist2(cellCentre(grid, s).x, cellCentre(grid, s).y, p.x, p.y) < BODY_GAP * BODY_GAP)) return c;
        const cc = c % grid.cols, rr = (c - cc) / grid.cols;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nc = cc + dc, nr = rr + dr;
          if (nc < 0 || nr < 0 || nc >= grid.cols || nr >= grid.rows) continue;
          const k = nr * grid.cols + nc;
          if (seen.has(k) || grid.blocked[k]) continue;
          seen.add(k);
          next.push(k);
        }
      }
      ring = next;
    }
    return -1;
  }

  /** Out of the queue (paid, or sent out by the time limit): the line moves up. */
  function leaveQueue(a: Agent) {
    if (a.qk < 0) return;
    const q = queues[a.qk];
    const i = q.indexOf(a);
    if (i < 0) return; // still walking to the counter (an unplanned stop on the way ends here): keep the chosen counter
    q.splice(i, 1);
    a.qk = -1;
    a.qLook = -1;
    a.qFront = [];
  }

  /** Begin a stop at fixture f, standing on `cell` (default: where the shopper is). */
  function startStop(a: Agent, f: number, planned: boolean, cell = cellAt(grid, a.x, a.y)) {
    releaseClaim(a); // now standing
    const ci = fixtures[f].ci;
    a.status = 'browsing';
    a.stopFixture = f;
    a.stopPlanned = planned;
    a.stopCell = cell;
    standing.add(a.stopCell);
    a.dwellLeft = drawDwell(a, ci, planned);
    a.stopT = 0;
    occ[f]++;
    if (occ[f] > fPeak[f]) fPeak[f] = occ[f];
    a.stoppedAt.add(f);
    a.stoppedCats.add(ci);
    a.stops++;
    if (planned) {
      fPlanned[f]++;
      mfPlanned[a.mi * nFix + f]++;
      counts.plannedStops++;
    } else {
      a.unplanned++;
      fUnplanned[f]++;
      mfUnplanned[a.mi * nFix + f]++;
      counts.unplannedStops++;
    }
    for (const m of a.members) if (m.leader === a && m.status === 'following') companionStop(m, f, planned);
  }

  /** The leader stopped at f: a companion takes a free spot there and browses until the leader moves on. */
  function companionStop(m: Agent, f: number, planned: boolean) {
    let spot = -1;
    let bestD = COMPANION_SPOT_REACH * COMPANION_SPOT_REACH;
    for (const cell of fixtures[f].spots) {
      if (standing.has(cell)) continue;
      const p = cellCentre(grid, cell);
      const d = dist2(p.x, p.y, m.x, m.y);
      if (d > bestD || !lineOfSight(grid, { x: m.x, y: m.y }, p) || someoneWithin(m, p.x, p.y, BODY_GAP)) continue;
      spot = cell;
      bestD = d;
    }
    if (spot < 0) return; // no room: stands with the party instead
    const ci = fixtures[f].ci;
    m.stopFixture = f;
    m.stopPlanned = planned;
    m.stopCell = spot;
    standing.add(spot);
    m.dwellLeft = Infinity; // ends with the leader's stop
    m.stopT = 0;
    occ[f]++;
    if (occ[f] > fPeak[f]) fPeak[f] = occ[f];
    m.stoppedAt.add(f);
    m.stoppedCats.add(ci);
    m.stops++;
    if (planned) {
      fPlanned[f]++;
      mfPlanned[m.mi * nFix + f]++;
      counts.plannedStops++;
    } else {
      m.unplanned++;
      fUnplanned[f]++;
      mfUnplanned[m.mi * nFix + f]++;
      counts.unplannedStops++;
    }
    m.status = 'approaching';
    m.savedPath = null;
    m.path = [cellCentre(grid, spot)];
    m.wp = 0;
  }

  /** Clear a stop's bookkeeping (occupancy, standing cell). Safe to call when not stopped. A leader's stop ending
   *  ends its companions' stops too: they follow on. Also drops any spot the shopper was walking to. */
  function endStopState(a: Agent) {
    releaseClaim(a);
    leaveQueue(a);
    if (a.payCell >= 0) {
      standing.delete(a.payCell);
      a.payCell = -1;
    }
    for (const m of a.members) {
      if (m.leader !== a || m.stopFixture < 0) continue;
      endStopState(m);
      m.status = 'following';
      m.path = [];
      m.wp = 0;
    }
    if (a.stopFixture < 0) return;
    occ[a.stopFixture]--;
    standing.delete(a.stopCell);
    a.stopFixture = -1;
    a.stopCell = -1;
  }

  /**
   * A pass: the shopper walked into fixture f's front. One roll for an unplanned stop, unless f is their planned target
   * (they stop there anyway), they already stopped there this trip, or they have timed out. The fixture at the end of a
   * browsing leg does get a roll: that is how a leg turns into a stop. If the roll succeeds but f already holds the
   * shopper's crowd tolerance, the stop is skipped and counted. Returns true when a stop starts.
   */
  function onPass(a: Agent, f: number): boolean {
    if (a.status === 'approaching' || a.status === 'queueing') return false; // stepping onto a stop spot or moving up a queue is not walking past (queue places are handled by queueArrive)
    fPasses[f]++;
    mfPasses[a.mi * nFix + f]++;
    a.passedFix.add(f);
    a.passedCats.add(fixtures[f].ci);
    counts.passes++;
    if (a.leader || a.timedOut || (a.leg === 'target' && f === a.fixture) || a.stoppedAt.has(f)) return false; // the leader decides for the party
    const pStop = Math.min(1, derived[a.mi].stopChance * catStop[fixtures[f].ci] * fixAttr[f]);
    if (!(pStop > 0) || rng() >= pStop) return false;
    if (crowdFull(a, f)) {
      fSkips[f]++;
      mfSkips[a.mi * nFix + f]++;
      counts.congestionSkips++;
      return false;
    }
    a.resume = a.status === 'exiting' ? 'exiting' : 'moving';
    a.stopEndsLeg = a.leg === 'leg' && f === a.fixture;
    // Stand on a free spot of the fixture, as a planned stop does, instead of on top of whoever is already there.
    const here = cellAt(grid, a.x, a.y);
    const taken = standing.has(here) || someoneWithin(a, a.x, a.y, BODY_GAP);
    const offFace = !fixtures[f].face.has(here); // at an end or corner: step to a face first
    const spot = taken ? freeSpotNear(a, f) : offFace ? freeSpotNear(a, f, FACE_STEP_REACH) : -1;
    if (taken && spot < 0) {
      // Nowhere free to stand at this fixture: too crowded to browse, so the stop is skipped (a congestion skip).
      fSkips[f]++;
      mfSkips[a.mi * nFix + f]++;
      counts.congestionSkips++;
      return false;
    }
    startStop(a, f, false, spot >= 0 ? spot : here);
    if (spot >= 0) {
      a.savedPath = a.path;
      a.savedWp = a.wp;
      a.status = 'approaching';
      a.path = [cellCentre(grid, spot)];
      a.wp = 0;
    }
    return true;
  }

  /** Update the shopper's front set at a new cell and process passes. Returns true if an unplanned stop started. */
  function enterCell(a: Agent, cell: number): boolean {
    if (cell === a.lastCell) return false;
    a.lastCell = cell;
    const k0 = fx.frontStart[cell];
    const k1 = fx.frontStart[cell + 1];
    const now: number[] = [];
    for (let k = k0; k < k1; k++) now.push(fx.frontList[k]);
    const before = a.inFront;
    a.inFront = now;
    for (const f of before) if (!now.includes(f)) a.leftFront.set(f, t);
    for (const f of now) {
      if (before.includes(f)) continue;
      const left = a.leftFront.get(f);
      if (left !== undefined && t - left < PASS_REENTRY_SEC) continue; // the same pass, nudged out and back in
      if (onPass(a, f)) return true;
    }
    return false;
  }

  function markFootfall(a: Agent, x: number, y: number) {
    const rc = resultCell(x, y);
    if (rc !== a.resCell) {
      footfall[rc]++;
      a.resCell = rc;
    }
  }

  /**
   * Walk along the waypoints for `budget` metres, sampled every half cell so no front cell is skipped. Stops early
   * where an unplanned stop starts. Returns true on reaching the last waypoint.
   */
  function move(a: Agent, budget: number): boolean {
    const sample = NAV_CELL / 2;
    const yielding = separationOn && a.status !== 'approaching'; // personal space (off only in comparison tests); a short step onto a spot does not wait
    while (budget > 1e-9 && a.wp < a.path.length) {
      const w = a.path[a.wp];
      const dx = w.x - a.x;
      const dy = w.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-9) {
        a.hx = dx / d;
        a.hy = dy / d;
      }
      const go = Math.min(d, budget);
      const n = Math.max(1, Math.ceil(go / sample));
      const x0 = a.x;
      const y0 = a.y;
      for (let i = 1; i <= n; i++) {
        const s = (go * i) / n;
        const nx = d > 1e-9 ? x0 + (dx / d) * s : w.x;
        const ny = d > 1e-9 ? y0 + (dy / d) * s : w.y;
        // Arriving at the end of the route (one's own spot) never waits: the last BODY_GAP + 0.3 m are walked straight.
        const last = a.path[a.path.length - 1];
        const arriving = a.wp === a.path.length - 1 && Math.hypot(last.x - nx, last.y - ny) < BODY_GAP + 0.3;
        const blocker = yielding && !arriving ? inTheWay(a, nx, ny) : null;
        if (blocker) {
          // Someone stands in the way: step round them (keep left first), if there is clear floor that still sees the
          // next waypoint; otherwise wait (separation steers too), and after PATIENCE_SEC squeeze past.
          if (d > 1e-9) {
            const ux = dx / d, uy = dy / d;
            const ahead = Math.min(go, sample * 2);
            for (const off of SIDESTEPS) {
              // left of heading (ux, uy) in a y-down plan is (uy, -ux)
              const sx = a.x + uy * off + ux * ahead, sy = a.y - ux * off + uy * ahead;
              if (walkableAt(grid, sx, sy) && !someoneWithin(a, sx, sy, BODY_GAP) && lineOfSight(grid, { x: sx, y: sy }, w)) { // clear of everyone, walkers too
                a.pathM += Math.hypot(sx - a.x, sy - a.y);
                a.x = sx;
                a.y = sy;
                markFootfall(a, sx, sy);
                a.blockedSec += DT; // going round still counts towards patience, so nobody circles for ever
                if (a.blockedSec >= PATIENCE_SEC) {
                  a.squeezeUntil = t + SQUEEZE_SEC;
                  a.blockedSec = 0;
                }
                if (enterCell(a, cellAt(grid, sx, sy))) return false;
                return false; // this step is spent going round; carry on next step
              }
            }
          }
          a.blockedSec += DT;
          if (a.blockedSec >= REROUTE_SEC && !a.triedDetour) {
            // 1. another way round (longer is fine); 2. else the person browsing scoots to another free spot.
            a.triedDetour = true;
            if (detour(a) || scoot(blocker, a, w.x, w.y)) {
              a.blockedSec = 0;
              return false;
            }
          }
          if (a.blockedSec >= PATIENCE_SEC) {
            // 3. squeeze past this person ("excuse me"), ignoring them until clear of them.
            a.squeezeUntil = t + SQUEEZE_SEC;
            a.passing = blocker;
            a.blockedSec = 0;
          }
          return false;
        }
        if (a.passing && dist2(a.passing.x, a.passing.y, nx, ny) > (BODY_GAP + 0.4) ** 2) a.passing = null;
        a.x = nx;
        a.y = ny;
        a.pathM += go / n;
        markFootfall(a, a.x, a.y);
        if (enterCell(a, cellAt(grid, a.x, a.y))) return false; // an unplanned stop starts here
      }
      budget -= go;
      if (go >= d - 1e-9) {
        a.x = w.x;
        a.y = w.y;
        a.wp++;
      }
    }
    // A whole step without being held up: the hold-up is over. (A few centimetres gained before being stopped again do
    // not count, or a walker nudged back and forth between two people would never reach the reroute / squeeze rules.)
    a.blockedSec = 0;
    a.triedDetour = false;
    return a.wp >= a.path.length;
  }

  /** Personal space while walking (see docs/MODEL.md): start-of-step positions, never into a wall or off the route. */
  function separate(a: Agent) {
    if (a.wp >= a.path.length) return;
    let px = 0;
    let py = 0;
    const dc = a.snapDensity % dCols;
    const dr = (a.snapDensity - dc) / dCols;
    for (let r = Math.max(0, dr - 1); r <= Math.min(dRows - 1, dr + 1); r++) {
      for (let c = Math.max(0, dc - 1); c <= Math.min(dCols - 1, dc + 1); c++) {
        for (const b of buckets[r * dCols + c]) {
          if (b === a || b.gid === a.gid) continue; // a party keeps its own spacing
          const dx = a.sx - b.sx;
          const dy = a.sy - b.sy;
          const d = Math.hypot(dx, dy);
          if (d >= SEPARATION_RADIUS) continue;
          const w = ((SEPARATION_RADIUS - d) / SEPARATION_RADIUS) * (b.snapMoving ? 1 : STOPPED_PUSH);
          if (d < 1e-6) {
            const side = a.id < b.id ? 1 : -1;
            px += a.shy * side * w;
            py -= a.shx * side * w;
          } else {
            px += (dx / d) * w;
            py += (dy / d) * w;
            const ahead = -(dx * a.shx + dy * a.shy) / d;
            const facing = a.shx * b.shx + a.shy * b.shy;
            if (b.snapMoving && ahead > 0.5 && facing < -0.5) {
              px += a.shy * KEEP_LEFT * w;
              py -= a.shx * KEEP_LEFT * w;
            }
          }
        }
      }
    }
    if (px === 0 && py === 0) return;
    let mx = px * SEPARATION_SPEED * DT;
    let my = py * SEPARATION_SPEED * DT;
    const m = Math.hypot(mx, my);
    if (m > SEPARATION_MAX_STEP) {
      mx *= SEPARATION_MAX_STEP / m;
      my *= SEPARATION_MAX_STEP / m;
    }
    const nx = a.x + mx;
    const ny = a.y + my;
    if (walkableAt(grid, nx, ny) && lineOfSight(grid, { x: nx, y: ny }, a.path[a.wp])) {
      a.x = nx;
      a.y = ny;
    }
  }

  /** On entry: draw the planned targets (Huff, without replacement) and lay out the trip with its browsing legs. */
  function admit(a: Agent) {
    a.status = 'moving';
    a.enteredSec = t + DT;
    counts.waiting--;
    counts.inStore++;
    counts.entered++;
    perMission[a.mi].entered++;
    const rc = resultCell(a.x, a.y);
    footfall[rc]++;
    a.resCell = rc;
    a.lastCell = cellAt(grid, a.x, a.y);

    const d = derived[a.mi];
    const chosen: number[] = [];
    for (let k = 0; k < d.targets; k++) {
      const ci = drawCategory(a.spawn, d.decay, (c) => chosen.includes(c));
      if (ci < 0) break;
      chosen.push(ci);
      catDraws[ci]++;
    }
    a.targetCats = chosen;
    a.plan = chosen.slice();
    const tasks: Task[] = [...chosen.map((): Task => 'target'), ...Array.from({ length: d.browsingLegs }, (): Task => 'leg')];
    for (let i = tasks.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [tasks[i], tasks[j]] = [tasks[j], tasks[i]];
    }
    a.tasks = tasks;
    for (const m of a.members) admitCompanion(m, a);
    nextTask(a);
  }

  /** A companion enters with its leader and follows it. */
  function admitCompanion(m: Agent, lead: Agent) {
    m.status = 'following';
    m.enteredSec = lead.enteredSec;
    counts.waiting--;
    counts.inStore++;
    counts.entered++;
    perMission[m.mi].entered++;
    const rc = resultCell(m.x, m.y);
    footfall[rc]++;
    m.resCell = rc;
    m.lastCell = cellAt(grid, m.x, m.y);
  }

  function balk(a: Agent) {
    for (const p of [a, ...a.members]) {
      p.status = 'done';
      counts.waiting--;
      counts.balked++;
      perMission[p.mi].balked++;
    }
  }

  /**
   * A companion keeps its place beside (or a little behind) the leader: straight there when in sight, else along a
   * route to the leader, re-planned every COMPANION_REPLAN_SEC. It walks faster to catch up and waits when there.
   */
  function followStep(m: Agent) {
    const L = m.leader!;
    const side = m.slot % 2 === 0 ? 1 : -1;
    const row = Math.floor(m.slot / 2);
    // left of heading (hx, hy) in a y-down plan is (hy, -hx)
    const cand = [
      { x: L.x + L.hy * COMPANION_SIDE * side - L.hx * COMPANION_BACK * row, y: L.y - L.hx * COMPANION_SIDE * side - L.hy * COMPANION_BACK * row },
      { x: L.x - L.hx * COMPANION_BACK * (row + 1.5), y: L.y - L.hy * COMPANION_BACK * (row + 1.5) },
    ];
    const place = cand.find((p) => walkableAt(grid, p.x, p.y) && lineOfSight(grid, { x: L.x, y: L.y }, p)) ?? { x: L.x, y: L.y };
    const d = Math.hypot(place.x - m.x, place.y - m.y);
    if (d < 0.25 || Math.hypot(L.x - m.x, L.y - m.y) < BODY_GAP) {
      m.idle = true;
      return;
    }
    m.idle = false;
    if (lineOfSight(grid, { x: m.x, y: m.y }, place)) {
      m.path = [place];
      m.wp = 0;
    } else if (t >= m.replanAt || m.wp >= m.path.length) {
      m.replanAt = t + COMPANION_REPLAN_SEC;
      if (!goTo(m, cellAt(grid, L.x, L.y))) return;
    }
    const speed = L.speed * (d > 2 ? 1.4 : d > 0.8 ? 1.15 : 1);
    const px = m.x, py = m.y;
    if (separationOn) separate(m);
    move(m, Math.min(speed * DT, m.path.length === 1 ? d : Infinity));
    if (!walkableAt(grid, m.x, m.y)) {
      m.x = px;
      m.y = py;
    }
  }

  function stepOnce() {
    const tEnd = t + DT;

    // 1. Snapshot positions and headings: separation and the congestion metric read only this.
    for (const d of usedBuckets) {
      density[d] = 0;
      buckets[d].length = 0;
    }
    usedBuckets.length = 0;
    for (const a of agents) {
      if (a.status === 'waiting' || a.status === 'done') continue;
      a.sx = a.x;
      a.sy = a.y;
      a.shx = a.hx;
      a.shy = a.hy;
      a.snapMoving = a.status === 'moving' || a.status === 'exiting' || (a.status === 'following' && !a.idle);
      a.snapStill = a.status === 'browsing' || a.status === 'queueing' || a.status === 'paying' || (a.snapMoving && a.blockedSec > 0) || (a.status === 'following' && a.idle);
      a.snapDensity = densityCell(a.x, a.y);
      if (density[a.snapDensity]++ === 0) usedBuckets.push(a.snapDensity);
      buckets[a.snapDensity].push(a);
    }

    // 2. Arrivals during (t, tEnd]. Everything about an arrival comes from the arrivals stream, with a fixed number of
    //    draws per arrival, so the same seed brings the same shoppers through the door whatever the layout or parameters.
    while (nextArrival <= tEnd && nextArrival < durationSec) {
      // A party arrives: its mission (by parties, so the people match the mix), door, spot, pace and size.
      const hi = Math.min((hourParty?.length ?? 1) - 1, Math.floor(nextArrival / 3600));
      const weightsNow = hourParty ? hourParty[hi].weights : flatParty.weights;
      const mi = Math.max(0, pickWeighted(arrRng, weightsNow));
      const di = doorFor(arrRng());
      const door = targets.entranceCells[di];
      const spawn = door[Math.min(door.length - 1, Math.floor(arrRng() * door.length))];
      const paceU = arrRng();
      const sizeU = arrRng();
      const buyU = arrRng(); // always drawn, so later arrivals do not shift when the checkout share changes
      const d = derived[mi];
      const spread = Math.max(0, gl.speedSpread.value);
      const probs = partyByKind[hourKind(nextArrival)][mi];
      let size = probs.length;
      for (let k = 0, acc = 0; k < probs.length; k++) {
        acc += probs[k];
        if (sizeU < acc) { size = k + 1; break; }
      }
      const group = size > 1;
      const buys = buyU < partyCheckoutChance(checkoutRate, size);
      // A party walks at the pace of its leader; groups walk slower (Zanlungo et al. 2014; Moussaïd et al. 2010).
      const speed = Math.max(0.05, d.speed * (1 - spread + 2 * spread * paceU) * (group ? 1 - gl.groupSlowdown.value : 1));
      const c = cellCentre(grid, spawn);
      const party: Agent[] = [];
      for (let k = 0; k < size; k++) {
      const a: Agent = {
        id: nextId++, mission: MISSION_ORDER[mi], mi, arrivalSec: nextArrival, enteredSec: NaN, speed, spawn, status: 'waiting',
        x: c.x, y: c.y, hx: 0, hy: 0, path: [], wp: 0, tasks: [], targetCats: [], plan: [], claim: -1, fixture: -1, targetCat: -1, leg: 'target', buys, paid: false, qk: -1, payCell: -1, payLeft: 0, qJoined: 0, qPatience: 0, qLook: -1, qFront: [],
        stopFixture: -1, stopPlanned: false, stopCell: -1, resume: 'moving', goal: -1, stopEndsLeg: false, leftFront: new Map(), savedPath: null, savedWp: 0, triedDetour: false, passing: null, blockedSec: 0, squeezeUntil: 0, dwellLeft: 0, stopT: 0, inFront: [], lastCell: -1,
        stoppedAt: new Set(), stoppedCats: new Set(), passedFix: new Set(), passedCats: new Set(), stops: 0, unplanned: 0, pathM: 0, stopSec: 0, resCell: -1, timedOut: false,
        sx: c.x, sy: c.y, shx: 0, shy: 0, snapDensity: -1, snapMoving: false, snapStill: false,
        gid: -1, leader: null, members: [], slot: k - 1, idle: false, replanAt: 0,
      };
      party.push(a);
      }
      const lead = party[0];
      for (const a of party) {
        a.gid = lead.id;
        if (a !== lead) {
          a.leader = lead;
          lead.members.push(a);
        }
        agents.push(a);
        arrivalLog.push({ id: a.id, arrivalSec: a.arrivalSec, mission: a.mission, doorId: targets.entranceIds[di], speed, group, partyId: lead.id, partySize: size, buys });
        counts.arrived++;
        counts.waiting++;
        perMission[mi].arrived++;
      }
      counts.parties++;
      queue.push(lead); // the party queues and enters together
      nextArrival = demandHours ? nextDemandArrival(nextArrival) : nextArrival + exponential(arrRng, 1 / partyRate);
    }

    // 3. Update shoppers already in the store, in id order.
    for (const a of agents) {
      if (a.status === 'waiting' || a.status === 'done' || a.snapDensity < 0) continue;
      if (!a.leader && !a.timedOut && a.status !== 'exiting' && tEnd - a.enteredSec > MAX_TIME_IN_STORE_SEC) {
        counts.timeouts++;
        perMission[a.mi].timeouts++;
        a.timedOut = true;
        startExit(a);
        if ((a.status as InternalStatus) === 'done') continue;
      }
      if (density[a.snapDensity] > 1) congGrid[resultCell(a.x, a.y)] += DT;

      if (a.status === 'following') {
        if (a.leader) followStep(a);
        else startExit(a);
        continue;
      }
      if (a.status === 'moving' || a.status === 'exiting') {
        const px = a.x;
        const py = a.y;
        if (separationOn) separate(a);
        const arrived = move(a, a.speed * DT);
        if (!walkableAt(grid, a.x, a.y)) {
          a.x = px; // defensive: never leave a shopper inside an obstacle
          a.y = py;
        }
        if ((a.status as InternalStatus) === 'browsing' || (a.status as InternalStatus) === 'approaching') continue; // an unplanned stop started on the way
        if (arrived && a.status === 'exiting') leave(a, 'finished');
        else if (arrived && a.leg === 'checkout' && a.status === 'moving') joinQueue(a);
        else if (arrived && a.leg === 'target') {
          const f = a.fixture;
          if (crowdFull(a, f)) {
            // The planned fixture already holds this shopper's crowd tolerance: skip it. Assumption: the target is
            // dropped (a lost visit); there is no waiting or coming back (docs/MODEL.md, limitations).
            fSkips[f]++;
            mfSkips[a.mi * nFix + f]++;
            counts.congestionSkips++;
            nextTask(a);
          } else {
            // The spot picked when setting off may have been taken meanwhile: step to the nearest free one instead.
            const here = cellAt(grid, a.x, a.y);
            const taken = standing.has(here) || someoneWithin(a, a.x, a.y, BODY_GAP);
            const offFace = !fixtures[f].face.has(here); // arrived round an end or corner: step to a face first
            const spot = taken ? freeSpotNear(a, f) : offFace ? freeSpotNear(a, f, FACE_STEP_REACH) : -1;
            if (taken && spot < 0) {
              // No free place to stand at the planned fixture: a congestion skip, the target is dropped (as above).
              fSkips[f]++;
              mfSkips[a.mi * nFix + f]++;
              counts.congestionSkips++;
              nextTask(a);
              continue;
            }
            startStop(a, f, true, spot >= 0 ? spot : here);
            if (spot >= 0) {
              a.status = 'approaching';
              a.path = [cellCentre(grid, spot)];
              a.wp = 0;
            }
          }
        } else if (arrived) nextTask(a); // end of a browsing leg
      } else if (a.status === 'queueing') {
        // Queueing and paying are not on the stopping map: buyers are sent to the checkout (the checkout share), not
        // drawn to it, so it would outshine what shoppers chose to stop at. Their walk there is on the walking map.
        queueStep(a);
      } else if (a.status === 'paying') {
        a.payLeft -= DT;
        if (a.payLeft <= 0) {
          a.paid = true;
          startExit(a); // leaves the queue: the next party moves up
        }
      } else if (a.status === 'approaching') {
        // Stepping onto the free spot of an unplanned stop; the dwell starts on arrival.
        if (move(a, a.speed * DT)) a.status = 'browsing';
      } else if (a.status === 'browsing') {
        a.dwellLeft -= DT * dwellRate(a);
        a.stopT += DT;
        a.stopSec += DT;
        fDwell[a.stopFixture] += DT;
        dwellGrid[resultCell(a.x, a.y)] += DT;
        if (a.dwellLeft <= 0 && a.stopT >= dwellMin) {
          if (a.stopPlanned) nextTask(a);
          else if (a.stopEndsLeg) nextTask(a); // the browsing walk's own fixture: the walk is done
          else {
            endStopState(a);
            a.status = a.resume; // continue the interrupted walk
            if (a.savedPath) {
              // Stepped aside to a spot: back onto the same route if its next point is in sight, else re-plan.
              a.path = a.savedPath;
              a.wp = a.savedWp;
              a.savedPath = null;
              if (a.wp < a.path.length && !lineOfSight(grid, { x: a.x, y: a.y }, a.path[a.wp]) && a.goal >= 0) goTo(a, a.goal, a.goalLB);
            }
          }
        }
      }
    }

    // 4. Entrance queue: admit in arrival order while there is room; then balk anyone who has waited too long.
    while (queue.length && counts.inStore < maxConcurrent) admit(queue.shift()!);
    for (let i = queue.length - 1; i >= 0; i--) {
      if (tEnd - queue[i].arrivalSec > ENTRANCE_WAIT_SEC) balk(queue.splice(i, 1)[0]);
    }

    t = tEnd;
    if (counts.inStore > peakConcurrent) peakConcurrent = counts.inStore;
    while (tlEntered.length * timelineStep <= Math.min(t, durationSec) + 1e-9) {
      tlArrived.push(counts.arrived);
      tlEntered.push(counts.entered);
      tlInStore.push(counts.inStore);
    }

    // 5. Drain safety net, then compact the agent list.
    if (t >= durationSec + DRAIN_LIMIT_SEC) for (const a of agents) if (a.status !== 'waiting' && a.status !== 'done') leave(a, 'stuck');
    if (agents.some((a) => a.status === 'done')) agents = agents.filter((a) => a.status !== 'done');
    if (t >= durationSec && nextArrival >= durationSec && counts.inStore === 0 && counts.waiting === 0) finishedFlag = true;
  }

  const sim: Simulation = {
    grid,
    targets,
    fixtures: fx,
    get done() {
      return finishedFlag;
    },
    arrivals() {
      return arrivalLog.map((r) => ({ ...r }));
    },
    step(steps = 1) {
      let n = 0;
      while (n < steps && !finishedFlag) {
        stepOnce();
        n++;
      }
      return n;
    },
    runToEnd() {
      while (!finishedFlag) stepOnce();
    },
    progress() {
      return { simSec: t, durationSec, fraction: durationSec > 0 ? Math.min(1, t / durationSec) : 1, draining: t >= durationSec && !finishedFlag, done: finishedFlag };
    },
    counts() {
      return { ...counts };
    },
    snapshot() {
      return agents
        .filter((a) => a.status !== 'waiting' && a.status !== 'done')
        .map((a) => ({
          id: a.id, mission: a.mission, x: a.x, y: a.y, status: (a.status === 'approaching' || a.status === 'following' ? 'moving' : a.status === 'paying' ? 'browsing' : a.status) as AgentStatus, target: a.leader ? a.leader.targetCat : a.targetCat,
          impulse: (a.status === 'browsing' || a.status === 'approaching') && !a.stopPlanned, timedOut: a.timedOut,
          party: a.members.length || a.leader ? a.gid : -1,
          partySize: 1 + (a.leader ?? a).members.length,
          inStoreSec: Math.max(0, t - a.enteredSec),
          stops: a.stops,
          unplannedStops: a.unplanned,
          plan: (a.leader ?? a).plan,
          planLeft: (a.leader ?? a).targetCats,
          at: a.stopFixture >= 0 && a.status === 'browsing' ? fixtures[a.stopFixture].ci : (a.leader ?? a).qLook >= 0 && (a.leader ?? a).status === 'queueing' ? fixtures[(a.leader ?? a).qLook].ci : -1,
          ...((L) => ({
            buys: L.buys,
            paid: L.paid,
            checkout: L.status === 'paying' ? ('paying' as const) : L.status === 'queueing' ? ('queueing' as const) : L.leg === 'checkout' && L.status !== 'exiting' ? ('walking' as const) : undefined,
          }))(a.leader ?? a),
        }));
    },
    result(meta = {}) {
      const missions = {} as Record<MissionType, MissionResult>;
      MISSION_ORDER.forEach((m, mi) => {
        const pm = perMission[mi];
        missions[m] = {
          arrived: pm.arrived, entered: pm.entered, balked: pm.balked, finished: pm.finished, timeouts: pm.timeouts,
          avgTimeInStoreSec: pm.finished ? pm.timeInStoreSum / pm.finished : 0,
          avgStops: pm.entered ? pm.stops / pm.entered : 0,
          avgUnplannedStops: pm.entered ? pm.unplanned / pm.entered : 0,
          avgPathMetres: pm.entered ? pm.pathSum / pm.entered : 0,
        };
      });
      const fixtureResults = fixtures.map((f, k) => {
        const stops = fPlanned[k] + fUnplanned[k];
        const byMission = {} as Record<MissionType, MissionFixtureStats>;
        MISSION_ORDER.forEach((m, mi) => {
          const j = mi * nFix + k;
          byMission[m] = { passes: mfPasses[j], plannedStops: mfPlanned[j], unplannedStops: mfUnplanned[j], shoppersPassed: mfShoppers[j], congestionSkips: mfSkips[j] };
        });
        return {
          fixtureId: f.id, name: f.name, categoryId: categories[f.ci].id, passes: fPasses[k], plannedStops: fPlanned[k], unplannedStops: fUnplanned[k],
          stops, congestionSkips: fSkips[k], avgDwellSec: stops ? fDwell[k] / stops : 0, peakOccupancy: fPeak[k], unreachable: f.front.length === 0,
          shoppersPassed: fShoppers[k], byMission,
        };
      });
      const totalStops = counts.plannedStops + counts.unplannedStops;
      const categoryResults = categories.map((c, ci) => {
        const fs = fixtureResults.filter((_, k) => fixtures[k].ci === ci);
        const sum = (key: 'passes' | 'plannedStops' | 'unplannedStops' | 'stops' | 'congestionSkips') => fs.reduce((s, r) => s + r[key], 0);
        const stops = sum('stops');
        const passes = sum('passes');
        const dwell = fx.byCategory[ci].reduce((s, k) => s + fDwell[k], 0);
        return {
          categoryId: c.id, targetDraws: catDraws[ci], visits: sum('plannedStops'), unplannedStops: sum('unplannedStops'), stops, passes,
          congestionSkips: sum('congestionSkips'), reachPct: counts.entered ? (catReach[ci] / counts.entered) * 100 : 0,
          avgDwellSec: stops ? dwell / stops : 0, trafficSharePct: totalStops ? (stops / totalStops) * 100 : 0,
          stopRatePct: passes ? (sum('unplannedStops') / passes) * 100 : 0, unreachable: !catReachable[ci],
          shoppersPassed: catPassed[ci], passedPct: counts.entered ? (catPassed[ci] / counts.entered) * 100 : 0,
          byMission: Object.fromEntries(MISSION_ORDER.map((m, mi) => {
            const of = (key: 'passes' | 'plannedStops' | 'unplannedStops') => fs.reduce((s, r) => s + r.byMission[m][key], 0);
            return [m, {
              passes: of('passes'), stops: of('plannedStops') + of('unplannedStops'), unplannedStops: of('unplannedStops'),
              shoppersPassed: mcPassed[mi * nCat + ci], shoppersStopped: mcStopped[mi * nCat + ci],
            }];
          })) as Record<MissionType, MissionCategoryStats>,
        };
      });
      return {
        id: meta.id ?? `sim-${sc.id}-${seed}`,
        createdAt: meta.createdAt ?? '',
        config: { scenarioId: sc.id, layoutVersion: fp.layoutVersion, seed, durationSec, arrivalsPerHour: sc.crowd.arrivalsPerHour, maxConcurrent },
        totalVisitors: counts.entered,
        avgDwellSec: leftCount ? stopSum / leftCount : 0,
        avgStops: leftCount ? stopsSum / leftCount : 0,
        avgUnplannedStops: leftCount ? unplannedSum / leftCount : 0,
        avgPathMetres: leftCount ? pathSum / leftCount : 0,
        fixtures: fixtureResults,
        categories: categoryResults,
        counts: { ...counts },
        peakConcurrent,
        missions,
        meta: {
          engineVersion: ENGINE_VERSION,
          scenarioId: sc.id,
          scenarioName: sc.name,
          layoutVersion: fp.layoutVersion,
          seed,
          dtSec: DT,
          simulatedSec: t,
          params: {
            missionMix: mix,
            inputVariant: sc.inputVariant,
            model: JSON.parse(JSON.stringify(model)),
            useFixtureAttractiveness: useAttr,
            ...(input.demand && { demand: input.demand.meta }),
            weightBasis,
            categoryWeights: categories.map((c, ci) => ({ id: c.id, name: c.name, weightPct: weights[ci], areaM2: areas[ci], dwellBaselineSec: baseline[ci], stopMultiplier: catStop[ci] })),
            constants: {
              NAV_CELL, AGENT_RADIUS, RESULT_CELL, DENSITY_CELL, MIN_DRAW_DISTANCE, SEPARATION_RADIUS, SEPARATION_SPEED, SEPARATION_MAX_STEP, KEEP_LEFT,
              MAX_TIME_IN_STORE_SEC, ENTRANCE_WAIT_SEC, DRAIN_LIMIT_SEC, PAY_MIN_SEC, PAY_MAX_SEC, QUEUE_PATIENCE_MIN_SEC, QUEUE_PATIENCE_MAX_SEC, CHECKOUT_RATE: checkoutRate, DWELL_SCALE: dwellScale, SEPARATION_ON: separationOn ? 1 : 0,
            },
          },
        },
        checkout: {
          rate: checkoutRate,
          people: counts.checkouts ?? 0,
          parties: qServed.reduce((s, v) => s + v, 0),
          avgWaitSec: qServed.reduce((s, v) => s + v, 0) ? qWaitSum.reduce((s, v) => s + v, 0) / qServed.reduce((s, v) => s + v, 0) : 0,
          maxWaitSec: qWaitMax,
          peakQueue: Math.max(0, ...qPeak),
          gaveUp: counts.checkoutGaveUp ?? 0,
          counters: targets.checkouts.map((o, k) => ({ id: o.id, parties: qServed[k], avgWaitSec: qServed[k] ? qWaitSum[k] / qServed[k] : 0, peakQueue: qPeak[k] })),
        },
        grids: { cell: RESULT_CELL, cols: rCols, rows: rRows, footfall: [...footfall], dwell: [...dwellGrid], congestion: [...congGrid] },
        // The last point is the run's total, so the line ends where the visitor count does (people queueing when arrivals
        // stopped still get in).
        timeline: { stepSec: timelineStep, arrived: [...tlArrived], entered: tlEntered.map((v, i) => (i === tlEntered.length - 1 && finishedFlag ? Math.max(v, counts.entered) : v)), inStore: [...tlInStore] },
      };
    },
  };
  return sim;
}
