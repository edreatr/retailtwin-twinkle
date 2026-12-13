import { describe, expect, it } from 'vitest';
import { syncZoneCategories, zoneUntold } from '../domain/zoneCategories';
import type { Category, Zone } from '../domain/types';

const zone = (id: string, name: string, extra: Partial<Zone> = {}): Zone => ({ id, name, categoryId: null, x: 1, y: 1, width: 2, depth: 2, color: `#${id}`, ...extra });

describe('zones are the categories', () => {
  it('each zone becomes a category with its name, colour and description', () => {
    const r = syncZoneCategories([zone('a1', 'Discovery zone', { description: 'new arrivals, new equipment' }), zone('b2', 'Checkout')], []);
    expect(r.categories.map((c) => [c.name, c.color, c.description])).toEqual([['Discovery zone', '#a1', 'new arrivals, new equipment'], ['Checkout', '#b2', undefined]]);
    expect(r.zones.map((z) => z.categoryId)).toEqual(r.categories.map((c) => c.id));
    // A typical pull until the AI estimates it; a checkout area has none (shoppers pay there, nobody comes for it).
    expect(r.categories.map((c) => c.weight)).toEqual([5, 0]);
  });

  it('zones with the same name share one category; a zone that goes takes its category with it', () => {
    const r = syncZoneCategories([zone('a1', 'Snacks', { description: 'chips' }), zone('b2', ' snacks ', { description: 'drinks' })], []);
    expect(r.categories).toHaveLength(1);
    expect(r.categories[0].description).toBe('chips; drinks');
    expect(r.zones[0].categoryId).toBe(r.zones[1].categoryId);
    const gone = syncZoneCategories([r.zones[0]], r.categories);
    expect(gone.categories).toHaveLength(1);
    expect(syncZoneCategories([], r.categories).categories).toEqual([]);
  });

  it('a rename keeps the category and its estimate; nothing changed returns the same objects', () => {
    const first = syncZoneCategories([zone('a1', 'Powder')], []);
    const est: Category[] = first.categories.map((c) => ({ ...c, weight: 100, dwellBaseline: { value: 90, status: 'ai-suggested', cite: null, note: '' } }));
    const same = syncZoneCategories(first.zones, est);
    expect(same.categories).toBe(est);
    expect(same.zones).toBe(first.zones);
    const renamed = syncZoneCategories([{ ...first.zones[0], name: 'Matcha powder' }], est);
    expect(renamed.categories[0]).toMatchObject({ id: est[0].id, name: 'Matcha powder', dwellBaseline: { value: 90 } });
  });

  it('a default-named zone with no description tells the AI nothing', () => {
    expect(zoneUntold({ name: 'Zone 3' })).toBe(true);
    expect(zoneUntold({ name: 'Zone 3', description: 'tea sets' })).toBe(false);
    expect(zoneUntold({ name: 'Tea sets' })).toBe(false);
  });
});
