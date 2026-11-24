import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { addZone, addZoneRect, copyMoved, deleteSelection, duplicateSelection, moveZones, patchZone, zoneAroundObjects } from '../editor/actions';
import { fixtureZone } from '../domain/geometry';
import type { Zone } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

const fp = () => useProject.getState().project.floorPlan;
const past = () => useProject.getState().past.length;
const zone = (id: string) => fp().zones.find((z) => z.id === id)!;
const undo = () => useProject.getState().undo();
const redo = () => useProject.getState().redo();

const RECT: Zone = { id: 'z-rect', name: 'Rect zone', categoryId: null, x: 4, y: 3, width: 2, depth: 1 };
const POLY: Zone = {
  id: 'z-poly', name: 'L zone', categoryId: null, x: 10, y: 10, width: 4, depth: 4,
  polygon: [{ x: 8, y: 8 }, { x: 12, y: 8 }, { x: 12, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 12 }, { x: 8, y: 12 }],
};

beforeEach(() => {
  useProject.getState().loadSample();
  useEditor.setState({ snap: true, tool: 'select', view: '2d', draftPath: [], extendPathId: null });
  addZone(RECT);
  addZone(POLY);
});

describe('moveZones (PLAN-4 §2.4, shared by 2D and 3D drags)', () => {
  it('moves a rectangle zone as one undo step', () => {
    const h = past();
    moveZones([RECT.id], 1.5, -0.5);
    expect(past()).toBe(h + 1);
    expect(zone(RECT.id)).toMatchObject({ x: 5.5, y: 2.5, width: 2, depth: 1 });
    undo();
    expect(zone(RECT.id)).toMatchObject({ x: 4, y: 3 });
    redo();
    expect(zone(RECT.id)).toMatchObject({ x: 5.5, y: 2.5 });
  });

  it('moves a polygon zone with its outline', () => {
    moveZones([POLY.id], 1, 2);
    const z = zone(POLY.id);
    expect([z.x, z.y]).toEqual([11, 12]);
    expect(z.polygon).toEqual(POLY.polygon!.map((q) => ({ x: q.x + 1, y: q.y + 2 })));
    undo();
    expect(zone(POLY.id).polygon).toEqual(POLY.polygon);
  });

  it('moves several zones (multi-select) as ONE undo step', () => {
    const others = fp().zones.filter((z) => z.id !== RECT.id && z.id !== POLY.id).map((z) => ({ ...z }));
    const h = past();
    moveZones([RECT.id, POLY.id], -1, 1);
    expect(past()).toBe(h + 1);
    expect([zone(RECT.id).x, zone(POLY.id).x]).toEqual([3, 9]);
    expect(fp().zones.filter((z) => z.id !== RECT.id && z.id !== POLY.id)).toEqual(others);
    undo();
    expect([zone(RECT.id).x, zone(POLY.id).x, zone(POLY.id).polygon![0].x]).toEqual([4, 10, 8]);
  });
});

describe('addZoneRect (PLAN-4 §2.4, the 2D and 3D Zone tool)', () => {
  it('adds a rectangle between two points as one undo step and selects it', () => {
    const n = fp().zones.length;
    const h = past();
    addZoneRect({ x: 2, y: 6 }, { x: 5, y: 4 });
    expect(past()).toBe(h + 1);
    expect(fp().zones.length).toBe(n + 1);
    const z = fp().zones.at(-1)!;
    expect(z).toMatchObject({ x: 3.5, y: 5, width: 3, depth: 2 });
    expect(useEditor.getState().selection).toEqual({ kind: 'zone', ids: [z.id] });
    undo();
    expect(fp().zones.length).toBe(n);
  });

  it('ignores a click or a sliver (minimum size)', () => {
    const n = fp().zones.length;
    const h = past();
    addZoneRect({ x: 2, y: 2 }, { x: 2.1, y: 2.1 });
    addZoneRect({ x: 2, y: 2 }, { x: 6, y: 2.2 });
    addZoneRect({ x: 2, y: 2 }, { x: 2.2, y: 6 });
    expect(fp().zones.length).toBe(n);
    expect(past()).toBe(h);
  });

  it('gives each new zone its own colour', () => {
    addZoneRect({ x: 1, y: 1 }, { x: 3, y: 3 });
    addZoneRect({ x: 4, y: 1 }, { x: 6, y: 3 });
    const [a, b] = fp().zones.slice(-2);
    expect(a.color).toBeTruthy();
    expect(b.color).not.toBe(a.color);
  });

  it('assigns selected fixtures by drawing a zone just around them, on top', () => {
    const cat = useProject.getState().project.context.categories[0];
    const objs = fp().objects.filter((o) => ['shelf', 'gondola'].includes(o.kind)).slice(0, 2);
    zoneAroundObjects(objs.map((o) => o.id), cat.id);
    for (const o of objs) expect(fixtureZone(o, fp().zones)?.categoryId).toBe(cat.id);
  });

  it('starts uncategorised, named by its number', () => {
    const n = fp().zones.length;
    addZoneRect({ x: 1, y: 1 }, { x: 3, y: 3 });
    expect(fp().zones.at(-1)).toMatchObject({ categoryId: null, name: `Zone ${n + 1}` });
  });
});

