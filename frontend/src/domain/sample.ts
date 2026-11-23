import { CATALOGUE } from './catalogue';
import { CATEGORY_COLORS, uid } from './categories';
import { createScenario } from './missions';
import { SCHEMA_VERSION, type Category, type FloorPlan, type FloorPlanObject, type ObjectKind, type Project, type Zone } from './types';

const W = 24;
const D = 16;
const WALL_H = 3.2;

export function makeObject(kind: ObjectKind, x: number, y: number, over: Partial<FloorPlanObject> = {}): FloorPlanObject {
  const c = CATALOGUE[kind];
  const permanent = ['wall', 'door', 'entrance', 'exit', 'window', 'pillar'].includes(kind);
  return {
    id: uid('obj'),
    kind,
    name: c.label,
    x,
    y,
    rotation: 0,
    width: c.width,
    depth: c.depth,
    height: c.height,
    locked: permanent,
    visible: true,
    permanent,
    provenance: 'user',
    ...over,
  };
}

export function emptyFloorPlan(name = 'Untitled floor plan', widthM = 20, depthM = 12): FloorPlan {
  return {
    id: uid('fp'),
    name,
    widthM,
    depthM,
    wallHeight: WALL_H,
    objects: [],
    zones: [],
    walkpaths: [],
    underlay: null,
    source: { type: 'blank', fileName: null, status: 'none', scaleConfirmed: false, notes: [] },
    layoutVersion: 1,
  };
}

