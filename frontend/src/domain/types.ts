/**
 * Shared domain model. All geometry is in METRES, in a plan coordinate system where
 * +x is east and +y is south (screen-down). Rotation is in degrees, clockwise.
 * The 2D editor, 3D renderer, navigation grid and simulation all derive from this model.
 */

export type ID = string;

export const SCHEMA_VERSION = 1;

/** Where a piece of data came from — used to label demo data, inferred geometry and user input. */
export type Provenance = 'sample' | 'imported' | 'inferred' | 'user';

export type ObjectKind =
  | 'wall'
  | 'door'
  | 'entrance'
  | 'exit'
  | 'window'
  | 'pillar'
  | 'shelf'
  | 'gondola'
  | 'fixture'
  | 'table'
  | 'counter';

/** Every store element is an oriented box: centre (x,y), width along local x, depth along local y. */
export interface FloorPlanObject {
  id: ID;
  kind: ObjectKind;
  name: string;
  x: number;
  y: number;
  rotation: number;
  width: number;
  depth: number;
  height: number;
  locked: boolean;
  visible: boolean;
  /** Permanent architecture (walls, pillars, openings) is locked by default to avoid accidental moves. */
  permanent: boolean;
  provenance: Provenance;
  /** Import confidence 0-1; below LOW_CONFIDENCE the item is flagged for checking. */
  confidence?: number;
  /** Gondola body finish (PLAN-7); missing = 'light'. Size is derived from W/D/H, see domain/gondola.ts. */
  finish?: 'light' | 'mid' | 'graphite';
}

export const LOW_CONFIDENCE = 0.6;

/** Merchandising fixtures — a narrowed view of FloorPlanObject. Their category (and colour) comes from the zone they stand in. */
export type Fixture = FloorPlanObject & { kind: 'shelf' | 'gondola' | 'fixture' | 'table' | 'counter' };

export interface Zone {
  id: ID;
  name: string;
  categoryId: ID | null;
  /** Axis-aligned rectangle, centre + size. */
  x: number;
  y: number;
  width: number;
  depth: number;
  /** Optional outline in absolute metres; x/y/width/depth stay as its bounding box. */
  polygon?: { x: number; y: number }[];
  confidence?: number;
  /** Free text, edited in the 2D Inspector. */
  description?: string;
  /** Category name read from the imported file. Shown as a hint; never applied automatically. */
  suggestedCategory?: string | null;
}

export type WalkpathMode = 'preferred' | 'restricted' | 'blocked';

export interface Walkpath {
  id: ID;
  name: string;
  mode: WalkpathMode;
  nodes: { x: number; y: number }[];
  /** Corridor width in metres. */
  width: number;
}

export interface Underlay {
  dataUrl: string;
  fileName: string;
  /** Real-world width the image spans, metres (set via two-point calibration). */
  widthM: number;
  /** Image intrinsic size, px. */
  pxWidth: number;
  pxHeight: number;
  opacity: number;
  offsetX: number;
  offsetY: number;
}

export type ImportSourceType = 'sample' | 'blank' | 'dxf' | 'svg' | 'png' | 'jpg' | 'pdf' | 'glb' | 'obj';

export interface ImportSource {
  type: ImportSourceType;
  fileName: string | null;
  /** 'confirmed' means the user has explicitly confirmed the import step. */
  status: 'none' | 'pending' | 'confirmed';
  scaleConfirmed: boolean;
  notes: string[];
}

export interface FloorPlan {
  id: ID;
  name: string;
  /** Overall plan bounds in metres (origin at top-left). */
  widthM: number;
  depthM: number;
  wallHeight: number;
  objects: FloorPlanObject[];
  zones: Zone[];
  walkpaths: Walkpath[];
  underlay: Underlay | null;
  source: ImportSource;
  /** Incremented whenever the layout changes; scenarios/results reference it. */
  layoutVersion: number;
}

export interface Category {
  id: ID;
  name: string;
  color: string;
  /** Relative attractiveness weight, percent (0-100). Total is expected to be 100. */
  weight: number;
}

export type RetailType = 'beauty' | 'electronics' | 'fashion' | 'grocery' | 'lifestyle' | 'custom';

/** Kind of location, which shapes arrivals and the mission mix (see domain/demand.ts). */
export type AreaType = 'shopping' | 'cbd' | 'regional' | 'tourist' | 'heartland' | 'general';

export interface StoreContext {
  country: 'Singapore';
  mrtStation: string | null;
  /** Area type override; missing / null = detected from the MRT station. */
  areaType?: AreaType | null;
  /** Store opening hours (clock hours, close exclusive). Missing = 10–22. */
  openingHours?: { open: number; close: number };
  retailType: RetailType;
  categories: Category[];
  weightSource: 'illustrative-default' | 'manual' | 'uploaded' | 'ai-suggested';
  weightNote: string;
}

export interface Store {
  id: ID;
  name: string;
}

