/**
 * Shopper simulation engine. Pure TypeScript, no React, no DOM, no Math.random — safe to run in a Web Worker.
 * The model is documented in docs/MODEL.md; keep the two in sync.
 *
 * Usage:
 *   const sim = createSimulation({ floorPlan, categories, scenario });
 *   while (!sim.done) sim.step(1000);          // any chunk size gives the same result
 *   const result = sim.result({ id, createdAt });
 */
import {
  DEFAULT_IMPULSE,
  DEFAULT_MISSION_AFFINITY,
  DEFAULT_MISSION_IMPULSE,
  DEFAULT_TEMPERATURE,
  DURATION_HOURS,
  MISSION_ORDER,
  type ImpulseParams,
  type MissionImpulse,
} from '../domain/missions';
import type {
  AgentStatus,
  Category,
  FloorPlan,
  DemandMeta,
  ImpulseSettings,
  MissionParams,
  MissionResult,
  MissionType,
  Scenario,
  SimulationCounts,
  SimulationResult,
} from '../domain/types';
import { attractiveness } from './attractiveness';
import { congestionTerm, discoveryTerm, softmaxPick, travelTerm, utility } from './choice';
import { buildSimGrid, cellCentre, type SimGrid } from './grid';
import { cellAt, lineOfSight, planRoute, walkableAt, type Pt } from './path';
import { exponential, mulberry32, pickWeighted, poisson, streamSeed, type Rng } from './rng';
import { buildTargets, type Targets } from './targets';
import { buildVisibility } from './visibility';

export const ENGINE_VERSION = '0.4.0';

/** Fixed simulation time step, seconds. */
export const DT = 0.5;
export const NAV_CELL = 0.25;
export const AGENT_RADIUS = 0.2;
/** Cell size of the footfall / dwell / congestion result grids, metres. */
export const RESULT_CELL = 0.5;
/** Cell size of the density grid used for slowdown, separation lookups and the congestion metric (1 m² cells). */
export const DENSITY_CELL = 1;
/** Speed factor = max(MIN_SPEED_FACTOR, 1 / (1 + SLOWDOWN_PER_NEIGHBOUR × others in the same 1 m² cell)). */
export const SLOWDOWN_PER_NEIGHBOUR = 0.25;
export const MIN_SPEED_FACTOR = 0.35;
/** Each shopper's own pace: walkingSpeed × a factor uniform in [1 − SPEED_SPREAD, 1 + SPEED_SPREAD]. */
export const SPEED_SPREAD = 0.15;
/** Dwell per visit is uniform in [DWELL_MIN, DWELL_MAX] × the mission's mean dwell. */
export const DWELL_MIN = 0.5;
export const DWELL_MAX = 1.5;
/** A visit is split into 1 + Poisson(EXTRA_STOPS_MEAN) stops (at most MAX_STOPS) along the category's fixtures. */
export const EXTRA_STOPS_MEAN = 0.7;
export const MAX_STOPS = 3;
/** The next stop of a visit is a free spot within this distance of the current one. */
export const STOP_STEP_RADIUS = 3;
/** No two claimed browse spots may be closer than this (metres), while free spots remain. */
export const PERSONAL_SPACE = 0.75;
/** Walkers drift away from anyone within SEPARATION_RADIUS, by up to SEPARATION_SPEED m/s (capped per step). */
export const SEPARATION_RADIUS = 0.7;
export const SEPARATION_SPEED = 0.6;
export const SEPARATION_MAX_STEP = 0.12;
/** Extra sideways drift to the walker's left when meeting someone head-on (Singapore keeps left). */
export const KEEP_LEFT = 0.5;
/** Max time in store = TIMEOUT_FACTOR × the mission's expected trip time (see expectedTripSec). */
export const TIMEOUT_FACTOR = 3;
/** Entrance-queue wait before balking when a mission has no queueToleranceSec. */
export const DEFAULT_ENTRANCE_WAIT_SEC = 300;
/** Safety net: after arrivals stop, shoppers still inside this long are removed and counted as stuck. */
export const DRAIN_LIMIT_SEC = 6 * 3600;

const STREAM_ARRIVALS = 1;
const STREAM_BEHAVIOUR = 2;

export interface SimulationInput {
  floorPlan: FloorPlan;
  categories: readonly Category[];
  scenario: Scenario;
  /** Defaults to scenario.seed. The caller picks a random seed when the scenario is not deterministic. */
  seed?: number;
  /** Overrides DEFAULT_MISSION_AFFINITY (category id → multiplier, missing = 1). */
  affinity?: Partial<Record<MissionType, Record<string, number>>>;
  /** Turn walker separation off (for comparisons in tests). Default on. */
  separation?: boolean;
  /** Overrides DEFAULT_IMPULSE (baseRate 0 turns unplanned stops off). */
  impulse?: Partial<ImpulseParams>;
  /** Overrides DEFAULT_MISSION_IMPULSE per mission. */
  missionImpulse?: Partial<Record<MissionType, Partial<MissionImpulse>>>;
  /**
   * Hour-by-hour arrivals and mission mix (from domain/demand.ts: location, day type, time of day). The run lasts
   * hours.length hours; arrivals in hour i come at rate hours[i].rate per hour with mission mix hours[i].mix.
   * Missing = the original behaviour: a flat rate (scenario.crowd) and the scenario's mix for its duration.
   */
  demand?: { hours: { rate: number; mix: Record<MissionType, number> }[]; meta: DemandMeta };
}

