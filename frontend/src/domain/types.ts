import type { ModelParams, ParamValue } from './model';
import type { SiteType } from './site';

/**
 * Shared domain model. All geometry is in METRES, in a plan coordinate system where
 * +x is east and +y is south (screen-down). Rotation is in degrees, clockwise.
 * The 2D editor, 3D renderer, navigation grid and simulation all derive from this model.
 */

export type ID = string;

export const SCHEMA_VERSION = 15;

/** Where a piece of data came from — used to label demo data, inferred geometry and user input. */
export type Provenance = 'sample' | 'imported' | 'inferred' | 'user';

/** Where one pre-filled value came from (round 11): a zoning plan, the client form, or the user's own edit.
 *  Shown as a SourceChip; `file · p.page · label` is the tooltip. Lives on the value it describes (`from[key]`). */
export interface FilledFrom {
  kind: 'zoning-plan' | 'client-form' | 'user';
  file?: string;
  page?: number;
  /** The form field name (e.g. `zone.3.share_pct`) or the plan label read. */
  field?: string;
  /** Human label of the field (e.g. "Zone 3 · Share of sales %"). */
  label?: string;
  /** The raw text as the client wrote it, when it differs from the value applied (e.g. "20-30", "14%"). */
  raw?: string;
}

/** Per-key sources of a record's pre-filled values. A missing key = not pre-filled (no chip). */
export type From<K extends string> = Partial<Record<K, FilledFrom>>;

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
  | 'counter'
  | 'checkout';

/** Where an imported object came from in the original .skp: group / component indexes per level ("g3/i12"), its plan
 *  position at import, and its centre then in the model's frame (metres, x east, y south). */
export interface SourceRef {
  paths: string[];
  x: number;
  y: number;
  rotation: number;
  wx: number;
  wy: number;
}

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
  /** Real geometry from an imported 3D model (FloorPlan.model3d): drawn in 3D instead of the catalogue body. */
  mesh?: MeshRef;
  /** Imported from a .skp: which groups / components it came from and where it stood then (for SketchUp export). */
  skpSource?: SourceRef;
  /**
   * Observed fixture attractiveness multiplier (merchandising fixtures only). Missing = 1. Fill it only from observed
   * data (e.g. stop rate at this fixture ÷ store average); it is used only when the scenario turns it on.
   */
  attractiveness?: number;
  /** From an escalator in an imported 3D model (round 11): an entrance at its landing, or the wall that keeps shoppers off its run. */
  source?: 'escalator';
  /** Name / kind given by a zoning plan or client form. */
  from?: From<'name' | 'kind'>;
  /** A new fixture the AI proposed (not in the store's own file): why, and the simple shapes it is drawn from in 3D. */
  idea?: FixtureIdeaShape;
}

/** One simple shape of an AI fixture idea: centre x (along its width) and y (along its depth) from the fixture's centre, z its bottom. */
export interface IdeaPart {
  shape: 'box' | 'cylinder';
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  finish: 'body' | 'top' | 'product' | 'glass' | 'light' | 'dark';
}

export interface FixtureIdeaShape {
  why: string;
  parts: IdeaPart[];
}

export const LOW_CONFIDENCE = 0.6;

/** A node of the plan's imported model, in the object's local frame, and the size it had there (resizing scales it). */
export interface MeshRef {
  node: string;
  width: number;
  depth: number;
  height: number;
}

/** The 3D model a plan was imported from (SketchUp, COLLADA, glTF, OBJ). The GLB itself lives in IndexedDB under `asset`. */
export interface Model3dRef {
  asset: string;
  fileName: string;
  format: 'skp' | 'dae' | 'glb' | 'gltf' | 'obj';
  triangles: number;
  /** Draw the building shell from the model (walls then become invisible hit boxes). */
  showShell: boolean;
}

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
  /** Colour given when the zone is drawn, shown until it has a category (then the category's colour is used). */
  color?: string;
  /** Category name read from the imported file. Shown as a hint; never applied automatically. */
  suggestedCategory?: string | null;
  /** Brands sold in this zone (client form), sent to the zone-demand estimate. */
  brands?: string[];
  /** Staff only (e.g. BOH): simulated shoppers never enter it. */
  staffOnly?: boolean;
  /** Drawn area vs the plan's GROSS label when they differ by more than 5% ("(check)" beside the name). m². */
  areaCheck?: { drawnM2: number; labelM2: number };
  from?: From<'name' | 'description' | 'brands' | 'staffOnly'>;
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

