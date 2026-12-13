import { describe, expect, it } from 'vitest';
import { LTA_STATION } from '../domain/ltaAreaDemand';
import { AREA_PROFILES, areaForStation, areaOf, buildDemand, clockLabel, shapeFor } from '../domain/demand';
import { createScenario, MISSION_ORDER, mixTotal } from '../domain/missions';
import { staleReasons } from '../domain/results';
import { buildSampleProject } from '../domain/sample';
import type { Project, Scenario } from '../domain/types';
import { createSimulation } from '../sim/engine';
import { buildSimInput } from '../simulation/simInput';

const ctx = (mrtStation: string | null, extra: Partial<Project['context']> = {}) => ({ mrtStation, ...extra });
// These tests exercise the location / day / time mode, which is off by default (no source); each scenario turns it on.
const scn = (patch: Partial<Scenario> = {}): Scenario => ({ ...createScenario('normal', 1), adjustForContext: true, ...patch });

describe('area types', () => {
  it('stations map to area types, with an override and a general fallback', () => {
    expect(areaForStation('Orchard')).toBe('shopping');
    expect(areaForStation('Raffles Place')).toBe('cbd');
    expect(areaForStation('Tampines')).toBe('regional');
    expect(areaForStation('HarbourFront')).toBe('tourist');
    expect(areaForStation('Bedok')).toBe('heartland');
    expect(areaForStation('Novena')).toBe('general');
    expect(areaForStation(null)).toBe('general');
    expect(areaOf({ mrtStation: 'Orchard', areaType: 'heartland' })).toBe('heartland');
  });

  it('every area has a written justification; areas leaning on public facts cite them', () => {
    for (const a of Object.values(AREA_PROFILES)) expect(a.justification.length).toBeGreaterThan(40);
    expect(AREA_PROFILES.shopping.sources.length).toBeGreaterThan(0);
    expect(AREA_PROFILES.regional.sources.length).toBeGreaterThan(0);
    for (const s of [...AREA_PROFILES.shopping.sources, ...AREA_PROFILES.regional.sources]) expect(s.url).toMatch(/^https:\/\/(www\.)?(stb|ura|visitsingapore|datamall\.lta)\./);
    // Volumes and hours are measured from LTA station data for every area; the text says so and cites it.
    for (const a of Object.values(AREA_PROFILES)) {
      expect(a.justification).toMatch(/LTA station data/);
      expect(a.sources.some((s) => s.url.startsWith('https://datamall.lta.gov.sg'))).toBe(true);
    }
  });

  it('the hourly shape averages 1 over the open hours, so the baseline means "average arrivals per open hour"', () => {
    for (const area of Object.keys(AREA_PROFILES) as (keyof typeof AREA_PROFILES)[])
      for (const kind of ['weekday', 'weekend'] as const) {
        const s = shapeFor(area, kind, { open: 10, close: 22 });
        const mean = s.slice(10, 22).reduce((a, b) => a + b, 0) / 12;
        expect(mean).toBeCloseTo(1, 9);
      }
  });
});