export type MissionType = 'quick' | 'considered' | 'exploratory' | 'social';

/** Documented initial behavioural parameters for one mission type. See domain/missions.ts. */
export interface MissionParams {
  /** Destination utility coefficients: U = a*Attr + b*Pref - g*Travel + d*Discovery - e*Congestion */
  alpha: number;
  beta: number;
  gamma: number;
  delta: number;
  eta: number;
  /** 0-1: tendency to explore unfamiliar categories. */
  exploration: number;
  /** Metres a shopper is willing to travel to a destination before utility drops sharply. */
  distanceTolerance: number;
  /** m/s free-flow walking speed. */
  walkingSpeed: number;
  /** Mean dwell time per category visit, seconds. */
  dwellMeanSec: number;
  /** Seconds the shopper tolerates waiting in a queue. */
  queueToleranceSec: number;
  /** 0-1: how strongly the shopper heads straight to a target. */
  goalDirectedness: number;
  /** Mean number of categories visited per trip. */
  categoriesMean: number;
  /** Softmax temperature for destination choice (higher = more random). Missing = 1. */
  temperature?: number;
}

export interface ShopperMission {
  type: MissionType;
  label: string;
  color: string;
  description: string;
}

export type DayType = 'weekday' | 'weekend' | 'custom';
export type DurationKind = 'hour' | 'several' | 'day' | 'week' | 'custom';
export type CrowdLevel = 'low' | 'moderate' | 'high' | 'custom';
export type ScenarioPreset = 'normal' | 'promo' | 'collab' | 'festive' | 'custom';

export interface Scenario {
  id: ID;
  name: string;
  preset: ScenarioPreset;
  /** Percent per mission; must total 100. */
  missionMix: Record<MissionType, number>;
  missionMixSource: 'illustrative-preset' | 'manual' | 'uploaded' | 'ai-suggested';
  missionParams: Record<MissionType, MissionParams>;
  dayType: DayType;
  duration: { kind: DurationKind; hours: number };
  /** Clock hour the run starts at, for 1-hour / several-hour / custom runs. Missing = opening time. */
  startHour?: number;
  /** Adjust arrivals and mix for location, day type and time of day. Missing = true. False = flat arrivals, preset mix. */
  adjustForContext?: boolean;
  crowd: { level: CrowdLevel; arrivalsPerHour: number };
  /** Hard cap on concurrent shoppers (store capacity). */
  maxConcurrent: number;
  seed: number;
  deterministic: boolean;
  notes: string;
  /** Layout version this scenario was last configured against. */
  layoutVersion: number;
}

export type AgentStatus = 'entering' | 'moving' | 'browsing' | 'queueing' | 'exiting' | 'done';

export interface ShopperAgent {
  id: ID;
  mission: MissionType;
  spawnTimeSec: number;
  speed: number;
  x: number;
  y: number;
  destinationCategoryId: ID | null;
  plannedPath: { x: number; y: number }[];
  visitedCategoryIds: ID[];
  dwellRemainingSec: number;
  status: AgentStatus;
}

export interface SimulationConfiguration {
  scenarioId: ID;
  layoutVersion: number;
  seed: number;
  durationSec: number;
  arrivalsPerHour: number;
  maxConcurrent: number;
}

export interface CategoryResult {
  categoryId: ID;
  /** Completed browsing visits to this category. */
  visits: number;
  /** % of shoppers who entered the store and visited this category at least once. */
  reachPct: number;
  /** Mean browsing seconds per visit. */
  avgDwellSec: number;
  /** Share of all visits, %. */
  trafficSharePct: number;
  /** Times this category was chosen but had no walkable route from where the shopper stood. */
  routeFailures: number;
  /** Shoppers who saw this category while walking (each counted once). */
  exposedShoppers: number;
  /** Exposure accumulated while walking: seconds × Attractiveness × proximity weight. */
  exposureSec: number;
  /** Unplanned stops triggered by exposure. */
  impulseStops: number;
  /** impulseStops / exposedShoppers, %. */
  stopRatePct: number;
  /** Unplanned stops that turned into a full visit (also counted in `visits`). */
  conversions: number;
  /** conversions / impulseStops, %. */
  conversionRatePct: number;
  /** An unplanned stop was triggered but no visible browse spot was free. */
  shelfBusy: number;
  /** Browsing seconds in full visits (planned and converted). */
  plannedDwellSec: number;
  /** Browsing seconds in unplanned stops. */
  unplannedDwellSec: number;
}

/** Summary of the demand a run used, kept in its result. */
export interface DemandMeta {
  area: AreaType;
  window: string;
  opening: { open: number; close: number };
  expectedVisitors: number;
  /** Expected arrivals per simulated hour, with the day and clock hour it stands for. */
  hourly: { day: number; dayName: string; hour: number; rate: number }[];
  mixByDay: Partial<Record<'weekday' | 'weekend', Record<MissionType, number>>>;
  signature: string;
}

