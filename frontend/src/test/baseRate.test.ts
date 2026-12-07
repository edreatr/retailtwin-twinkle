import { describe, expect, it } from 'vitest';
import { CROWD_RATIO, crowdArrivals, MALL_REFERENCE, MALL_VISITS_PER_STORE_HOUR, SITE_BASE } from '../domain/baseRate';
import { createScenario, OLD_CROWD_ARRIVALS, withSiteCrowd } from '../domain/missions';
import { REFS } from '../domain/sources';
import { SITE_ORDER } from '../domain/site';

describe('starting shoppers an hour, by store setting', () => {
  it('the mall reference comes from Frasers mall traffic × stores per trip', () => {
    // Causeway Point 27.3 M / 225 stores and Hougang Mall 10.9 M / 92 stores, over 12 h a day: both about 27.
    expect(MALL_VISITS_PER_STORE_HOUR).toBeGreaterThan(26);
    expect(MALL_VISITS_PER_STORE_HOUR).toBeLessThan(29);
    expect(MALL_REFERENCE).toBe(85);
    expect(SITE_BASE.mall.normal).toBe(MALL_REFERENCE);
  });

  it('every setting steps a little from the reference, cites real sources and explains itself', () => {
    for (const k of SITE_ORDER) {
      const b = SITE_BASE[k];
      expect(Math.abs(b.normal - MALL_REFERENCE)).toBeLessThanOrEqual(10);
      expect(b.sources.length).toBeGreaterThan(0);
      for (const r of b.sources) expect(REFS[r]).toBeDefined();
      expect(b.why).toContain(String(MALL_REFERENCE));
    }
    expect(SITE_BASE.neighbourhood.normal).toBeLessThan(SITE_BASE.mall.normal);
    expect(SITE_BASE.attraction.normal).toBeGreaterThan(SITE_BASE.mall.normal);
    expect(SITE_BASE.street.normal).toBe(SITE_BASE.mall.normal); // Teller 2008: streets and malls judged alike
  });

  it('the data minimums sit below the figures used, as a check', () => {
    for (const k of ['attraction', 'mrt', 'neighbourhood'] as const) {
      const floor = Number(/at least (\d+)/.exec(SITE_BASE[k].floor ?? '')?.[1]);
      expect(floor).toBeGreaterThan(0);
      expect(floor).toBeLessThan(SITE_BASE[k].normal);
    }
  });

  it('busy is 1.6 times (the busiest-day ceiling) and quiet a third of a normal day, rounded to 5', () => {
    expect(CROWD_RATIO.high).toBe(1.6);
    expect(crowdArrivals('high', 'mall')).toBe(135);
    expect(crowdArrivals('low', 'mall')).toBe(30);
    expect(crowdArrivals('moderate', null)).toBe(SITE_BASE.other.normal);
  });

  it('a built-in crowd follows the setting; a crowd that is someone\'s own does not', () => {
    const sc = createScenario('normal', 1);
    expect(withSiteCrowd(sc, 'neighbourhood').crowd.arrivalsPerHour).toBe(SITE_BASE.neighbourhood.normal);
    // An older save still on 90 moves to the setting's figure.
    const old = { ...sc, crowd: { ...sc.crowd, arrivalsPerHour: OLD_CROWD_ARRIVALS.moderate } };
    expect(withSiteCrowd(old, 'mall').crowd.arrivalsPerHour).toBe(SITE_BASE.mall.normal);
    // Typed, observed, AI-suggested or client-form crowds stay.
    expect(withSiteCrowd({ ...sc, crowd: { level: 'custom', arrivalsPerHour: 85 } }, 'office').crowd.arrivalsPerHour).toBe(85);
    expect(withSiteCrowd({ ...sc, crowd: { ...sc.crowd, source: 'observed' } }, 'office').crowd.arrivalsPerHour).toBe(sc.crowd.arrivalsPerHour);
    expect(withSiteCrowd({ ...sc, from: { crowd: { kind: 'client-form' } } } as never, 'office')).toEqual({ ...sc, from: { crowd: { kind: 'client-form' } } });
  });
});