export type ImportSourceType = 'sample' | 'blank' | 'dxf' | 'svg' | 'png' | 'jpg' | 'pdf' | 'glb' | 'gltf' | 'obj' | 'skp' | 'dae';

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
  /** Set when the plan came from a 3D model; its meshes are drawn in the 3D view. */
  model3d?: Model3dRef | null;
  /** The zoning plan's lease line (the store's own floor), in plan metres. Simulated shoppers never walk outside it
   *  (e.g. the mall corridor in front of an open shopfront); they come in at its entrances. */
  storeOutline?: { x: number; y: number }[] | null;
  source: ImportSource;
  /** Incremented whenever the layout changes; scenarios/results reference it. */
  layoutVersion: number;
}

export interface Category {
  id: ID;
  name: string;
  color: string;
  /** Relative demand weight, percent (0-100). Total is expected to be 100. */
  weight: number;
  /** Plausible range for the weight (same scale), when known; a run can use the low or high end. */
  range?: { low: number; high: number };
  /** Destination (planned) or impulse category, as suggested; informational only. */
  role?: 'destination' | 'impulse' | 'service' | 'staff';
  /** Set by the app for a checkout area (a zone named Cashier, Checkout, Till…): a service with no pull, kept out of zone
   *  demand. Renaming the zone to something else clears it. */
  checkoutArea?: boolean;
  /** Why the weight has this value: the lookup table's short justification, the AI's rationale, or the user's note. */
  rationale?: string;
  /** Sources the suggestion reported (unverified until checked). */
  sources?: string[];
  /** Web pages the AI found and cited while researching this zone's demand (real search results, with the passage used). */
  references?: SourceReference[];
  confidence?: 'low' | 'medium' | 'high';
  /** Baseline dwell per stop at this category, seconds (missing = DEFAULT_DWELL_BASELINE). */
  dwellBaseline?: ParamValue;
  /** A built-in category from a store type's lookup table (e.g. the sample's Skincare), not one the designer named.
   *  The Design page's category picker leaves these out. Cleared when the designer renames the category. */
  builtIn?: boolean;
  /** Low / high dwell baseline (seconds), used by the low and high run variants. Missing = baseline in every variant. */
  dwellRange?: { low: number; high: number };
  /** Scales the stop chance per pass at this category's fixtures; 0.5–2, default 1 (neutral). */
  stopMultiplier?: CategoryValue;
  /** What the designer knows about this category (sales share, counts, "best seller"…). The AI estimate uses it. */
  userInfo?: string;
  /** The zone's description (what it holds), sent to the AI with the name. Set from the zone(s); not edited here. */
  description?: string;
  /** The designer typed this category's popularity: an AI estimate leaves it alone. */
  weightEdited?: boolean;
  from?: From<'weight' | 'dwellBaseline' | 'role' | 'userInfo'>;
  /** What the client form replaced (e.g. the confirmed AI estimate), per `from` key: put back when a newer form leaves
   *  that field blank. */
  beforeForm?: Partial<Record<'weight' | 'dwellBaseline' | 'role', Partial<Pick<Category, 'weight' | 'range' | 'dwellBaseline' | 'dwellRange' | 'role'>>>>;
}

/** The AI estimate of every category's popularity, browse time and stop multiplier (Design page), frozen once made. */
export interface CategoriesSuggestion {
  status: 'ai-suggested' | 'default-fallback';
  categories: ContextSuggestion['categories'];
  model: string | null;
  generatedAt: string;
  inputs: { location: string | null; storeSetting: string | null; storeType: string; categories: { name: string; description?: string | null; notes?: string | null }[]; notes?: string | null };
  warnings: string[];
  error: string | null;
  /** For a custom store type: the AI's estimate of the share of shoppers who buy (walk to a checkout), percent. */
  checkoutPct?: number | null;
  checkoutRationale?: string | null;
}

