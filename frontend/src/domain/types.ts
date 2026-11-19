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

export interface StoreContext {
  country: 'Singapore';
  mrtStation: string | null;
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
  reachPct: number;
  avgDwellSec: number;
  trafficSharePct: number;
}

export interface SimulationResult {
  id: ID;
  config: SimulationConfiguration;
  createdAt: string;
  totalVisitors: number;
  avgDwellSec: number;
  avgCategoriesVisited: number;
  avgPathMetres: number;
  categories: CategoryResult[];
  /** Footfall/dwell/congestion grids (row-major), cell size in metres. */
  grids: { cell: number; cols: number; rows: number; footfall: number[]; dwell: number[]; congestion: number[] };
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