/** A 24 m × 16 m beauty store. SEEDED DEMONSTRATION DATA — not a real store. */
export function buildSampleProject(): Project {
  // Built-in demo categories: the Design picker hides them unless a zone already uses them.
  const cats: Category[] = [
    { id: 'cat-skincare', name: 'Skincare', color: CATEGORY_COLORS[0], weight: 35, builtIn: true },
    { id: 'cat-makeup', name: 'Makeup', color: CATEGORY_COLORS[1], weight: 25, builtIn: true },
    { id: 'cat-fragrance', name: 'Fragrance', color: CATEGORY_COLORS[2], weight: 20, builtIn: true },
    { id: 'cat-haircare', name: 'Haircare', color: CATEGORY_COLORS[3], weight: 12, builtIn: true },
    { id: 'cat-wellness', name: 'Wellness', color: CATEGORY_COLORS[4], weight: 8, builtIn: true },
  ];
  const objs: FloorPlanObject[] = [];
  const add = (kind: ObjectKind, x: number, y: number, over: Partial<FloorPlanObject> = {}) => {
    objs.push(makeObject(kind, x, y, { provenance: 'sample', ...over }));
  };
  const wall = (x: number, y: number, len: number, rotation: number, name: string) =>
    add('wall', x, y, { width: len, depth: 0.2, rotation, height: WALL_H, name });

  // Outer walls (south wall is split around entrance 7.5–10.5 and exit 13.8–16.2).
  wall(12, 0, W + 0.2, 0, 'North wall');
  wall(0, D / 2, D, 90, 'West wall');
  wall(W, D / 2, D, 90, 'East wall');
  wall(3.75, D, 7.5, 0, 'South wall A');
  wall(12.15, D, 3.3, 0, 'South wall B');
  wall(20.1, D, 7.8, 0, 'South wall C');
  // Stockroom (north-east corner).
  wall(19, 2.5, 5, 90, 'Stockroom wall (W)');
  wall(21.5, 5, 5, 0, 'Stockroom wall (S)');
  add('entrance', 9, D, { width: 3, name: 'Main entrance' });
  add('exit', 15, D, { width: 2.4, name: 'Exit' });
  add('window', 3.75, D, { width: 4.5, name: 'Shopfront window A' });
  add('window', 20.1, D, { width: 5, name: 'Shopfront window B' });
  for (const [x, y] of [[8, 6.5], [8, 12.5], [16, 6.5], [16, 12]]) add('pillar', x, y, { name: 'Structural pillar' });

  const shelf = (x: number, y: number, rot: number, n: string) => add('shelf', x, y, { rotation: rot, name: n });
  const gond = (x: number, y: number, rot: number, n: string) => add('gondola', x, y, { rotation: rot, name: n });

  // Skincare (west, upper)
  [1.5, 2.8, 4.1, 5.4, 6.7].forEach((y, i) => shelf(0.55, y, 270, `Skincare wall bay ${i + 1}`));
  gond(3.6, 2.4, 90, 'Skincare island 1');
  gond(3.6, 5.6, 90, 'Skincare island 2');
  // Makeup (north)
  for (let i = 0; i < 7; i++) shelf(8 + 1.25 * i, 0.55, 0, `Makeup wall bay ${i + 1}`);
  gond(10, 2.6, 0, 'Makeup island 1');
  gond(14, 2.6, 0, 'Makeup island 2');
  // Fragrance (east)
  [6.9, 8.15, 9.4, 10.65].forEach((y, i) => shelf(23.45, y, 90, `Fragrance wall bay ${i + 1}`));
  gond(20.5, 7.6, 90, 'Fragrance island 1');
  gond(20.5, 10.4, 90, 'Fragrance island 2');
  add('fixture', 17.7, 9, { width: 1.2, depth: 1.2, height: 0.9, name: 'Fragrance tasting table' });
  // Haircare (west, lower)
  [10.2, 11.5, 12.8, 14.1].forEach((y, i) => shelf(0.55, y, 270, `Haircare wall bay ${i + 1}`));
  gond(3.6, 11, 90, 'Haircare island 1');
  gond(3.6, 14, 90, 'Haircare island 2');
  // Wellness (south-east)
  [18, 19.25, 20.5, 21.75].forEach((x, i) => shelf(x, 15.55, 180, `Wellness wall bay ${i + 1}`));
  gond(20, 13.6, 0, 'Wellness island');
  // Centre
  add('fixture', 11, 8.5, { width: 1.6, depth: 1.6, height: 1.0, name: 'Promo display table' });
  add('fixture', 11.5, 12.8, { width: 3, depth: 0.8, height: 1.0, name: 'Checkout counter' });

  const zone = (cat: string, name: string, x0: number, y0: number, x1: number, y1: number): Zone => ({
    id: `zone-${cat}`, name, categoryId: cat, x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0, depth: y1 - y0,
  });
  const zones: Zone[] = [
    zone('cat-skincare', 'Skincare zone', 0.3, 0.3, 7.3, 8),
    zone('cat-makeup', 'Makeup zone', 7.3, 0.3, 18.7, 4.3),
    zone('cat-fragrance', 'Fragrance zone', 15.2, 6, 23.7, 12),
    zone('cat-haircare', 'Haircare zone', 0.3, 9, 7.3, 15.7),
    zone('cat-wellness', 'Wellness zone', 17, 12.5, 23.7, 15.7),
  ];

  const fp: FloorPlan = {
    id: 'fp-sample',
    name: 'Sample beauty store (demo)',
    widthM: W,
    depthM: D,
    wallHeight: WALL_H,
    objects: objs,
    zones,
    walkpaths: [
      { id: 'path-main', name: 'Main circulation', mode: 'preferred', width: 2, nodes: [{ x: 9, y: 15.6 }, { x: 9, y: 10.5 }, { x: 9.5, y: 5.6 }, { x: 13, y: 5.6 }, { x: 15, y: 9 }] },
      { id: 'path-exit', name: 'Exit route', mode: 'preferred', width: 2, nodes: [{ x: 15, y: 9 }, { x: 14.8, y: 14 }, { x: 15, y: 15.6 }] },
    ],
    underlay: null,
    source: { type: 'sample', fileName: null, status: 'confirmed', scaleConfirmed: true, notes: ['Seeded demonstration layout (24 m × 16 m).'] },
    layoutVersion: 1,
  };

  const now = new Date().toISOString();
  const scn = createScenario('normal', 1);
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uid('prj'),
    name: 'Sample Beauty Store — Demo',
    createdAt: now,
    updatedAt: now,
    savedAt: now,
    store: { id: uid('store'), name: 'Demo Beauty Store' },
    floorPlan: fp,
    context: {
      country: 'Singapore',
      mrtStation: 'Orchard',
      retailType: 'beauty',
      retailTypeChosen: true,
      categories: cats,
      weightSource: 'illustrative-default',
      weightNote: 'Illustrative defaults for a beauty store. Not verified market data.',
    },
    scenarios: [scn],
    activeScenarioId: scn.id,
    results: [],
    sensitivity: null,
    recommendations: [],
    isDemo: true,
  };
}

export function buildBlankProject(): Project {
  const p = buildSampleProject();
  return {
    ...p,
    name: 'Untitled project',
    floorPlan: emptyFloorPlan(),
    // A blank store has no categories: the designer names their own (when assigning a zone, or in the category
    // editor) instead of inheriting the sample's beauty ones.
    context: { ...p.context, mrtStation: null, retailType: 'custom', retailTypeChosen: false, categories: [], weightSource: 'manual', weightNote: 'Your own categories. Share the weight between them, use Suggest from context, or upload counts.', aiSuggestion: null },
    isDemo: false,
  };
}