describe('demand for a run', () => {
  it('Orchard (its own station data) draws more shoppers than a general location, more at weekends, over the opening hours', () => {
    const base = scn(); // full day, moderate, weekday
    const r = base.crowd.arrivalsPerHour;
    const general = buildDemand(base, ctx(null));
    const orchard = buildDemand(base, ctx('Orchard'));
    const orchardSat = buildDemand({ ...base, dayType: 'weekend' }, ctx('Orchard'));
    expect(general.hours.map((h) => h.hour)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(general.expectedVisitors).toBeCloseTo(r * 12, 6);
    expect(orchard.expectedVisitors).toBeCloseTo(r * 12 * LTA_STATION.Orchard.volume.weekday, 6);
    expect(orchardSat.expectedVisitors).toBeCloseTo(r * 12 * LTA_STATION.Orchard.volume.weekend, 6);
    expect(orchard.expectedVisitors).toBeGreaterThan(general.expectedVisitors);
    expect(orchardSat.expectedVisitors).toBeGreaterThan(orchard.expectedVisitors);
  });

  it('the CBD is quieter at weekends; a heartland centre peaks in the weekday evening (LTA station data)', () => {
    const wk = buildDemand(scn(), ctx('Raffles Place'));
    const we = buildDemand(scn({ dayType: 'weekend' }), ctx('Raffles Place'));
    expect(we.expectedVisitors).toBeLessThan(wk.expectedVisitors * 0.8);
    const amk = buildDemand(scn(), ctx('Ang Mo Kio'));
    const at = (d: ReturnType<typeof buildDemand>, h: number) => d.hours.find((x) => x.hour === h)!.rate;
    expect(at(amk, 18)).toBeGreaterThan(3 * at(amk, 11));
  });

  it('location and day type tilt the mission mix, which still totals 100', () => {
    const preset = scn().missionMix;
    const orchardSat = buildDemand(scn({ dayType: 'weekend' }), ctx('Orchard')).hours[0].mix;
    const cbdWk = buildDemand(scn(), ctx('Raffles Place')).hours[0].mix;
    expect(mixTotal(orchardSat)).toBe(100);
    expect(mixTotal(cbdWk)).toBe(100);
    expect(orchardSat.exploratory + orchardSat.social).toBeGreaterThan(preset.exploratory + preset.social);
    expect(orchardSat.quick).toBeLessThan(preset.quick);
    expect(cbdWk.quick).toBeGreaterThan(preset.quick);
  });

  it('a week runs Monday to Sunday over the opening hours: five weekdays then a weekend', () => {
    const d = buildDemand(scn({ duration: { kind: 'week', hours: 84 } }), ctx('Tampines', { openingHours: { open: 10, close: 21 } }));
    expect(d.hours).toHaveLength(7 * 11);
    expect([...new Set(d.hours.map((h) => h.dayName))]).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(d.hours.filter((h) => h.dayKind === 'weekend')).toHaveLength(2 * 11);
    expect(d.window).toBe('Mon–Sun, 10:00–21:00 daily');
  });

  it('a few-hour run starts at the chosen time and carries on into the next opening if it runs past closing', () => {
    const d = buildDemand(scn({ duration: { kind: 'several', hours: 4 }, startHour: 20 }), ctx(null));
    expect(d.hours.map((h) => [h.day, h.hour])).toEqual([[0, 20], [0, 21], [1, 10], [1, 11]]);
    const one = buildDemand(scn({ duration: { kind: 'hour', hours: 1 }, startHour: 13 }), ctx(null));
    expect(one.window).toBe('Weekday 13:00–14:00');
  });

  it('with adjustments off: flat arrivals and the preset mix, and the engine gets no demand (original behaviour)', () => {
    const s = scn({ adjustForContext: false });
    const d = buildDemand(s, ctx('Orchard'));
    expect(d.adjusted).toBe(false);
    expect(new Set(d.hours.map((h) => h.rate)).size).toBe(1);
    expect(d.hours[0].mix).toEqual(s.missionMix);
    const p = buildSampleProject();
    expect(buildSimInput(p, s, 1).demand).toBeUndefined();
    expect(buildSimInput(p, scn(), 1).demand).toBeDefined();
  });

  it('the clock reads as day and time of day', () => {
    const d = buildDemand(scn({ dayType: 'weekend' }), ctx(null));
    expect(clockLabel(d, 0)).toBe('Weekend 10:00');
    expect(clockLabel(d, 4.5 * 3600 + 5 * 60)).toBe('Weekend 14:35');
    const wk = buildDemand(scn({ duration: { kind: 'week', hours: 84 } }), ctx(null));
    expect(clockLabel(wk, 12 * 5 * 3600 + 3600)).toBe('Sat 11:00');
  });
});

describe('demand in the engine', () => {
  // The location / day / time mode is off by default; these tests turn it on in every scenario.
  const sample = () => {
    const p = buildSampleProject();
    return { ...p, scenarios: p.scenarios.map((s) => ({ ...s, adjustForContext: true })) };
  };

  /** Arrivals counted per simulated hour by stepping the engine. */
  function arrivalsByHour(p: Project, s: Scenario) {
    const sim = createSimulation(buildSimInput(p, s, s.seed));
    const out: number[] = [];
    let prev = 0;
    while (!sim.done) {
      sim.step(7200); // one hour of 0.5 s steps
      const a = sim.counts().arrived;
      out.push(a - prev);
      prev = a;
    }
    return { out, result: sim.result() };
  }

  it('arrivals follow the hourly profile: a heartland centre is far busier at 18:00–20:00 than at 16:00–18:00', () => {
    const p = sample();
    p.context = { ...p.context, mrtStation: 'Ang Mo Kio' };
    // 16:00–20:00: out[0] = 16–17, out[1] = 17–18, out[2] = 18–19, out[3] = 19–20
    const { out, result } = arrivalsByHour(p, { ...p.scenarios[0], duration: { kind: 'several', hours: 4 }, startHour: 16, crowd: { level: 'custom', arrivalsPerHour: 150 }, maxConcurrent: 1000 });
    expect(out[2] + out[3]).toBeGreaterThan(1.4 * (out[0] + out[1]));
    const expected = result.meta.params.demand!.expectedVisitors;
    expect(Math.abs(result.counts.arrived - expected)).toBeLessThanOrEqual(4 * Math.sqrt(expected));
    expect(result.meta.params.demand!.area).toBe('heartland');
    expect(result.config.durationSec).toBe(4 * 3600);
  });

  it('the mission mix of arrivals follows location and day: a weekend at Orchard brings more social and exploratory shoppers', () => {
    const p = sample(); // Orchard
    const s = { ...p.scenarios[0], duration: { kind: 'several' as const, hours: 3 }, startHour: 13, crowd: { level: 'custom' as const, arrivalsPerHour: 150 }, maxConcurrent: 1000 };
    const flat = arrivalsByHour(p, { ...s, adjustForContext: false }).result;
    const sat = arrivalsByHour(p, { ...s, dayType: 'weekend' }).result;
    const share = (r: typeof flat, m: 'social' | 'exploratory' | 'quick') => r.missions[m].arrived / r.counts.arrived;
    expect(share(sat, 'social') + share(sat, 'exploratory')).toBeGreaterThan(share(flat, 'social') + share(flat, 'exploratory') + 0.05);
    expect(share(sat, 'quick')).toBeLessThan(share(flat, 'quick'));
    expect(MISSION_ORDER.reduce((t, m) => t + sat.missions[m].arrived, 0)).toBe(sat.counts.arrived);
  });

  it('runs with demand stay deterministic and chunk-independent', () => {
    const p = sample();
    const s = { ...p.scenarios[0], duration: { kind: 'several' as const, hours: 2 }, startHour: 12 };
    const one = () => {
      const sim = createSimulation(buildSimInput(p, s, 5));
      sim.runToEnd();
      return sim.result();
    };
    const chunked = () => {
      const sim = createSimulation(buildSimInput(p, s, 5));
      for (let i = 0; !sim.done; i++) sim.step([3, 999, 17][i % 3]);
      return sim.result();
    };
    const a = one();
    expect(one()).toEqual(a);
    expect(chunked()).toEqual(a);
  });

  it('changing the station, opening hours or day type marks a result out of date', () => {
    const p = sample();
    const sim = createSimulation(buildSimInput(p, p.scenarios[0], p.scenarios[0].seed));
    sim.runToEnd();
    const r = sim.result();
    expect(staleReasons(r, p)).toEqual([]);
    const moved = { ...p, context: { ...p.context, mrtStation: 'Bedok' } };
    expect(staleReasons(r, moved)).toEqual(['Location, opening hours, day type or time window changed after this run.']);
    const hours = { ...p, context: { ...p.context, openingHours: { open: 11, close: 21 } } };
    expect(staleReasons(r, hours)).toContain('Location, opening hours, day type or time window changed after this run.');
    const off = { ...p, scenarios: p.scenarios.map((s) => ({ ...s, adjustForContext: false })) };
    expect(staleReasons(r, off)).toContain('Location and day adjustments were switched off after this run.');
  });
});

describe('store setting', () => {
  it('counts district and setting once where they push the same way, and lets them cancel where they do not', async () => {
    const { placeTilt } = await import('../domain/demand');
    const belt = { quick: 0.75, considered: 1.15, exploratory: 1.35, social: 1.25 };
    const mall = { quick: 0.85, considered: 1.0, exploratory: 1.2, social: 1.15 };
    const t = placeTilt(belt, mall);
    expect(t.exploratory).toBe(1.35); // not 1.35 × 1.2
    expect(t.social).toBe(1.25);
    expect(t.quick).toBe(0.75);
    expect(t.considered).toBe(1.15); // the mall is neutral here
    const cbd = { quick: 1.5, considered: 0.9, exploratory: 0.75, social: 0.7 };
    expect(placeTilt(cbd, mall).quick).toBeCloseTo(1.5 * 0.85); // opposite ways: both apply
  });


  it('tilts the mix as described; "other" changes nothing; arrivals are unchanged; it is part of the signature', async () => {
    const { SITE_ORDER, SITE_PROFILES } = await import('../domain/site');
    const ctx = { mrtStation: null, areaType: null, openingHours: { open: 10, close: 22 } };
    const base = buildDemand(scn(), { ...ctx, siteType: 'other' });
    expect(buildDemand(scn(), ctx).hours[0].mix).toEqual(base.hours[0].mix); // missing = other
    const mrt = buildDemand(scn(), { ...ctx, siteType: 'mrt' });
    const mall = buildDemand(scn(), { ...ctx, siteType: 'mall' });
    expect(mrt.hours[0].mix.quick).toBeGreaterThan(base.hours[0].mix.quick);
    expect(mall.hours[0].mix.exploratory).toBeGreaterThan(base.hours[0].mix.exploratory);
    expect(mrt.hours.map((h) => h.rate)).toEqual(base.hours.map((h) => h.rate));
    expect(mrt.signature).not.toBe(base.signature);
    for (const id of SITE_ORDER) {
      expect(SITE_PROFILES[id].description.length).toBeGreaterThan(10);
      expect(SITE_PROFILES[id].effect.length).toBeGreaterThan(10);
      expect(mixTotal(buildDemand(scn(), { ...ctx, siteType: id }).hours[0].mix)).toBe(100);
    }
  });
});

describe('district from the MRT station', () => {
  it('Tampines is a regional centre; a manual override wins until it is cleared', () => {
    expect(areaForStation('Tampines')).toBe('regional');
    expect(areaOf({ mrtStation: 'Tampines', areaType: 'heartland' })).toBe('heartland');
    expect(areaOf({ mrtStation: 'Tampines', areaType: null })).toBe('regional');
  });
});