describe('zone edits work the same in 3D (PLAN-4 decision 1)', () => {
  it.each(['2d', '3d'] as const)('patchZone edits every Inspector field in %s, one undo step each', (view) => {
    useEditor.setState({ view });
    const cat = useProject.getState().project.context.categories[0];
    const h = past();
    patchZone(RECT.id, { name: 'Front', categoryId: cat.id, description: 'Promo', x: 6, y: 7, width: 3, depth: 2.5 });
    expect(zone(RECT.id)).toMatchObject({ name: 'Front', categoryId: cat.id, description: 'Promo', x: 6, y: 7, width: 3, depth: 2.5 });
    expect(past()).toBe(h + 1);
    undo();
    expect(zone(RECT.id)).toMatchObject({ name: 'Rect zone', categoryId: null, x: 4, y: 3, width: 2, depth: 1 });
  });

  it('a resize on release is one patchZone (x, y, width, depth) step', () => {
    useEditor.setState({ view: '3d' });
    const h = past();
    patchZone(RECT.id, { x: 4.5, y: 3, width: 3, depth: 1 });
    expect(past()).toBe(h + 1);
    expect(zone(RECT.id)).toMatchObject({ x: 4.5, width: 3 });
  });

  it('3D and 2D edits share one history (undo in either view walks back both)', () => {
    useEditor.setState({ view: '3d' });
    moveZones([RECT.id], 1, 0); // 3D drag
    useEditor.setState({ view: '2d' });
    patchZone(RECT.id, { width: 4 }); // 2D Inspector
    useEditor.setState({ view: '3d' });
    addZoneRect({ x: 1, y: 1 }, { x: 3, y: 3 }); // 3D Zone tool
    const added = fp().zones.at(-1)!.id;
    undo();
    expect(fp().zones.some((z) => z.id === added)).toBe(false);
    undo();
    expect(zone(RECT.id).width).toBe(2);
    undo();
    expect(zone(RECT.id).x).toBe(4);
  });

  it.each(['2d', '3d'] as const)('Duplicate and Delete work on zones in %s', (view) => {
    useEditor.setState({ view });
    useEditor.getState().select({ kind: 'zone', ids: [RECT.id] });
    const n = fp().zones.length;
    duplicateSelection();
    expect(fp().zones.length).toBe(n + 1);
    deleteSelection();
    expect(fp().zones.length).toBe(n);
    expect(fp().zones.some((z) => z.id === RECT.id)).toBe(true);
  });
});

