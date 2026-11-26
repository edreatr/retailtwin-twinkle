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

/** 0.5.0 = TwinKle model (0.4.0 on the weichien branch) + hourly location / day / time-of-day demand (0.4.0 on main). */
export const ENGINE_VERSION = '0.11.0'; // … 0.9.0 personal space; 0.10.0 blocked walkers detour, browsers scoot, squeeze until past; 0.10.1 also records distinct shoppers passing each fixture / category, a per-mission split and per-seed values (no behaviour change); 0.11.0 unplanned stops are shorter, crowded stops end sooner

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
/** Entrance-queue wait before balking, all missions. Assumption. */
export const ENTRANCE_WAIT_SEC = 300;
/** Safety net: after arrivals stop, shoppers still inside this long are removed and counted as stuck. */
export const DRAIN_LIMIT_SEC = 6 * 3600;

const STREAM_ARRIVALS = 1;
const STREAM_BEHAVIOUR = 2;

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
  demand?: { hours: { rate: number; mix: Record<MissionType, number> }[]; meta: DemandMeta };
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
}

export interface ArrivalRecord {
  id: number;
  arrivalSec: number;
  mission: MissionType;
  /** Stable id of the entrance the shopper came in by. */
  doorId: string;
  /** Final walking speed, m/s. */
  speed: number;
  group: boolean;
}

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