export interface SimProgress {
  /** Simulated seconds so far. */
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
  /** Index into the input categories of the current destination, or -1. */
  target: number;
  /** True while heading to or browsing at an unplanned stop. */
  impulse: boolean;
  /** Exceeded the maximum time in store and is heading out. */
  timedOut: boolean;
}

export interface Simulation {
  readonly grid: SimGrid;
  readonly targets: Targets;
  readonly done: boolean;
  /** Advance up to `steps` time steps (stops early when done). Returns steps actually taken. */
  step(steps?: number): number;
  /** Run to completion. */
  runToEnd(): void;
  progress(): SimProgress;
  counts(): SimulationCounts;
  /** Shoppers currently inside the store, in id order. */
  snapshot(): AgentSnapshot[];
  result(meta?: { id?: string; createdAt?: string }): SimulationResult;
}

type InternalStatus = 'waiting' | 'moving' | 'browsing' | 'exiting' | 'done';

interface Agent {
  id: number;
  mission: MissionType;
  mi: number;
  arrivalSec: number;
  enteredSec: number;
  tripSize: number;
  speedFactor: number;
  spawn: number;
  status: InternalStatus;
  x: number;
  y: number;
  /** Unit heading of the last movement (0,0 before the first). */
  hx: number;
  hy: number;
  path: Pt[];
  wp: number;
  target: number;
  /** Claimed browse-spot cell, or -1. */
  spot: number;
  stopsLeft: number;
  stopDwell: number;
  visited: number[];
  dwellLeft: number;
  pathM: number;
  browseSec: number;
  resCell: number;
  /** Start-of-step snapshot: position, heading, density cell. */
  sx: number;
  sy: number;
  shx: number;
  shy: number;
  snapDensity: number;
  snapMoving: boolean;
  /**
   * What the current walk is for: to a planned visit's first stop, between stops of a visit, to the exit, or to an
   * unplanned stop. Unplanned stops can only start on 'visit' and 'exit' legs.
   */
  leg: 'visit' | 'shelf' | 'exit' | 'impulse';
  /** Whether the current stop is part of a full visit or an unplanned stop. */
  mode: 'planned' | 'impulse';
  /** A full visit that started as an unplanned stop; when it ends, the shopper resumes their plan. */
  converted: boolean;
  /** Planned visits completed (converted visits do not use up the trip's planned categories). */
  plannedDone: number;
  impulseStops: number;
  impulseDwell: number;
  impulseSec: number;
  /**
   * End time of the last unplanned stop (or "shelf busy" event), for the impulse cooldown. Planned visits do not
   * start the cooldown: in a compact store most walks between visits are shorter than the cooldown, which would
   * otherwise rule out nearly every unplanned stop.
   */
  lastStopEnd: number;
  /** Category and end time of the last full visit: that category gets the cooldown too (no re-stop on the way out of it). */
  lastVisitCat: number;
  lastVisitEnd: number;
  timedOut: boolean;
  /** Plan to resume after an unplanned stop. */
  resume: { kind: 'exit' } | { kind: 'visit'; ci: number; stops: number; stopDwell: number } | null;
  /** Per category: seen this trip (visited or impulse-stopped), for novelty; exposed, for unique-exposure counts. */
  seen: Uint8Array;
  exposed: Uint8Array;
}

export function expectedTripSec(p: MissionParams): number {
  return p.categoriesMean * p.dwellMeanSec + (p.categoriesMean + 1) * (p.distanceTolerance / p.walkingSpeed);
}

/** Scenario duration in seconds (the arrival window; the run continues until the store drains). */
export function scenarioDurationSec(s: Scenario): number {
  const h = s.duration.kind === 'custom' || s.duration.kind === 'several' ? s.duration.hours : DURATION_HOURS[s.duration.kind];
  return Math.max(0, h) * 3600;
}

