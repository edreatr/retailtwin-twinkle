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

  it('draws a new zone just around selected fixtures, on top, ready to name', () => {
    const objs = fp().objects.filter((o) => ['shelf', 'gondola'].includes(o.kind)).slice(0, 2);
    zoneAroundObjects(objs.map((o) => o.id));
    const z = fp().zones.at(-1)!;
    for (const o of objs) expect(fixtureZone(o, fp().zones)?.id).toBe(z.id);
    expect(useProject.getState().project.context.categories.some((c) => c.id === z.categoryId)).toBe(true); // its own category
  });

  it('starts named by its number, as its own category', () => {
    const n = fp().zones.length;
    addZoneRect({ x: 1, y: 1 }, { x: 3, y: 3 });
    const z = fp().zones.at(-1)!;
    expect(z.name).toBe(`Zone ${n + 1}`);
    expect(useProject.getState().project.context.categories.find((c) => c.id === z.categoryId)?.name).toBe(z.name);
  });
});

describe('zone edits work the same in 3D (PLAN-4 decision 1)', () => {
  it.each(['2d', '3d'] as const)('patchZone edits every Inspector field in %s, one undo step each', (view) => {
    useEditor.setState({ view });
    const h = past();
    patchZone(RECT.id, { name: 'Front', description: 'Promo', x: 6, y: 7, width: 3, depth: 2.5 });
    expect(zone(RECT.id)).toMatchObject({ name: 'Front', description: 'Promo', x: 6, y: 7, width: 3, depth: 2.5 });
    expect(useProject.getState().project.context.categories.find((c) => c.id === zone(RECT.id)!.categoryId)).toMatchObject({ name: 'Front', description: 'Promo' });
    expect(past()).toBe(h + 1);
    undo();
    expect(zone(RECT.id)).toMatchObject({ name: 'Rect zone', x: 4, y: 3, width: 2, depth: 1 });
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
  const actionsSrc = Object.values(import.meta.glob<string>('../editor/actions.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? '';

  it('the Inspector has no 3D read-only rule for zones', () => {
    const inspector = src('Inspector');
    expect(inspector).not.toMatch(/view\s*===\s*['"]3d['"]/);
    expect(inspector).not.toMatch(/\bro\b\s*=/);
    expect(inspector).not.toMatch(/Edit zones in 2D/);
    expect(inspector).toMatch(/patchZone\(/);
  });

  // Both views draw through the shared addZoneShape (rectangles go on to addZoneRect) and addZoneCorner, so they share undo.
  it('2D draws and moves zones through addZoneShape / addZoneCorner / moveZones', () => {
    expect(src('Canvas2D')).toMatch(/addZoneShape\(/);
    expect(src('Canvas2D')).toMatch(/addZoneCorner\(/);
    expect(src('Canvas2D')).toMatch(/moveZones\(/);
    expect(actionsSrc).toMatch(/if \(shape === 'rect'\) return addZoneRect\(/);
  });

  it('3D draws, moves and resizes zones through addZoneShape / addZoneCorner / moveZones / patchZone', () => {
    const scene3d = src('Scene3D') + src('Drag3D');
    expect(scene3d).toMatch(/addZoneShape\(/);
    expect(scene3d).toMatch(/addZoneCorner\(/);
    expect(scene3d).toMatch(/moveZones\(/);
    expect(scene3d).toMatch(/patchZone\(/);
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
    const copy = fp().zones.find((q) => q.id === id)!;
    expect(copy).toMatchObject({ x: z.x, y: z.y + 0.5, name: `${z.name} copy` });
    expect(copy.categoryId).not.toBe(z.categoryId); // a differently named zone is its own category
  });
});

describe('renaming is a label edit', () => {
  beforeEach(() => useProject.getState().loadSample());
  it('renaming a zone keeps the layout version but is undoable', () => {
    const z = fp().zones[0];
    const v = fp().layoutVersion;
    const h = useProject.getState().past.length;
    patchZone(z.id, { name: 'Front counter area' });
    expect(fp().layoutVersion).toBe(v);
    expect(useProject.getState().past.length).toBe(h + 1);
  });
});

describe('Continue to Scenario', () => {
  it('needs a zone, and every zone named or described before the AI can estimate', async () => {
    const { hasCategorisedZone } = await import('../domain/progress');
    const { canEstimate } = await import('../domain/categoryEstimate');
    useProject.getState().newBlank();
    useProject.getState().patchContext({ retailType: 'custom', retailTypeChosen: true, customStoreType: 'Coffee gear shop' });
    expect(hasCategorisedZone(useProject.getState().project)).toBe(false);
    addZoneRect({ x: 1, y: 1 }, { x: 4, y: 4 });
    expect(hasCategorisedZone(useProject.getState().project)).toBe(true);
    expect(canEstimate(useProject.getState().project.context)).toBe(false); // just "Zone 1"
    patchZone(fp().zones[0].id, { description: 'new arrivals, new equipment' });
    expect(canEstimate(useProject.getState().project.context)).toBe(true);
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