export interface ImpulseSettings {
  baseRate: number;
  viewDistance: number;
  coneDeg: number;
  revisitNovelty: number;
  cooldownSec: number;
  dwellMin: number;
  dwellMax: number;
  byMission: Record<MissionType, { maxStops: number; conversion: number }>;
}

/** Every shopper is in exactly one of balked / finished / inStore / waiting; the four always sum to `arrived`. */
export interface SimulationCounts {
  arrived: number;
  /** Admitted into the store (passed the entrance queue). */
  entered: number;
  /** Gave up waiting at the entrance because the store was at maxConcurrent. */
  balked: number;
  /** Left through an exit (or an entrance when the plan has no exit). */
  finished: number;
  inStore: number;
  /** In the entrance queue right now. */
  waiting: number;
  /** Destination choices that had no walkable route; the shopper chose again or left. */
  routeFailures: number;
  /** Destination choices where every browse spot was taken; the shopper chose another category instead. */
  crowdedSkips: number;
  /** Unplanned stops (all categories). */
  impulseStops: number;
  /** Unplanned stops that became full visits. */
  conversions: number;
  /** Unplanned stops that could not happen because no visible spot was free. */
  shelfBusy: number;
  /** Shoppers sent to the exit after exceeding their maximum time in store. */
  timeouts: number;
  /** Shoppers removed by the engine's drain safety limit or because no exit could be reached (should be 0). */
  stuck: number;
}

export interface MissionResult {
  arrived: number;
  entered: number;
  balked: number;
  finished: number;
  timeouts: number;
  /** Mean seconds between entering and leaving, over finished shoppers. */
  avgTimeInStoreSec: number;
  avgCategoriesVisited: number;
  impulseStops: number;
  /** Unplanned stops per entered shopper. */
  avgImpulseStops: number;
  conversions: number;
}

/** Everything needed to see what produced a result, and to flag it as out of date after layout edits. */
export interface SimulationMeta {
  engineVersion: string;
  scenarioId: ID;
  scenarioName: string;
  layoutVersion: number;
  seed: number;
  dtSec: number;
  /** Simulated seconds including the drain after arrivals stopped. */
  simulatedSec: number;
  params: {
    missionMix: Record<MissionType, number>;
    /** Mission parameters as used, with temperature resolved. */
    missionParams: Record<MissionType, MissionParams & { temperature: number }>;
    /** Resolved affinity per mission per category id. */
    affinity: Record<MissionType, Record<ID, number>>;
    categoryWeights: { id: ID; name: string; weightPct: number }[];
    attractiveness: { id: ID; frontageM: number; visible: boolean; score: number }[];
    /** Impulse-stop parameters as used (see DEFAULT_IMPULSE / DEFAULT_MISSION_IMPULSE). */
    impulse: ImpulseSettings;
    /** Location / day / time-of-day demand used (missing for runs with flat arrivals or from older engines). */
    demand?: DemandMeta;
    constants: Record<string, number>;
  };
}

export interface SimulationResult {
  id: ID;
  config: SimulationConfiguration;
  createdAt: string;
  /** Shoppers who entered the store. */
  totalVisitors: number;
  /** Mean total browsing seconds in full visits per entered shopper. */
  avgDwellSec: number;
  /** Mean seconds in unplanned stops per entered shopper. */
  avgUnplannedDwellSec: number;
  avgCategoriesVisited: number;
  avgPathMetres: number;
  categories: CategoryResult[];
  counts: SimulationCounts;
  peakConcurrent: number;
  missions: Record<MissionType, MissionResult>;
  meta: SimulationMeta;
  /**
   * Row-major grids, cell size in metres. footfall = shopper entries into the cell; dwell = browsing seconds in the cell;
   * congestion = shopper-seconds spent in the cell while sharing a 1 m² density cell with at least one other shopper;
   * exposure = exposure accumulated by walkers standing in the cell (seconds × Attractiveness × proximity, summed over categories).
   */
  grids: { cell: number; cols: number; rows: number; footfall: number[]; dwell: number[]; congestion: number[]; exposure: number[] };
}

export interface Recommendation {
  id: ID;
  issue: string;
  evidence: string;
  proposal: string;
  expectedBenefit: string;
  tradeoff: string;
  confidence: 'low' | 'medium' | 'high';
}

export interface Project {
  schemaVersion: number;
  id: ID;
  name: string;
  createdAt: string;
  updatedAt: string;
  savedAt: string | null;
  store: Store;
  floorPlan: FloorPlan;
  context: StoreContext;
  scenarios: Scenario[];
  activeScenarioId: ID;
  results: SimulationResult[];
  recommendations: Recommendation[];
  /** True while the project still contains seeded demonstration data. */
  isDemo: boolean;
}

export type StageId = 'import' | 'editor' | 'context' | 'scenario' | 'simulation' | 'results';