/** What the last category estimate was made from (its inputs' signature) and how it went. */
export interface CategoryEstimateMeta {
  /** The designer looked at this estimate and confirmed it ("Confirm zone demand"); needed before Continue to Scenario. */
  checked?: boolean;
  signature: string;
  status: 'ai-suggested' | 'default-fallback';
  model: string | null;
  generatedAt: string;
  warnings: string[];
  error: string | null;
  /** The AI's share of shoppers who buy (percent) and why; used for a custom store type (domain/checkout.ts). */
  checkoutPct?: number | null;
  checkoutRationale?: string | null;
}

/** A per-category value with where it came from: the neutral default (assumption), an accepted AI suggestion, or observed data. */
export interface CategoryValue {
  value: number;
  status: 'assumption' | 'ai-suggested' | 'observed';
  note?: string;
}

export type RetailType = 'beauty' | 'electronics' | 'fashion' | 'grocery' | 'lifestyle' | 'custom';

/** Kind of location, which shapes arrivals and the mission mix (see domain/demand.ts). */
export type AreaType = 'shopping' | 'cbd' | 'regional' | 'tourist' | 'heartland' | 'general';

export interface StoreContext {
  country: 'Singapore';
  mrtStation: string | null;
  /** Area type override; missing / null = detected from the MRT station. */
  areaType?: AreaType | null;
  /** The store's immediate setting (inside a mall, MRT linkway…), which tilts the mix (domain/site.ts). Missing = other. */
  siteType?: SiteType;
  /** Store opening hours (clock hours, close exclusive). Missing = 10–22. */
  openingHours?: { open: number; close: number };
  retailType: RetailType;
  /** Errand / mixed / leisure, for how many shoppers come in groups; missing = from the store type. */
  storeKind?: import('./parties').StoreKind;
  /** The designer has answered "What type of store are you designing for?" on the Design page (required before
   *  Continue to Scenario). Missing on older saves = answered if a type or categories were already in place. */
  retailTypeChosen?: boolean;
  /** For Other / Custom: the designer's own description of the store type (e.g. "Running shoe specialist"); required,
   *  and sent to the AI as the store type. */
  customStoreType?: string;
  categories: Category[];
  weightSource: WeightSource;
  /** What sets a category's pull in the target draw: its zoned floor area (default; Huff 1963 used floor space as
   *  attractiveness) or the popularity percentages (table, AI, uploaded counts). */
  weightBasis?: WeightBasis;
  weightNote: string;
  /** The last AI weight suggestion for custom categories (or its fallback), kept for reproducibility. */
  aiSuggestion?: WeightSuggestion | null;
  /** The last combined Context suggestion that was applied (mix, category properties, arrivals), kept for reproducibility. */
  contextSuggestion?: ContextSuggestion | null;
  /** Store-wide information from the designer for the category estimate (e.g. a sales summary). */
  categoryNotes?: string;
  /** The last category estimate (Design page). Missing or with another signature = the categories need estimating. */
  categoryEstimate?: CategoryEstimateMeta | null;
  from?: From<'mrtStation' | 'siteType' | 'openingHours' | 'retailType' | 'customStoreType' | 'categoryNotes'>;
  /** The client form the pre-filled values came from (the newest upload wins). */
  clientForm?: { file: string; readAt: string; filled: number } | null;
}

/** A web page a zone estimate cites: found by the AI's web search (never written by the model), with the passage used. */
export interface SourceReference {
  id: number;
  title: string;
  url: string;
  quote?: string | null;
}

export type WeightBasis = 'area' | 'popularity';
export type WeightSource = 'illustrative-default' | 'manual' | 'uploaded' | 'ai-suggested' | 'default-fallback';

/** POST /api/v1/context/suggest-weights: AI weights for a store with custom categories (never behaviour values). */
export interface WeightSuggestion {
  status: 'ai-suggested' | 'default-fallback';
  categories: {
    name: string;
    weight: number;
    low: number;
    high: number;
    type: 'destination' | 'impulse';
    rationale: string;
    sources: string[];
    confidence: 'low' | 'medium' | 'high';
  }[];
  model: string | null;
  generatedAt: string;
  inputs: { location: string | null; storeType: string; categories: string[] };
  /** Why the fallback was used, when it was. */
  error: string | null;
}

