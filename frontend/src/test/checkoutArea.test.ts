import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { detectCheckouts, isCheckoutCategory, isCheckoutName, withDetectedCheckouts } from '../domain/checkoutArea';
import { PULL_DEFAULT } from '../domain/categories';
import { categoriesRequest } from '../domain/categoryEstimate';
import { makeObject } from '../domain/sample';
import type { Zone } from '../domain/types';
import { syncZoneCategories } from '../domain/zoneCategories';
import { useProject } from '../store/projectStore';

const zone = (id: string, name: string, x: number, y: number, w = 4, d = 3): Zone => ({ id, name, categoryId: null, x, y, width: w, depth: d });

describe('checkout names', () => {
  it('reads cashier words as whole words only', () => {
    for (const n of ['Cashier', 'Checkout', 'Check-out', 'Cash wrap', 'Cashwrap', 'Tills', 'POS', 'Point of sale', 'Payment counter', 'Kasir']) expect(isCheckoutName(n), n).toBe(true);
    for (const n of ['Poster wall', 'Position', 'Skincare', 'Counter display', 'Tiller', 'Discovery']) expect(isCheckoutName(n), n).toBe(false);
  });
});

describe('a checkout area is not a zone people come for', () => {
  it('its category is a service with no pull, kept out of the AI estimate; renamed, it is an ordinary zone again', () => {
    const r = syncZoneCategories([zone('z1', 'Skincare', 3, 3), zone('z2', 'Cashier', 10, 3)], []);
    const cashier = r.categories.find((c) => c.name === 'Cashier')!;
    expect(cashier).toMatchObject({ checkoutArea: true, role: 'service', weight: 0 });
    expect(isCheckoutCategory(cashier)).toBe(true);
    expect(r.categories.find((c) => c.name === 'Skincare')!.weight).toBe(PULL_DEFAULT);
    const req = categoriesRequest({ categories: r.categories, retailType: 'beauty' } as never);
    expect(req.categories.map((c) => c.name)).toEqual(['Skincare']);

    const renamed = syncZoneCategories(r.zones.map((z) => (z.id === 'z2' ? { ...z, name: 'Fragrance' } : z)), r.categories);
    const frag = renamed.categories.find((c) => c.name === 'Fragrance')!;
    expect(frag.checkoutArea).toBeUndefined();
    expect(frag.role).toBeUndefined();
    expect(frag.weight).toBe(PULL_DEFAULT);
  });
});

describe('checkout counters from the layout', () => {
  it('a counter in a cashier zone, or a fixture named as a till, becomes a checkout counter; nothing else does', () => {
    const inZone = makeObject('counter', 10, 3);
    const pos = makeObject('fixture', 2, 8, { name: 'POS unit' });
    const poster = makeObject('fixture', 4, 8, { name: 'Poster stand' });
    const gondola = makeObject('gondola', 10.5, 3.8, { width: 1.2 }); // impulse rack by the till: stays merchandise
    const { convert, add } = detectCheckouts({ objects: [inZone, pos, poster, gondola], zones: [zone('z', 'Cashier', 10, 3)] });
    expect([...convert].sort()).toEqual([inZone.id, pos.id].sort());
    expect(add).toEqual([]);
  });

  it('an empty cashier zone gets one counter at its centre, along its longer side; one that has a checkout gets none', () => {
    const fp = { objects: [], zones: [zone('z', 'Checkout', 8, 5, 2, 5)], layoutVersion: 3 };
    const out = withDetectedCheckouts(fp);
    expect(out.objects).toHaveLength(1);
    expect(out.objects[0]).toMatchObject({ kind: 'checkout', x: 8, y: 5, rotation: 90 });
    expect(out.layoutVersion).toBe(4);
    expect(withDetectedCheckouts(out)).toBe(out);
  });
});

describe('naming a zone Cashier in the app', () => {
  beforeEach(() => useProject.getState().newBlank());

  it('adds a checkout counter once; deleting it is the designer\'s call', () => {
    const st = useProject.getState();
    st.editLayout((l) => ({ ...l, zones: [...l.zones, zone('zc', 'Zone 9', 6, 6)] }));
    const count = () => useProject.getState().project.floorPlan.objects.filter((o) => o.kind === 'checkout').length;
    const before = count();
    st.editLayout((l) => ({ ...l, zones: l.zones.map((z) => (z.id === 'zc' ? { ...z, name: 'Cashier' } : z)) }));
    expect(count()).toBe(before + 1);
    const added = useProject.getState().project.floorPlan.objects.find((o) => o.kind === 'checkout' && o.name.includes('Cashier'))!;
    st.editLayout((l) => ({ ...l, objects: l.objects.filter((o) => o.id !== added.id) }));
    st.editLayout((l) => ({ ...l, zones: l.zones.map((z) => (z.id === 'zc' ? { ...z, description: 'tills and queue' } : z)) }));
    expect(count()).toBe(before);
  });
});

describe('an empty cashier zone gets a row of tills', () => {
  it('one per 3 m of its longer side (at most 6), inside the zone; a saved v14 plan is checked once on load', async () => {
    const fp = { objects: [], zones: [zone('c', 'Cashier', 20, 10, 10, 3)], layoutVersion: 1 };
    const { add } = detectCheckouts(fp);
    expect(add).toHaveLength(3);
    expect(add.every((o) => o.kind === 'checkout' && Math.abs(o.x - 20) <= 5 && o.y === 10)).toBe(true);
    expect(detectCheckouts({ ...fp, zones: [zone('c', 'Cashier', 20, 10, 2, 1.5)] }).add).toHaveLength(1);
    expect(detectCheckouts({ ...fp, zones: [zone('c', 'Cashier', 20, 10, 60, 3)] }).add).toHaveLength(6);

    const { migrateV14 } = await import('../domain/migrate');
    const p = useProject.getState().project;
    const old = { ...p, floorPlan: { ...p.floorPlan, objects: p.floorPlan.objects.filter((o) => o.kind !== 'checkout'), zones: [...p.floorPlan.zones, zone('c', 'Cashier', 2, 2, 6, 2)] } };
    expect(migrateV14(old).floorPlan.objects.filter((o) => o.kind === 'checkout' && o.provenance === 'inferred' && Math.abs(o.x - 2) <= 3 && o.y === 2)).toHaveLength(2);
  });
});