export function createSimulation(input: SimulationInput): Simulation {
  const { floorPlan: fp, categories, scenario: sc } = input;
  const seed = (input.seed ?? sc.seed) >>> 0;
  const separationOn = input.separation ?? true;
  const grid = buildSimGrid(fp, NAV_CELL, AGENT_RADIUS);
  const targets = buildTargets(fp, grid, categories);
  if (!targets.entranceCells.length) throw new Error('The plan has no entrance on walkable floor; shoppers cannot spawn.');

  const demandHours = input.demand?.hours;
  const durationSec = demandHours ? demandHours.length * 3600 : scenarioDurationSec(sc);
  const nCat = categories.length;
  const params = MISSION_ORDER.map((m) => ({ ...sc.missionParams[m], temperature: sc.missionParams[m].temperature ?? DEFAULT_TEMPERATURE }));
  const maxTimeSec = params.map((p) => TIMEOUT_FACTOR * expectedTripSec(p));
  const entranceWait = params.map((p) => (Number.isFinite(p.queueToleranceSec) ? p.queueToleranceSec : DEFAULT_ENTRANCE_WAIT_SEC));

  // Preference = normalised weight × mission affinity, renormalised per mission.
  const weightTotal = categories.reduce((s, c) => s + Math.max(0, c.weight), 0);
  const weightShare = categories.map((c) => (weightTotal > 0 ? Math.max(0, c.weight) / weightTotal : 0));
  const affinity = MISSION_ORDER.map((m) => categories.map((c) => input.affinity?.[m]?.[c.id] ?? DEFAULT_MISSION_AFFINITY[m][c.id] ?? 1));
  const pref = MISSION_ORDER.map((_, mi) => {
    const raw = weightShare.map((w, ci) => w * Math.max(0, affinity[mi][ci]));
    const t = raw.reduce((s, v) => s + v, 0);
    return raw.map((v) => (t > 0 ? v / t : 0));
  });
  const maxPref = pref.map((p) => Math.max(0, ...p));
  const wantedCount = pref.map((p) => p.filter((v) => v > 0).length);
  const attr = attractiveness(fp, categories);
  const attrScore = attr.map((a) => a.score);

  // Unplanned stops (exposure → hazard). Visibility is precomputed once: the layout is fixed during a run.
  const imp: ImpulseParams = { ...DEFAULT_IMPULSE, ...input.impulse };
  const missionImp = MISSION_ORDER.map((m) => ({ ...DEFAULT_MISSION_IMPULSE[m], ...input.missionImpulse?.[m] }));
  const impulseOn = imp.baseRate > 0;
  const vis = buildVisibility(grid, targets, imp.viewDistance);
  const cosCone = Math.cos((Math.min(180, Math.max(0, imp.coneDeg)) * Math.PI) / 180);
  const expoW = new Float64Array(nCat); // scratch: best proximity weight per category this step
  const lambda = new Array<number>(nCat).fill(0); // scratch: hazard per category this step

  const mixWeights = MISSION_ORDER.map((m) => Math.max(0, sc.missionMix[m] || 0));
  const hourMix = demandHours?.map((h) => MISSION_ORDER.map((m) => Math.max(0, h.mix[m] || 0)));
  const arrivalRate = Math.max(0, sc.crowd.arrivalsPerHour) / 3600;
  const maxConcurrent = Math.max(0, Math.floor(sc.maxConcurrent));
  const arrRng: Rng = mulberry32(streamSeed(seed, STREAM_ARRIVALS));
  const rng: Rng = mulberry32(streamSeed(seed, STREAM_BEHAVIOUR));

  // Density grid (1 m²) and per-cell shopper lists, rebuilt from positions at the start of each step.
  const dCols = Math.ceil(fp.widthM / DENSITY_CELL);
  const dRows = Math.ceil(fp.depthM / DENSITY_CELL);
  const density = new Uint16Array(Math.max(1, dCols * dRows));
  const buckets: Agent[][] = Array.from({ length: Math.max(1, dCols * dRows) }, () => []);
  /** Buckets filled in the current snapshot; only these are cleared next step. */
  const usedBuckets: number[] = [];
  const catCount = new Float64Array(nCat);
  const densityCell = (x: number, y: number) =>
    Math.min(dRows - 1, Math.max(0, Math.floor(y / DENSITY_CELL))) * dCols + Math.min(dCols - 1, Math.max(0, Math.floor(x / DENSITY_CELL)));

  // Browse-spot claims, per category: the cells currently claimed by a shopper heading to or browsing at them.
  const claims: number[][] = categories.map(() => []);

  // Result grids.
  const rCols = Math.ceil(fp.widthM / RESULT_CELL);
  const rRows = Math.ceil(fp.depthM / RESULT_CELL);
  const footfall = new Float64Array(rCols * rRows);
  const dwellGrid = new Float64Array(rCols * rRows);
  const congGrid = new Float64Array(rCols * rRows);
  const exposureGrid = new Float64Array(rCols * rRows);
  const resultCell = (x: number, y: number) =>
    Math.min(rRows - 1, Math.max(0, Math.floor(y / RESULT_CELL))) * rCols + Math.min(rCols - 1, Math.max(0, Math.floor(x / RESULT_CELL)));

  const counts: SimulationCounts = {
    arrived: 0, entered: 0, balked: 0, finished: 0, inStore: 0, waiting: 0, routeFailures: 0, crowdedSkips: 0, impulseStops: 0, conversions: 0, shelfBusy: 0, timeouts: 0, stuck: 0,
  };
  const perMission = MISSION_ORDER.map(() => ({ arrived: 0, entered: 0, balked: 0, finished: 0, timeouts: 0, timeInStoreSum: 0, categoriesSum: 0, impulseStops: 0, conversions: 0 }));
  const catVisits = new Float64Array(nCat);
  const catDwell = new Float64Array(nCat);
  const catReach = new Float64Array(nCat);
  const catFailures = new Float64Array(nCat);
  const catExposed = new Float64Array(nCat);
  const catExposure = new Float64Array(nCat);
  const catImpulse = new Float64Array(nCat);
  const catConversions = new Float64Array(nCat);
  const catBusy = new Float64Array(nCat);
  const catImpulseDwell = new Float64Array(nCat);
  let pathSum = 0;
  let browseSum = 0;
  let impulseSum = 0;
  let categoriesSum = 0;
  let leftCount = 0; // entered shoppers who have left (finished or stuck), for per-visitor averages
  let peakConcurrent = 0;

  let t = 0;
  let nextId = 0;
  /**
   * Next arrival after time t when demand varies by hour: piecewise-constant Poisson rates. If the exponential draw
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
  let agents: Agent[] = []; // in-store and waiting, in id order
  const queue: Agent[] = []; // waiting, FIFO (= id order)
  let finishedFlag = false;

  const spotPt = (cell: number) => cellCentre(grid, cell);
  const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

  function release(a: Agent) {
    if (a.spot < 0) return;
    const list = claims[a.target];
    const k = list.indexOf(a.spot);
    if (k >= 0) list.splice(k, 1);
    a.spot = -1;
  }

  function claim(a: Agent, ci: number, cell: number) {
    claims[ci].push(cell);
    a.spot = cell;
  }

  /**
   * Choose a browse spot in category ci. Free spots are those at least PERSONAL_SPACE from every spot claimed by
   * someone else; nearer ones are likelier (weight 1 / (1 + distance)). With `near`, only free spots within
   * STOP_STEP_RADIUS of it qualify (the next stop of a visit), and -1 means stay put. When the category is full,
   * -1 is returned unless `allowCrowd`, in which case the spot farthest from existing claims is used.
   */
  function chooseSpot(a: Agent, ci: number, near?: Pt, allowCrowd = true): number {
    const own = a.spot;
    // Spacing is checked against everyone's claim, whatever the category: neighbouring zones can share an aisle.
    const others: Pt[] = [];
    for (const list of claims) for (const c of list) if (c !== own) others.push(spotPt(c));
    const here = { x: a.x, y: a.y };
    const cands: number[] = [];
    const weights: number[] = [];
    for (const cell of targets.categories[ci].spots) {
      if (cell === own) continue;
      const p = spotPt(cell);
      if (near && dist(p, near) > STOP_STEP_RADIUS) continue;
      if (others.some((q) => dist(p, q) < PERSONAL_SPACE)) continue;
      cands.push(cell);
      weights.push(1 / (1 + dist(p, here)));
    }
    if (cands.length) return cands[pickWeighted(rng, weights)];
    if (near || !allowCrowd) return -1;
    let best = -1;
    let bestGap = -1;
    for (const cell of targets.categories[ci].spots) {
      const p = spotPt(cell);
      const gap = others.reduce((m, q) => Math.min(m, dist(p, q)), Infinity);
      if (gap > bestGap) {
        best = cell;
        bestGap = gap;
      }
    }
    return best;
  }

  /** Plan a smoothed route from the shopper's position to a cell. False if unreachable. `lowerBound` speeds up A*. */
  function goTo(a: Agent, goal: number, lowerBound?: Float64Array): boolean {
    const route = planRoute(grid, { x: a.x, y: a.y }, goal, lowerBound);
    if (!route) return false;
    a.path = route;
    a.wp = 0;
    return true;
  }

  function leave(a: Agent, how: 'finished' | 'stuck') {
    release(a);
    a.status = 'done';
    counts.inStore--;
    counts[how]++;
    const pm = perMission[a.mi];
    if (how === 'finished') {
      pm.finished++;
      pm.timeInStoreSum += t + DT - a.enteredSec;
    }
    pm.categoriesSum += a.visited.length;
    leftCount++;
    pathSum += a.pathM;
    browseSum += a.browseSec;
    impulseSum += a.impulseSec;
    categoriesSum += a.visited.length;
    for (const ci of new Set(a.visited)) catReach[ci]++;
  }

  /** The single place a trip ends: head for the cheapest exit (a random cell across its width). A checkout queue goes here later. */
  function startExit(a: Agent) {
    release(a);
    a.target = -1;
    a.leg = 'exit';
    a.mode = 'planned';
    a.converted = false;
    a.resume = null;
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

  /** Choose the next category (or the exit). Uses the density snapshot from the start of the step. */
  function decide(a: Agent) {
    release(a);
    if (a.plannedDone >= a.tripSize) return startExit(a);
    const p = params[a.mi];
    const tried = new Uint8Array(nCat);
    for (const v of a.visited) tried[v] = 1;
    const cell = cellAt(grid, a.x, a.y);
    const routeCost = targets.categories.map((ct) => ct.field[cell]);
    let crowdedFirst = -1; // the first wanted category that was full; used only if nothing else is available
    for (;;) {
      const utils = new Array<number>(nCat);
      for (let ci = 0; ci < nCat; ci++) {
        utils[ci] = tried[ci]
          ? -Infinity
          : utility(
              {
                pref: pref[a.mi][ci],
                attr: attrScore[ci],
                disc: discoveryTerm(pref[a.mi][ci], maxPref[a.mi], p.exploration),
                travel: travelTerm(routeCost[ci], p.distanceTolerance),
                cong: congestionTerm(catCount[ci] / targets.categories[ci].areaM2),
              },
              p,
            );
      }
      let ci = softmaxPick(rng, utils, p.temperature);
      let spot = -1;
      if (ci < 0) {
        if (crowdedFirst < 0) return startExit(a);
        // Every wanted category is full: squeeze in at the first choice, as far from others as possible.
        ci = crowdedFirst;
        spot = chooseSpot(a, ci);
        if (spot < 0 || !goTo(a, spot, targets.categories[ci].field)) return startExit(a);
      } else {
        if (!Number.isFinite(routeCost[ci])) {
          counts.routeFailures++;
          catFailures[ci]++;
          tried[ci] = 1;
          continue;
        }
        spot = chooseSpot(a, ci, undefined, false);
        if (spot < 0) {
          // No free spot at this category right now: choose something else.
          counts.crowdedSkips++;
          if (crowdedFirst < 0) crowdedFirst = ci;
          tried[ci] = 1;
          continue;
        }
        if (!goTo(a, spot, targets.categories[ci].field)) {
          counts.routeFailures++;
          catFailures[ci]++;
          tried[ci] = 1;
          continue;
        }
      }
      a.target = ci;
      claim(a, ci, spot);
      const stops = 1 + Math.min(MAX_STOPS - 1, poisson(rng, EXTRA_STOPS_MEAN));
      a.stopsLeft = stops;
      a.stopDwell = (p.dwellMeanSec * (DWELL_MIN + (DWELL_MAX - DWELL_MIN) * rng())) / stops;
      a.status = 'moving';
      a.leg = 'visit';
      a.mode = 'planned';
      a.converted = false;
      return;
    }
  }

  /**
   * Exposure and unplanned stops for a walking shopper. Exposure to a category = the best proximity weight
   * (1 − distance / viewDistance) over its browse spots that are visible from here and inside the forward cone,
   * accumulated as dt × Attractiveness × weight. No random draws happen unless the hazard is above zero, so with
   * baseRate = 0 the run is identical to engine 0.2.0.
   */
  function expose(a: Agent, tEnd: number) {
    const cell = cellAt(grid, a.x, a.y);
    const k0 = vis.start[cell];
    const k1 = vis.start[cell + 1];
    if (k0 === k1) return;
    expoW.fill(0);
    const hasHeading = a.hx !== 0 || a.hy !== 0;
    for (let k = k0; k < k1; k++) {
      const dx = vis.x[k] - a.x;
      const dy = vis.y[k] - a.y;
      const d = Math.hypot(dx, dy);
      if (d > imp.viewDistance) continue;
      if (hasHeading && dx * a.hx + dy * a.hy < cosCone * d) continue;
      const w = 1 - d / imp.viewDistance;
      if (w > expoW[vis.cat[k]]) expoW[vis.cat[k]] = w;
    }
    let seenNow = 0;
    for (let ci = 0; ci < nCat; ci++) {
      if (expoW[ci] <= 0) continue;
      const e = DT * attrScore[ci] * expoW[ci];
      catExposure[ci] += e;
      seenNow += e;
      if (!a.exposed[ci]) {
        a.exposed[ci] = 1;
        catExposed[ci]++;
      }
    }
    if (seenNow > 0) exposureGrid[resultCell(a.x, a.y)] += seenNow;

    // Hazard of an unplanned stop: only on the way to a visit or out, not timed out, under the cap, after cooldown.
    if (!impulseOn || a.timedOut || (a.leg !== 'visit' && a.leg !== 'exit')) return;
    if (a.impulseStops >= missionImp[a.mi].maxStops || tEnd - a.lastStopEnd < imp.cooldownSec) return;
    const expl = params[a.mi].exploration;
    let total = 0;
    const justVisited = tEnd - a.lastVisitEnd < imp.cooldownSec ? a.lastVisitCat : -1;
    for (let ci = 0; ci < nCat; ci++) {
      const own = (a.leg === 'visit' && ci === a.target) || ci === justVisited; // heading there, or just left it
      lambda[ci] = expoW[ci] > 0 && !own ? imp.baseRate * expl * attrScore[ci] * expoW[ci] * (a.seen[ci] ? imp.revisitNovelty : 1) : 0;
      total += lambda[ci];
    }
    if (total <= 0 || rng() >= 1 - Math.exp(-total * DT)) return;
    startImpulse(a, pickWeighted(rng, lambda), k0, k1, tEnd);
  }

  /** Stop at a free visible spot of category ci (respecting personal space), or record "shelf busy". */
  function startImpulse(a: Agent, ci: number, k0: number, k1: number, tEnd: number) {
    const own = a.spot;
    const others: Pt[] = [];
    for (const list of claims) for (const c of list) if (c !== own) others.push(spotPt(c));
    const cands: number[] = [];
    const weights: number[] = [];
    const hasHeading = a.hx !== 0 || a.hy !== 0;
    for (let k = k0; k < k1; k++) {
      if (vis.cat[k] !== ci) continue;
      const dx = vis.x[k] - a.x;
      const dy = vis.y[k] - a.y;
      const d = Math.hypot(dx, dy);
      if (d > imp.viewDistance || (hasHeading && dx * a.hx + dy * a.hy < cosCone * d)) continue;
      const p = { x: vis.x[k], y: vis.y[k] };
      if (others.some((q) => dist(p, q) < PERSONAL_SPACE)) continue;
      cands.push(vis.spot[k]);
      weights.push(1 - d / imp.viewDistance);
    }
    const spot = cands.length ? cands[pickWeighted(rng, weights)] : -1;
    const route = spot >= 0 ? planRoute(grid, { x: a.x, y: a.y }, spot) : null;
    if (!route) {
      counts.shelfBusy++;
      catBusy[ci]++;
      a.lastStopEnd = tEnd; // cooldown, so a busy shelf is not re-tried every step
      return;
    }
    a.resume = a.leg === 'exit' ? { kind: 'exit' } : { kind: 'visit', ci: a.target, stops: a.stopsLeft, stopDwell: a.stopDwell };
    release(a);
    a.path = route;
    a.wp = 0;
    a.target = ci;
    claim(a, ci, spot);
    a.status = 'moving';
    a.leg = 'impulse';
    a.mode = 'impulse';
    a.seen[ci] = 1;
    a.impulseStops++;
    counts.impulseStops++;
    catImpulse[ci]++;
    perMission[a.mi].impulseStops++;
    const p = params[a.mi];
    a.impulseDwell = p.dwellMeanSec * (imp.dwellMin + (imp.dwellMax - imp.dwellMin) * rng());
  }

  /** An unplanned stop has ended: it may turn into a full visit; otherwise the shopper resumes their plan. */
  function endImpulse(a: Agent, tEnd: number) {
    a.lastStopEnd = tEnd;
    const ci = a.target;
    const p = params[a.mi];
    const conv = missionImp[a.mi].conversion * (maxPref[a.mi] > 0 ? pref[a.mi][ci] / maxPref[a.mi] : 0);
    if (!a.visited.includes(ci) && conv > 0 && rng() < conv) {
      // Becomes a full visit, browsed from here: normal dwell, multi-stop. Does not use up a planned category.
      counts.conversions++;
      catConversions[ci]++;
      perMission[a.mi].conversions++;
      const stops = 1 + Math.min(MAX_STOPS - 1, poisson(rng, EXTRA_STOPS_MEAN));
      a.stopsLeft = stops;
      a.stopDwell = (p.dwellMeanSec * (DWELL_MIN + (DWELL_MAX - DWELL_MIN) * rng())) / stops;
      a.dwellLeft = a.stopDwell;
      a.mode = 'planned';
      a.converted = true;
      return; // stays browsing
    }
    resumePlan(a);
  }

  /** Continue the plan interrupted by an unplanned stop: the planned visit (a fresh free spot there), or the exit. */
  function resumePlan(a: Agent) {
    const r = a.resume;
    release(a);
    a.resume = null;
    a.mode = 'planned';
    a.converted = false;
    if (!r || r.kind === 'exit') return startExit(a);
    const spot = chooseSpot(a, r.ci, undefined, false);
    if (spot >= 0 && goTo(a, spot, targets.categories[r.ci].field)) {
      a.target = r.ci;
      claim(a, r.ci, spot);
      a.stopsLeft = r.stops;
      a.stopDwell = r.stopDwell;
      a.status = 'moving';
      a.leg = 'visit';
      return;
    }
    a.target = -1;
    decide(a); // the planned category is now full or unreachable: choose again
  }

  /** Mark the result cells a segment passes through (sampled every half cell). */
  function markFootfall(a: Agent, x0: number, y0: number, x1: number, y1: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (RESULT_CELL / 2)));
    for (let i = 1; i <= n; i++) {
      const rc = resultCell(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n);
      if (rc !== a.resCell) {
        footfall[rc]++;
        a.resCell = rc;
      }
    }
  }

  /** Walk along the waypoints for `budget` metres. Returns true on reaching the last one. */
  function move(a: Agent, budget: number): boolean {
    while (budget > 1e-9 && a.wp < a.path.length) {
      const w = a.path[a.wp];
      const dx = w.x - a.x;
      const dy = w.y - a.y;
      const d = Math.hypot(dx, dy);
      const x0 = a.x;
      const y0 = a.y;
      if (d <= budget) {
        a.x = w.x;
        a.y = w.y;
        a.wp++;
        budget -= d;
        a.pathM += d;
      } else {
        a.x += (dx / d) * budget;
        a.y += (dy / d) * budget;
        a.pathM += budget;
        budget = 0;
      }
      if (d > 1e-9) {
        a.hx = dx / d;
        a.hy = dy / d;
      }
      markFootfall(a, x0, y0, a.x, a.y);
    }
    return a.wp >= a.path.length;
  }

  /**
   * Personal space while walking: drift away from shoppers within SEPARATION_RADIUS (start-of-step positions,
   * so update order does not matter), and step left when meeting a walker head-on. The nudge is kept only if
   * it lands on walkable floor with a clear line to the next waypoint, so it can never push anyone into a wall.
   */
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
          const w = (SEPARATION_RADIUS - d) / SEPARATION_RADIUS;
          if (d < 1e-6) {
            const side = a.id < b.id ? 1 : -1; // exact overlap: split sideways, deterministically
            px += a.shy * side * w;
            py -= a.shx * side * w;
          } else {
            px += (dx / d) * w;
            py += (dy / d) * w;
            const ahead = -(dx * a.shx + dy * a.shy) / d; // > 0 when b is in front of a
            const facing = a.shx * b.shx + a.shy * b.shy; // < 0 when walking towards each other
            if (b.snapMoving && ahead > 0.5 && facing < -0.5) {
              px += a.shy * KEEP_LEFT * w; // left of heading (hx, hy) on a y-down plan is (hy, -hx)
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
    decide(a);
  }

  function balk(a: Agent) {
    a.status = 'done';
    counts.waiting--;
    counts.balked++;
    perMission[a.mi].balked++;
  }

  function stepOnce() {
    const tEnd = t + DT;

    // 1. Snapshot: positions, headings and density at the start of the step. Crowding effects in this step read
    //    the snapshot only, so the order in which shoppers are updated cannot change them.
    for (const d of usedBuckets) {
      density[d] = 0;
      buckets[d].length = 0;
    }
    usedBuckets.length = 0;
    catCount.fill(0);
    for (const a of agents) {
      if (a.status === 'waiting' || a.status === 'done') continue;
      a.sx = a.x;
      a.sy = a.y;
      a.shx = a.hx;
      a.shy = a.hy;
      a.snapMoving = a.status === 'moving' || a.status === 'exiting';
      a.snapDensity = densityCell(a.x, a.y);
      if (density[a.snapDensity]++ === 0) usedBuckets.push(a.snapDensity);
      buckets[a.snapDensity].push(a);
      const ci = targets.cellCategory[cellAt(grid, a.x, a.y)];
      if (ci >= 0) catCount[ci]++;
    }

    // 2. Arrivals during (t, tEnd], only while t < duration. Everything about an arrival comes from the arrivals stream.
    while (nextArrival <= tEnd && nextArrival < durationSec) {
      const weights = hourMix ? hourMix[Math.min(hourMix.length - 1, Math.floor(nextArrival / 3600))] : mixWeights;
      const mi = Math.max(0, pickWeighted(arrRng, weights));
      const door = targets.entranceCells[Math.min(targets.entranceCells.length - 1, Math.floor(arrRng() * targets.entranceCells.length))];
      const spawn = door[Math.min(door.length - 1, Math.floor(arrRng() * door.length))];
      const p = params[mi];
      const tripSize = Math.max(1, Math.min(Math.max(1, wantedCount[mi]), 1 + poisson(arrRng, Math.max(0, p.categoriesMean - 1))));
      const speedFactor = 1 - SPEED_SPREAD + 2 * SPEED_SPREAD * arrRng();
      const c = cellCentre(grid, spawn);
      const a: Agent = {
        id: nextId++, mission: MISSION_ORDER[mi], mi, arrivalSec: nextArrival, enteredSec: NaN, tripSize, speedFactor, spawn, status: 'waiting',
        x: c.x, y: c.y, hx: 0, hy: 0, path: [], wp: 0, target: -1, spot: -1, stopsLeft: 0, stopDwell: 0, visited: [], dwellLeft: 0,
        pathM: 0, browseSec: 0, resCell: -1, sx: c.x, sy: c.y, shx: 0, shy: 0, snapDensity: -1, snapMoving: false,
        leg: 'visit', mode: 'planned', converted: false, plannedDone: 0, impulseStops: 0, impulseDwell: 0, impulseSec: 0,
        lastStopEnd: -Infinity, lastVisitCat: -1, lastVisitEnd: -Infinity, timedOut: false, resume: null, seen: new Uint8Array(nCat), exposed: new Uint8Array(nCat),
      };
      agents.push(a);
      queue.push(a);
      counts.arrived++;
      counts.waiting++;
      perMission[mi].arrived++;
      nextArrival = demandHours ? nextDemandArrival(nextArrival) : nextArrival + exponential(arrRng, 1 / arrivalRate);
    }

    // 3. Update shoppers already in the store, in id order.
    for (const a of agents) {
      if (a.status === 'waiting' || a.status === 'done' || a.snapDensity < 0) continue;
      const p = params[a.mi];
      if (a.status !== 'exiting' && tEnd - a.enteredSec > maxTimeSec[a.mi]) {
        counts.timeouts++;
        perMission[a.mi].timeouts++;
        a.timedOut = true; // no more unplanned stops
        startExit(a);
        if ((a.status as InternalStatus) === 'done') continue; // startExit found no way out
      }
      const others = density[a.snapDensity] - 1;
      if (others >= 1) congGrid[resultCell(a.x, a.y)] += DT;
      const speed = p.walkingSpeed * a.speedFactor * Math.max(MIN_SPEED_FACTOR, 1 / (1 + SLOWDOWN_PER_NEIGHBOUR * others));

      if (a.status === 'moving' || a.status === 'exiting') {
        const px = a.x;
        const py = a.y;
        if (separationOn) separate(a);
        expose(a, tEnd); // may switch the shopper onto an unplanned stop
        const arrived = move(a, speed * DT);
        if (!walkableAt(grid, a.x, a.y)) {
          // Defensive: cannot happen with line-of-sight routes, but never leave a shopper inside an obstacle.
          a.x = px;
          a.y = py;
        }
        if (arrived && a.status === 'exiting') leave(a, 'finished');
        else if (arrived) {
          a.status = 'browsing';
          a.dwellLeft = a.mode === 'impulse' ? a.impulseDwell : a.stopDwell;
        }
      } else if (a.status === 'browsing' && a.mode === 'impulse') {
        a.dwellLeft -= DT;
        a.impulseSec += DT;
        catImpulseDwell[a.target] += DT;
        dwellGrid[resultCell(a.x, a.y)] += DT;
        if (a.dwellLeft <= 0) endImpulse(a, tEnd);
      } else if (a.status === 'browsing') {
        a.dwellLeft -= DT;
        a.browseSec += DT;
        catDwell[a.target] += DT;
        dwellGrid[resultCell(a.x, a.y)] += DT;
        if (a.dwellLeft <= 0) {
          a.stopsLeft--;
          if (a.stopsLeft > 0) {
            // Next stop of this visit: a free spot nearby along the same category's fixtures, else stay here.
            const next = chooseSpot(a, a.target, { x: a.x, y: a.y });
            if (next >= 0 && goTo(a, next, targets.categories[a.target].field)) {
              const ci = a.target;
              release(a);
              a.target = ci;
              claim(a, ci, next);
              a.status = 'moving';
              a.leg = 'shelf';
            } else a.dwellLeft = a.stopDwell;
          } else {
            a.visited.push(a.target);
            a.seen[a.target] = 1;
            catVisits[a.target]++;
            a.lastVisitCat = a.target;
            a.lastVisitEnd = tEnd;
            if (a.converted) a.lastStopEnd = tEnd; // a converted visit began as an unplanned stop
            if (a.converted) resumePlan(a); // a converted visit does not use up the plan
            else {
              a.plannedDone++;
              decide(a);
            }
          }
        }
      }
    }

    // 4. Entrance queue: admit in arrival order while there is room; then balk anyone who has waited too long.
    while (queue.length && counts.inStore < maxConcurrent) admit(queue.shift()!);
    // Tolerance differs by mission, so check the whole queue, not just its head.
    for (let i = queue.length - 1; i >= 0; i--) {
      const a = queue[i];
      if (tEnd - a.arrivalSec > entranceWait[a.mi]) {
        queue.splice(i, 1);
        balk(a);
      }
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
    get done() {
      return finishedFlag;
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
        .map((a) => ({ id: a.id, mission: a.mission, x: a.x, y: a.y, status: a.status as AgentStatus, target: a.target, impulse: a.mode === 'impulse', timedOut: a.timedOut }));
    },
    result(meta = {}) {
      const totalVisits = catVisits.reduce((s, v) => s + v, 0);
      const missions = {} as Record<MissionType, MissionResult>;
      MISSION_ORDER.forEach((m, mi) => {
        const pm = perMission[mi];
        missions[m] = {
          arrived: pm.arrived, entered: pm.entered, balked: pm.balked, finished: pm.finished, timeouts: pm.timeouts,
          avgTimeInStoreSec: pm.finished ? pm.timeInStoreSum / pm.finished : 0,
          avgCategoriesVisited: pm.entered ? pm.categoriesSum / pm.entered : 0,
          impulseStops: pm.impulseStops,
          avgImpulseStops: pm.entered ? pm.impulseStops / pm.entered : 0,
          conversions: pm.conversions,
        };
      });
      return {
        id: meta.id ?? `sim-${sc.id}-${seed}`,
        createdAt: meta.createdAt ?? '',
        config: { scenarioId: sc.id, layoutVersion: fp.layoutVersion, seed, durationSec, arrivalsPerHour: sc.crowd.arrivalsPerHour, maxConcurrent },
        totalVisitors: counts.entered,
        avgDwellSec: leftCount ? browseSum / leftCount : 0,
        avgUnplannedDwellSec: leftCount ? impulseSum / leftCount : 0,
        avgCategoriesVisited: leftCount ? categoriesSum / leftCount : 0,
        avgPathMetres: leftCount ? pathSum / leftCount : 0,
        categories: categories.map((c, ci) => ({
          categoryId: c.id,
          visits: catVisits[ci],
          reachPct: counts.entered ? (catReach[ci] / counts.entered) * 100 : 0,
          avgDwellSec: catVisits[ci] ? catDwell[ci] / catVisits[ci] : 0,
          trafficSharePct: totalVisits ? (catVisits[ci] / totalVisits) * 100 : 0,
          routeFailures: catFailures[ci],
          exposedShoppers: catExposed[ci],
          exposureSec: catExposure[ci],
          impulseStops: catImpulse[ci],
          stopRatePct: catExposed[ci] ? (catImpulse[ci] / catExposed[ci]) * 100 : 0,
          conversions: catConversions[ci],
          conversionRatePct: catImpulse[ci] ? (catConversions[ci] / catImpulse[ci]) * 100 : 0,
          shelfBusy: catBusy[ci],
          plannedDwellSec: catDwell[ci],
          unplannedDwellSec: catImpulseDwell[ci],
        })),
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
            missionMix: { ...sc.missionMix },
            missionParams: Object.fromEntries(MISSION_ORDER.map((m, mi) => [m, { ...params[mi] }])) as SimulationResult['meta']['params']['missionParams'],
            affinity: Object.fromEntries(MISSION_ORDER.map((m, mi) => [m, Object.fromEntries(categories.map((c, ci) => [c.id, affinity[mi][ci]]))])) as Record<MissionType, Record<string, number>>,
            categoryWeights: categories.map((c) => ({ id: c.id, name: c.name, weightPct: c.weight })),
            attractiveness: attr.map((a) => ({ ...a })),
            impulse: { ...imp, byMission: Object.fromEntries(MISSION_ORDER.map((m, mi) => [m, { ...missionImp[mi] }])) } as ImpulseSettings,
            ...(input.demand && { demand: input.demand.meta }),
            constants: {
              NAV_CELL, AGENT_RADIUS, RESULT_CELL, DENSITY_CELL, SLOWDOWN_PER_NEIGHBOUR, MIN_SPEED_FACTOR, SPEED_SPREAD, DWELL_MIN, DWELL_MAX,
              EXTRA_STOPS_MEAN, MAX_STOPS, STOP_STEP_RADIUS, PERSONAL_SPACE, SEPARATION_RADIUS, SEPARATION_SPEED, SEPARATION_MAX_STEP, KEEP_LEFT,
              TIMEOUT_FACTOR, DEFAULT_ENTRANCE_WAIT_SEC, DRAIN_LIMIT_SEC, SEPARATION_ON: separationOn ? 1 : 0,
            },
          },
        },
        grids: { cell: RESULT_CELL, cols: rCols, rows: rRows, footfall: [...footfall], dwell: [...dwellGrid], congestion: [...congGrid], exposure: [...exposureGrid] },
      };
    },
  };
  return sim;
}