/** POST /api/v1/scenario/suggest-mix: AI mission mix for a custom scenario. Location is applied separately (area table). */
/** The Context section's one Suggest action (POST /api/v1/context/suggest). */
export interface ContextSuggestion {
  status: 'ai-suggested' | 'default-fallback';
  missionMix: Record<MissionType, { base: number; low: number; high: number }>;
  mixRationale: string;
  categories: (WeightSuggestion['categories'][number] & { dwellSec: { base: number; low: number; high: number }; stopMultiplier: number; references?: SourceReference[] })[];
  arrivalsPerHour: { base: number; low: number; high: number };
  arrivalsRationale: string;
  /** Who shoppers come with, per mission (missing / null when the AI was unavailable or for older suggestions). */
  groups?: Record<MissionType, { inGroupsPct: number; avgSize: number }> | null;
  groupsRationale?: string;
  model: string | null;
  generatedAt: string;
  inputs: { location: string | null; storeSetting: string | null; storeType: string; categories: string[]; openingHours: string | null; scenarioDescription?: string | null; dayType?: 'weekday' | 'weekend' | 'custom' | null; categoryDescriptions?: (string | null)[]; storeNotes?: string | null };
  error: string | null;
}

export interface MixSuggestion {
  status: 'ai-suggested' | 'default-fallback';
  missionMix: Record<MissionType, { base: number; low: number; high: number }>;
  rationale: string;
  model: string | null;
  generatedAt: string;
  inputs: { storeType: string; scenarioName: string; description: string; dayType: 'weekday' | 'weekend' | 'custom' };
  error: string | null;
}

export interface Store {
  id: ID;
  name: string;
}

export type MissionType = 'quick' | 'considered' | 'exploratory' | 'social';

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
export type MixSource = 'survey-proxy' | 'illustrative-preset' | 'manual' | 'uploaded' | 'ai-suggested' | 'default-fallback';

export interface Scenario {
  id: ID;
  name: string;
  preset: ScenarioPreset;
  /** Percent per mission; must total 100. */
  missionMix: Record<MissionType, number>;
  missionMixSource: MixSource;
  /** Plausible low / high share per mission, when known (from an AI suggestion or data). */
  missionMixRange?: Record<MissionType, { low: number; high: number }>;
  /** Behavioural model parameters, each with its value, status, citation and note (domain/model.ts). */
  model: ModelParams;
  /** Which end of the mix and category-weight ranges a run uses. 'base' when no ranges are known. */
  inputVariant: 'low' | 'base' | 'high';
  /** Use observed per-fixture attractiveness multipliers. Off by default. */
  useFixtureAttractiveness: boolean;
  /** Replications (seeds) per full run; results report the mean and range across them. */
  replications: number;
  /** The AI suggestion this custom scenario's mix came from, kept for reproducibility. */
  aiSuggestion?: MixSuggestion | null;
  /** Who shoppers come with, per mission, when not the built-in values for the occasion: the AI's estimate (Custom) or edited. */
  groups?: { byMission: import('./parties').GroupSettings; source: 'ai-suggested' | 'manual' | 'uploaded'; rationale?: string } | null;
  dayType: DayType;
  duration: { kind: DurationKind; hours: number };
  /** Clock hour the run starts at, for 1-hour / several-hour / custom runs. Missing = opening time. */
  startHour?: number;
  /** Adjust arrivals and mix for location, day type and time of day. Missing = true. False = flat arrivals, preset mix. */
  adjustForContext?: boolean;
  /** Arrivals per hour. `source`/`range` are set when an AI suggestion was accepted (missing = an assumption). */
  crowd: { level: CrowdLevel; arrivalsPerHour: number; source?: 'assumption' | 'ai-suggested' | 'observed'; range?: { low: number; high: number } };
  /** Hard cap on concurrent shoppers (store capacity), when the designer set their own (capacitySource 'manual'). */
  maxConcurrent: number;
  /** 'fire-code' (default): floor area ÷ 5 m² per person (domain/capacity.ts); 'manual': maxConcurrent as typed.
   *  Missing on older saves: manual if maxConcurrent was changed from the old default of 60. */
  capacitySource?: 'fire-code' | 'manual';
  seed: number;
  deterministic: boolean;
  notes: string;
  /** Layout version this scenario was last configured against. */
  layoutVersion: number;
  /** `perDay`: the form's visitors a day for this scenario's day type, shown beside the app's day total (fills no field). */
  from?: From<'preset' | 'dayType' | 'window' | 'crowd' | 'missionMix' | 'groups' | 'maxConcurrent' | 'notes' | 'perDay' | 'perDayOther'>;
  /** The client form's scenario row (1-based) this scenario was filled from. */
  formRow?: number;
}