describe('source checks (no React render setup in this repo)', () => {
  const files = import.meta.glob<string>('../editor/{Inspector,Canvas2D,Scene3D,Drag3D}.tsx', { query: '?raw', import: 'default', eager: true });
  const src = (f: string) => files[`../editor/${f}.tsx`] ?? '';

  it('the Inspector has no 3D read-only rule for zones', () => {
    const inspector = src('Inspector');
    expect(inspector).not.toMatch(/view\s*===\s*['"]3d['"]/);
    expect(inspector).not.toMatch(/\bro\b\s*=/);
    expect(inspector).not.toMatch(/Edit zones in 2D/);
    expect(inspector).toMatch(/patchZone\(/);
  });

  it('2D draws and moves zones through addZoneRect / moveZones', () => {
    expect(src('Canvas2D')).toMatch(/addZoneRect\(/);
    expect(src('Canvas2D')).toMatch(/moveZones\(/);
  });

  it('3D draws, moves and resizes zones through addZoneRect / moveZones / patchZone', () => {
    const scene3d = src('Scene3D') + src('Drag3D');
    expect(scene3d).toMatch(/addZoneRect\(/);
    expect(scene3d).toMatch(/moveZones\(/);
    expect(scene3d).toMatch(/patchZone\(/);
  });
});

describe('own categories in a blank store', () => {
  it('a blank project starts with no categories, and a typed name becomes one with the weights still at 100 %', () => {
    useProject.getState().newBlank();
    expect(useProject.getState().project.context.categories).toEqual([]);
    const a = useProject.getState().addCategoryNamed('Running shoes', '#123456')!;
    const b = useProject.getState().addCategoryNamed('  Apparel ')!;
    expect(useProject.getState().addCategoryNamed('running SHOES')).toBe(a); // same name: no duplicate
    const cats = useProject.getState().project.context.categories;
    expect(cats.map((c) => c.name)).toEqual(['Running shoes', 'Apparel']);
    expect(cats[0].color).toBe('#123456'); // keeps the zone's colour
    expect(cats.reduce((t, c) => t + c.weight, 0)).toBeCloseTo(100, 6);
    expect(cats.find((c) => c.id === b)!.weight).toBeCloseTo(50, 6);
  });
});

describe('Alt / Option-drag duplicates', () => {
  beforeEach(() => useProject.getState().loadSample());
  it('objects: the originals stay, copies land at the drop point, one undo step, copies selected; locked items are not copied', () => {
    const before = fp().objects;
    const free = before.filter((o) => !o.locked).slice(0, 2);
    const locked = before.find((o) => o.locked)!;
    const h = useProject.getState().past.length;
    const ids = copyMoved('object', [...free.map((o) => o.id), locked.id], 2, 1);
    expect(ids).toHaveLength(2);
    expect(useProject.getState().past.length).toBe(h + 1);
    for (const o of free) expect(fp().objects.find((q) => q.id === o.id)).toMatchObject({ x: o.x, y: o.y });
    const copies = fp().objects.filter((q) => ids.includes(q.id));
    copies.forEach((c, i) => expect(c).toMatchObject({ x: expect.closeTo(free[i].x + 2, 3), y: expect.closeTo(free[i].y + 1, 3), name: `${free[i].name} copy`, locked: false }));
    expect(useEditor.getState().selection).toEqual({ kind: 'object', ids });
  });
  it('zones copy the same way', () => {
    const z = fp().zones[0];
    const [id] = copyMoved('zone', [z.id], 0, 0.5);
    expect(fp().zones.find((q) => q.id === z.id)).toMatchObject({ y: z.y });
    expect(fp().zones.find((q) => q.id === id)).toMatchObject({ x: z.x, y: z.y + 0.5, categoryId: z.categoryId });
  });
});

describe('renaming is a label edit', () => {
  beforeEach(() => useProject.getState().loadSample());
  it('renaming a zone keeps the layout version (results stay up to date) but is undoable; a category change bumps it', () => {
    const z = fp().zones[0];
    const v = fp().layoutVersion;
    const h = useProject.getState().past.length;
    patchZone(z.id, { name: 'Front counter area' });
    expect(fp().layoutVersion).toBe(v);
    expect(useProject.getState().past.length).toBe(h + 1);
    patchZone(z.id, { categoryId: fp().zones[1].categoryId });
    expect(fp().layoutVersion).toBe(v + 1);
  });
});

describe('Continue to Scenario', () => {
  it('turns on only once a zone has a category of products sold', async () => {
    const { hasCategorisedZone } = await import('../domain/progress');
    useProject.getState().newBlank();
    expect(hasCategorisedZone(useProject.getState().project)).toBe(false);
    addZoneRect({ x: 1, y: 1 }, { x: 4, y: 4 }); // a zone with no category yet
    expect(hasCategorisedZone(useProject.getState().project)).toBe(false);
    const id = useProject.getState().addCategoryNamed('Running shoes')!;
    patchZone(fp().zones[0].id, { categoryId: id });
    expect(hasCategorisedZone(useProject.getState().project)).toBe(true);
  });
});

describe('zone names label categories', () => {
  it('a category is labelled by its zone name(s); without a zone, by its own name', async () => {
    const { zoneLabel } = await import('../domain/categories');
    const zones = [
      { categoryId: 'c1', name: 'Front' }, { categoryId: 'c1', name: 'Window' }, { categoryId: 'c1', name: 'Front' }, { categoryId: 'c2', name: 'Back' },
    ];
    expect(zoneLabel('c1', zones)).toBe('Front, Window');
    expect(zoneLabel('c2', zones)).toBe('Back');
    expect(zoneLabel('c3', zones)).toBeNull();
    expect(zoneLabel(null, zones)).toBeNull();
  });
});