type InternalStatus = 'waiting' | 'moving' | 'approaching' | 'browsing' | 'exiting' | 'done';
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
  /** Fixture the current walk is heading to, or -1. */
  fixture: number;
  /** Category of the current planned target, or -1. */
  targetCat: number;
  /** What the current walk is for. */
  leg: 'target' | 'leg' | 'exit';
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
  const crowdFull = (mi: number, f: number) => congested(occ[f], derived[mi].tolerance * fixtures[f].crowdScale);
  const catReachable = fx.byCategory.map((ks) => ks.some((k) => fixtures[k].front.length > 0));
  const dwellMin = Math.max(0, gl.dwellMinSec.value);
  const lnSpread = Math.log(Math.max(1, gl.dwellSpread.value));
  const unplannedDwell = Math.min(1, Math.max(0.05, gl.unplannedDwellFactor.value));
  const crowdCut = Math.min(0.9, Math.max(0, gl.crowdDwellCut.value));

  const mixWeights = MISSION_ORDER.map((m) => mix[m]);
  const hourMix = demandHours?.map((h) => MISSION_ORDER.map((m) => Math.max(0, h.mix[m] || 0)));
  const arrivalRate = Math.max(0, sc.crowd.arrivalsPerHour) / 3600;
  const maxConcurrent = Math.max(0, Math.floor(sc.maxConcurrent));
  const arrRng: Rng = mulberry32(streamSeed(seed, STREAM_ARRIVALS));
  const rng: Rng = mulberry32(streamSeed(seed, STREAM_BEHAVIOUR));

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
    arrived: 0, entered: 0, balked: 0, finished: 0, inStore: 0, waiting: 0, routeFailures: 0, passes: 0, plannedStops: 0, unplannedStops: 0, congestionSkips: 0, timeouts: 0, stuck: 0,
  };
  const perMission = MISSION_ORDER.map(() => ({ arrived: 0, entered: 0, balked: 0, finished: 0, timeouts: 0, timeInStoreSum: 0, stops: 0, unplanned: 0, pathSum: 0 }));
  let pathSum = 0;
  let stopSum = 0;
  let stopsSum = 0;
  let unplannedSum = 0;
  let leftCount = 0;
  let peakConcurrent = 0;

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
      const rate = Math.max(0, demandHours[h].rate) / 3600;
      const end = (h + 1) * 3600;
      if (rate > 0) {
        const next = at + exponential(arrRng, 1 / rate);
        if (next < end) return next;
      }
      at = end;
    }
  };
  let nextArrival = demandHours ? nextDemandArrival(0) : arrivalRate > 0 ? exponential(arrRng, 1 / arrivalRate) : Infinity;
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
    const level = Math.min(1, Math.max(0, occ[f] - 1) / cap);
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

  /** Nearest standing spot of fixture f that nobody is stopped on (any spot if all are taken). */
  function chooseSpot(a: Agent, f: number): number {
    let best = -1;
    let bestD = Infinity;
    let any = -1;
    let anyD = Infinity;
    for (const cell of fixtures[f].spots) {
      const p = cellCentre(grid, cell);
      const d = dist2(p.x, p.y, a.x, a.y);
      if (d < anyD) {
        any = cell;
        anyD = d;
      }
      if (!standing.has(cell) && d < bestD) {
        best = cell;
        bestD = d;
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

  /** Nearest free standing spot of fixture f within SPOT_REACH, in sight and clear of everyone; -1 if none. */
  function freeSpotNear(a: Agent, f: number): number {
    let best = -1;
    let bestD = SPOT_REACH * SPOT_REACH;
    for (const cell of fixtures[f].spots) {
      if (standing.has(cell)) continue;
      const p = cellCentre(grid, cell);
      const d = dist2(p.x, p.y, a.x, a.y);
      if (d > bestD || !lineOfSight(grid, { x: a.x, y: a.y }, p) || someoneWithin(a, p.x, p.y, BODY_GAP)) continue;
      best = cell;
      bestD = d;
    }
    return best;
  }

  /** Anyone else (start-of-step positions) within r of (x, y). */
  function someoneWithin(a: Agent, x: number, y: number, r: number): boolean {
    const dc0 = Math.min(dCols - 1, Math.max(0, Math.floor(x / DENSITY_CELL)));
    const dr0 = Math.min(dRows - 1, Math.max(0, Math.floor(y / DENSITY_CELL)));
    for (let rr = Math.max(0, dr0 - 1); rr <= Math.min(dRows - 1, dr0 + 1); rr++)
      for (let cc = Math.max(0, dc0 - 1); cc <= Math.min(dCols - 1, dc0 + 1); cc++)
        for (const b of buckets[rr * dCols + cc]) if (b !== a && dist2(b.sx, b.sy, x, y) < r * r) return true;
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
          if (b === a || b === a.passing || !b.snapStill) continue; // people standing still (browsing, or paused) block; walkers are kept apart by separation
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
      if (b === a || !b.snapStill || b.snapDensity < 0) continue;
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
      a.fixture = f;
      a.targetCat = task === 'target' ? ci : -1;
      a.leg = task;
      a.status = 'moving';
      return;
    }
    startExit(a);
  }

  /** Begin a stop at fixture f, standing on `cell` (default: where the shopper is). */
  function startStop(a: Agent, f: number, planned: boolean, cell = cellAt(grid, a.x, a.y)) {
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
  }

  /** Clear a stop's bookkeeping (occupancy, standing cell). Safe to call when not stopped. */
  function endStopState(a: Agent) {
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
    if (a.status === 'approaching') return false; // stepping onto a stop spot is not walking past: no pass, no roll
    fPasses[f]++;
    mfPasses[a.mi * nFix + f]++;
    a.passedFix.add(f);
    a.passedCats.add(fixtures[f].ci);
    counts.passes++;
    if (a.timedOut || (a.leg === 'target' && f === a.fixture) || a.stoppedAt.has(f)) return false;
    const pStop = Math.min(1, derived[a.mi].stopChance * catStop[fixtures[f].ci] * fixAttr[f]);
    if (!(pStop > 0) || rng() >= pStop) return false;
    if (crowdFull(a.mi, f)) {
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
    const spot = taken ? freeSpotNear(a, f) : -1;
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
          if (b === a) continue;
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
    const tasks: Task[] = [...chosen.map((): Task => 'target'), ...Array.from({ length: d.browsingLegs }, (): Task => 'leg')];
    for (let i = tasks.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [tasks[i], tasks[j]] = [tasks[j], tasks[i]];
    }
    a.tasks = tasks;
    nextTask(a);
  }

  function balk(a: Agent) {
    a.status = 'done';
    counts.waiting--;
    counts.balked++;
    perMission[a.mi].balked++;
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
      a.snapMoving = a.status === 'moving' || a.status === 'exiting';
      a.snapStill = a.status === 'browsing' || (a.snapMoving && a.blockedSec > 0);
      a.snapDensity = densityCell(a.x, a.y);
      if (density[a.snapDensity]++ === 0) usedBuckets.push(a.snapDensity);
      buckets[a.snapDensity].push(a);
    }

    // 2. Arrivals during (t, tEnd]. Everything about an arrival comes from the arrivals stream, with a fixed number of
    //    draws per arrival, so the same seed brings the same shoppers through the door whatever the layout or parameters.
    while (nextArrival <= tEnd && nextArrival < durationSec) {
      const weightsNow = hourMix ? hourMix[Math.min(hourMix.length - 1, Math.floor(nextArrival / 3600))] : mixWeights;
      const mi = Math.max(0, pickWeighted(arrRng, weightsNow));
      const di = doorFor(arrRng());
      const door = targets.entranceCells[di];
      const spawn = door[Math.min(door.length - 1, Math.floor(arrRng() * door.length))];
      const paceU = arrRng();
      const groupU = arrRng();
      const d = derived[mi];
      const spread = Math.max(0, gl.speedSpread.value);
      const group = groupU < d.groupShare;
      const speed = Math.max(0.05, d.speed * (1 - spread + 2 * spread * paceU) * (group ? 1 - gl.groupSlowdown.value : 1));
      const c = cellCentre(grid, spawn);
      const a: Agent = {
        id: nextId++, mission: MISSION_ORDER[mi], mi, arrivalSec: nextArrival, enteredSec: NaN, speed, spawn, status: 'waiting',
        x: c.x, y: c.y, hx: 0, hy: 0, path: [], wp: 0, tasks: [], targetCats: [], fixture: -1, targetCat: -1, leg: 'target',
        stopFixture: -1, stopPlanned: false, stopCell: -1, resume: 'moving', goal: -1, stopEndsLeg: false, leftFront: new Map(), savedPath: null, savedWp: 0, triedDetour: false, passing: null, blockedSec: 0, squeezeUntil: 0, dwellLeft: 0, stopT: 0, inFront: [], lastCell: -1,
        stoppedAt: new Set(), stoppedCats: new Set(), passedFix: new Set(), passedCats: new Set(), stops: 0, unplanned: 0, pathM: 0, stopSec: 0, resCell: -1, timedOut: false,
        sx: c.x, sy: c.y, shx: 0, shy: 0, snapDensity: -1, snapMoving: false, snapStill: false,
      };
      agents.push(a);
      arrivalLog.push({ id: a.id, arrivalSec: a.arrivalSec, mission: a.mission, doorId: targets.entranceIds[di], speed, group });
      queue.push(a);
      counts.arrived++;
      counts.waiting++;
      perMission[mi].arrived++;
      nextArrival = demandHours ? nextDemandArrival(nextArrival) : nextArrival + exponential(arrRng, 1 / arrivalRate);
    }

    // 3. Update shoppers already in the store, in id order.
    for (const a of agents) {
      if (a.status === 'waiting' || a.status === 'done' || a.snapDensity < 0) continue;
      if (!a.timedOut && a.status !== 'exiting' && tEnd - a.enteredSec > MAX_TIME_IN_STORE_SEC) {
        counts.timeouts++;
        perMission[a.mi].timeouts++;
        a.timedOut = true;
        startExit(a);
        if ((a.status as InternalStatus) === 'done') continue;
      }
      if (density[a.snapDensity] > 1) congGrid[resultCell(a.x, a.y)] += DT;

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
        else if (arrived && a.leg === 'target') {
          const f = a.fixture;
          if (crowdFull(a.mi, f)) {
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
            const spot = taken ? freeSpotNear(a, f) : -1;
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
          id: a.id, mission: a.mission, x: a.x, y: a.y, status: (a.status === 'approaching' ? 'moving' : a.status) as AgentStatus, target: a.targetCat,
          impulse: (a.status === 'browsing' || a.status === 'approaching') && !a.stopPlanned, timedOut: a.timedOut,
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
              MAX_TIME_IN_STORE_SEC, ENTRANCE_WAIT_SEC, DRAIN_LIMIT_SEC, DWELL_SCALE: dwellScale, SEPARATION_ON: separationOn ? 1 : 0,
            },
          },
        },
        grids: { cell: RESULT_CELL, cols: rCols, rows: rRows, footfall: [...footfall], dwell: [...dwellGrid], congestion: [...congGrid] },
      };
    },
  };
  return sim;
}
