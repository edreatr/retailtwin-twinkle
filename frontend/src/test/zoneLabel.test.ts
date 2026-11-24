import { describe, expect, it } from 'vitest';
import { zoneLabelSpot } from '../domain/zoneLabel';

const zone = { minX: 0, minY: 0, maxX: 6, maxY: 4 };
const spot = (blockers: { minX: number; minY: number; maxX: number; maxY: number }[]) => zoneLabelSpot(zone, blockers, 1.5, 0.3, 0.5, 0.1, 0.1);
const overlaps = (p: { x: number; y: number }, b: { minX: number; minY: number; maxX: number; maxY: number }) => p.x < b.maxX && p.x + 1.5 > b.minX && p.y < b.maxY && p.y + 0.3 > b.minY;

describe('zone label placement', () => {
  it('sits top-left when nothing covers it', () => {
    expect(spot([])).toEqual({ x: 0.1, y: 0.1 });
    expect(spot([{ minX: 3, minY: 2, maxX: 5, maxY: 3 }])).toEqual({ x: 0.1, y: 0.1 });
  });

  it('moves along the top row to the first clear grid spot when a shelf covers the corner', () => {
    const shelf = { minX: 0, minY: 0, maxX: 2.2, maxY: 1 };
    const p = spot([shelf]);
    expect(p).toEqual({ x: 2.6, y: 0.1 });
    expect(overlaps(p, shelf)).toBe(false);
  });

  it('drops to a lower row when the whole top is covered, and stays inside the zone', () => {
    const shelf = { minX: 0, minY: 0, maxX: 6, maxY: 1.2 };
    const p = spot([shelf]);
    expect(p).toEqual({ x: 0.1, y: 1.6 });
    expect(p.y + 0.3).toBeLessThanOrEqual(zone.maxY);
  });

  it('falls back to top-left if the zone is full', () => {
    expect(spot([{ minX: -1, minY: -1, maxX: 7, maxY: 5 }])).toEqual({ x: 0.1, y: 0.1 });
  });
});

describe('zone label placement in a short zone', () => {
  it('sits just below a wall shelf when the zone has no free grid row', () => {
    const short = { minX: 0, minY: 0, maxX: 6, maxY: 1.2 };
    const shelf = { minX: 0, minY: 0, maxX: 6, maxY: 0.5 };
    const p = zoneLabelSpot(short, [shelf], 1.5, 0.3, 1, 0.1, 0.1);
    expect(p).toEqual({ x: 0.1, y: 0.6 });
  });
});

describe('zone label when zoomed out', () => {
  it('overhangs the zone edge below the shelf rather than hiding behind it', () => {
    const short = { minX: 0, minY: 0, maxX: 6, maxY: 1.2 };
    const shelf = { minX: 0, minY: 0, maxX: 6, maxY: 0.5 };
    const p = zoneLabelSpot(short, [shelf], 2.5, 0.9, 5, 0.2, 0.2); // a label too tall to fit under the shelf
    expect(p).toEqual({ x: 0.2, y: 0.7 });
  });
});