export type AgentStatus = 'entering' | 'moving' | 'browsing' | 'queueing' | 'exiting' | 'done';

export interface SimulationConfiguration {
  scenarioId: ID;
  layoutVersion: number;
  seed: number;
  durationSec: number;
  arrivalsPerHour: number;
  maxConcurrent: number;
}

/** Per-fixture output: the unit layout decisions are made on. */
/** One mission's share of a fixture's activity. */
export interface MissionFixtureStats {
  passes: number;
  plannedStops: number;
  unplannedStops: number;
  /** Shoppers of this mission who walked past the fixture at least once. */
  shoppersPassed: number;
  congestionSkips: number;
}

/** One mission's share of a category's activity. */
export interface MissionCategoryStats {
  passes: number;
  stops: number;
  unplannedStops: number;
  /** Shoppers of this mission who walked past any of the category's fixtures. */
  shoppersPassed: number;
  /** Shoppers of this mission who stopped at the category at least once. */
  shoppersStopped: number;
}

export interface FixtureResult {
  fixtureId: ID;
  name: string;
  categoryId: ID | null;
  /** Times a shopper walked into the fixture's front cells. */
  passes: number;
  /** Stops at the end of a planned target trip. */
  plannedStops: number;
  /** Stops triggered by a pass (stop roll succeeded and there was room). */
  unplannedStops: number;
  stops: number;
  /** Stops not made because the fixture already held the shopper's crowd tolerance (planned and unplanned). */
  congestionSkips: number;
  /** Mean seconds per stop. */
  avgDwellSec: number;
  /** Most shoppers stopped at the fixture at once. */
  peakOccupancy: number;
  /** No walkable front cell can be reached from an entrance. */
  unreachable: boolean;
  /** Distinct shoppers who walked past it at least once (engine 0.10.1+). */
  shoppersPassed?: number;
  /** The same counts split by mission (engine 0.10.1+). */
  byMission?: Record<MissionType, MissionFixtureStats>;
}

export interface CategoryResult {
  categoryId: ID;
  /** Shoppers who drew this category as a planned target. */
  targetDraws: number;
  /** Planned stops (target visits made). */
  visits: number;
  unplannedStops: number;
  /** All stops (planned + unplanned). */
  stops: number;
  passes: number;
  congestionSkips: number;
  /** % of entered shoppers who stopped at the category at least once. */
  reachPct: number;
  /** Distinct shoppers who walked past any of its fixtures (engine 0.10.1+). */
  shoppersPassed?: number;
  /** % of entered shoppers who walked past it: exposure, a layout result (engine 0.10.1+). */
  passedPct?: number;
  /** The same counts split by mission (engine 0.10.1+). */
  byMission?: Record<MissionType, MissionCategoryStats>;
  /** Mean seconds per stop. */
  avgDwellSec: number;
  /** Share of all stops, %. */
  trafficSharePct: number;
  /** unplannedStops / passes, %. */
  stopRatePct: number;
  /** None of the category's fixtures can be reached. */
  unreachable: boolean;
}

/** Every shopper is in exactly one of balked / finished / inStore / waiting / stuck; together they sum to `arrived`. */
export interface SimulationCounts {
  /** People who arrived (a group of three counts three). */
  arrived: number;
  /** Parties that arrived: people alone and groups, one each. */
  parties: number;
  /** People who went to a checkout counter to pay (a group counts each member). Missing in older results. */
  checkouts?: number;
  entered: number;
  /** Gave up waiting at the entrance because the store was at maxConcurrent. */
  balked: number;
  finished: number;
  inStore: number;
  waiting: number;
  /** A route to a chosen fixture could not be planned (should be 0: unreachable fixtures are never drawn). */
  routeFailures: number;
  passes: number;
  plannedStops: number;
  unplannedStops: number;
  congestionSkips: number;
  /** Shoppers sent to the exit after the maximum time in store. */
  timeouts: number;
  /** People who meant to buy but left without paying: the checkout line was longer than they would wait. Missing in older results. */
  checkoutGaveUp?: number;
  /** Removed by the drain safety limit or because no exit could be reached (should be 0). */
  stuck: number;
}

export interface MissionResult {
  arrived: number;
  entered: number;
  balked: number;
  finished: number;
  timeouts: number;
  avgTimeInStoreSec: number;
  /** Stops (planned + unplanned) per entered shopper. */
  avgStops: number;
  avgUnplannedStops: number;
  avgPathMetres: number;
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
  /** Store setting whose mix tilt was applied (missing = other / older runs). */
  site?: SiteType;
  signature: string;
}

/** Mean and range (min–max) across replications. */
export interface Stat {
  mean: number;
  min: number;
  max: number;
}

/** Summary over replications (seeds) of one run configuration. */
export type EnsembleKpi = 'visitors' | 'avgTimeInStoreMin' | 'avgStops' | 'avgUnplannedStops' | 'avgPathM' | 'peakConcurrent' | 'balked' | 'congestionSkips';
export type MissionKpi = 'visitors' | 'avgTimeInStoreMin' | 'avgStops' | 'avgUnplannedStops' | 'avgPathM';

export interface EnsembleSummary {
  seeds: number[];
  kpis: Record<EnsembleKpi, Stat>;
  fixtures: {
    fixtureId: ID;
    name: string;
    categoryId: ID | null;
    passes: Stat;
    stops: Stat;
    unplannedStops: Stat;
    congestionSkips: Stat;
    avgDwellSec: Stat;
    peakOccupancy: Stat;
    shoppersPassed?: Stat;
    /** Mean over replications, per mission. */
    byMission?: Record<MissionType, MissionFixtureStats>;
  }[];
  categories: {
    categoryId: ID;
    stops: Stat;
    visits: Stat;
    unplannedStops: Stat;
    passes: Stat;
    congestionSkips: Stat;
    trafficSharePct: Stat;
    reachPct?: Stat;
    passedPct?: Stat;
    /** Mean over replications, per mission. */
    byMission?: Record<MissionType, MissionCategoryStats>;
  }[];
  /** Per-mission KPIs over replications. */
  missions?: Record<MissionType, Record<MissionKpi, Stat>>;
  /**
   * Every replication's value, in `seeds` order, for consistency checks ("higher in 17 of 20 days"). Arrays are
   * indexed like `fixtures` / `categories` above.
   */
  perSeed?: {
    kpis: Record<EnsembleKpi, number[]>;
    missions: Record<MissionType, Record<MissionKpi, number[]>>;
    fixtures: { stops: number[]; unplannedStops: number[]; shoppersPassed: number[] }[];
    categories: { stops: number[]; unplannedStops: number[]; passedPct: number[]; reachPct: number[]; trafficSharePct: number[] }[];
  };
}

/** Everything needed to see what produced a result, and to flag it as out of date after edits. */
export interface SimulationMeta {
  engineVersion: string;
  scenarioId: ID;
  scenarioName: string;
  layoutVersion: number;
  seed: number;
  dtSec: number;
  simulatedSec: number;
  params: {
    /** Mix as used (after the low / base / high variant and normalising). */
    missionMix: Record<MissionType, number>;
    inputVariant: 'low' | 'base' | 'high';
    model: ModelParams;
    useFixtureAttractiveness: boolean;
    /** Location / day / time-of-day demand used (missing for runs with flat arrivals). */
    demand?: DemandMeta;
    /** Category weights as used (after the variant and normalising), with each category's dwell baseline. */
    weightBasis?: WeightBasis;
    categoryWeights: { id: ID; name: string; weightPct: number; areaM2?: number; dwellBaselineSec: number; stopMultiplier?: number }[];
    constants: Record<string, number>;
  };
}

/** A copy of the plan geometry a result was simulated on: enough to draw it next to a later layout. */
export interface ResultLayout {
  layoutVersion: number;
  widthM: number;
  depthM: number;
  objects: FloorPlanObject[];
  zones: Zone[];
  walkpaths: Walkpath[];
}

export interface SimulationResult {
  id: ID;
  config: SimulationConfiguration;
  createdAt: string;
  totalVisitors: number;
  /** Mean seconds stopped per entered shopper (planned + unplanned). */
  avgDwellSec: number;
  avgStops: number;
  avgUnplannedStops: number;
  avgPathMetres: number;
  fixtures: FixtureResult[];
  categories: CategoryResult[];
  counts: SimulationCounts;
  peakConcurrent: number;
  missions: Record<MissionType, MissionResult>;
  meta: SimulationMeta;
  /** Mean and range over replications. Missing for a single-seed result (e.g. from playback). */
  ensemble?: EnsembleSummary;
  /**
   * Row-major grids, cell size in metres. footfall = shopper entries into the cell; dwell = seconds stopped in the cell;
   * congestion = shopper-seconds in the cell while sharing a 1 m² cell with someone. A full run stores the mean over its
   * replications (`seeds` = how many); a single run (playback) stores that run only (`seeds` missing or 1).
   */
  grids: { cell: number; cols: number; rows: number; footfall: number[]; dwell: number[]; congestion: number[]; seeds?: number };
  /**
   * Visitors over time: people who had arrived and entered (cumulative) and people inside, at the end of every
   * `stepSec` of the arrival window, starting at 0. Over replications: the mean, with the lowest and highest arrivals.
   * Missing in results from older engines.
   */
  timeline?: { stepSec: number; arrived: number[]; entered: number[]; inStore: number[]; arrivedLow?: number[]; arrivedHigh?: number[]; seeds?: number };
  /**
   * Checkout counters (engine 0.13.0+): the share of shoppers who walk to one, people and parties who paid, the wait in
   * the queue (joining to reaching the front) and the longest queue, overall and per counter. Over replications: the
   * mean (the longest wait and queue: the largest). Not sales. Missing in older results.
   */
  checkout?: CheckoutResult;
  /** The layout the run used (added when the result is saved), so a later comparison can draw it after the plan changed. */
  layout?: ResultLayout;
}

/** Sensitivity of fixture and category rankings to ±25% changes in each assumed parameter family. */
export interface SensitivityReport {
  createdAt: string;
  engineVersion: string;
  scenarioId: ID;
  scenarioName: string;
  layoutVersion: number;
  seeds: number[];
  durationSec: number;
  factor: number;
  /** Fixture ids ranked by mean stops at the base parameters (best first). */
  baseFixtureRanking: ID[];
  baseCategoryRanking: ID[];
  rows: {
    id: string;
    label: string;
    variants: {
      direction: 'low' | 'high';
      /** Spearman rank correlation of fixture stops with the base ranking. */
      fixtureRho: number;
      categoryRho: number;
      /** The top 3 fixtures (in order) are the same as at the base. */
      top3Same: boolean;
      /** The category order is the same as at the base. */
      categoryOrderSame: boolean;
      /** fixtureRho < 0.9, or top 3 / category order changed. */
      changed: boolean;
    }[];
  }[];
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
  /** Where the project name came from (the client form's store name), for its chip. */
  nameFrom?: FilledFrom;
  createdAt: string;
  updatedAt: string;
  savedAt: string | null;
  store: Store;
  floorPlan: FloorPlan;
  context: StoreContext;
  scenarios: Scenario[];
  activeScenarioId: ID;
  results: SimulationResult[];
  /** The latest sensitivity analysis, if one was run. */
  sensitivity?: SensitivityReport | null;
  recommendations: Recommendation[];
  /** True while the project still contains seeded demonstration data. */
  isDemo: boolean;
  /** Set when the designer presses Continue to Scenario on the Design page: the Design tab is then ticked
   *  (while at least one zone still has a category). */
  designDone?: boolean;
}

export type StageId = 'import' | 'editor' | 'context' | 'scenario' | 'simulation' | 'results' | 'generate';

export interface CheckoutResult {
  rate: number;
  people: number;
  parties: number;
  avgWaitSec: number;
  maxWaitSec: number;
  peakQueue: number;
  /** People who left the line (or did not join it) without paying because it was too long. Missing in older results. */
  gaveUp?: number;
  counters: { id: string; parties: number; avgWaitSec: number; peakQueue: number }[];
  seeds?: number;
}
