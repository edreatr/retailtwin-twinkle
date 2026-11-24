import { describe, expect, it } from 'vitest';
import { arrivalChart, buildDemand } from '../domain/demand';
import { createScenario, mixTotal, setShare } from '../domain/missions';
import type { Scenario } from '../domain/types';

const ctx = { mrtStation: 'Orchard', openingHours: { open: 10, close: 22 } };
const scn = (patch: Partial<Scenario>): Scenario => ({ ...createScenario('normal', 1), ...patch });
const inRun = (c: ReturnType<typeof arrivalChart>) => c.days.flatMap((d) => d.bars.filter((b) => b.inRun).map((b) => b.hour));

describe('arrivals chart', () => {
  for (const adjustForContext of [false, true]) {
    describe(adjustForContext ? 'adjustments on (default)' : 'adjustments off', () => {
      it('labels bars with clock hours from opening to closing', () => {
        const c = arrivalChart(scn({ adjustForContext, duration: { kind: 'day', hours: 12 } }), ctx);
        expect(c.days).toHaveLength(1);
        expect(c.days[0].bars.map((b) => b.hour)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
      });

      it('full day marks every bar as in the run', () => {
        const c = arrivalChart(scn({ adjustForContext, duration: { kind: 'day', hours: 12 } }), ctx);
        expect(c.days[0].bars.every((b) => b.inRun)).toBe(true);
        expect(c.pickStart).toBe(false);
      });

      it('one week shows seven days, Mon–Sun, all in the run', () => {
        const c = arrivalChart(scn({ adjustForContext, duration: { kind: 'week', hours: 84 } }), ctx);
        expect(c.days.map((d) => d.name)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
        expect(c.days.every((d) => d.bars.length === 12 && d.bars.every((b) => b.inRun))).toBe(true);
      });

      it('one hour and several hours mark only the hours from the picked start', () => {
        expect(inRun(arrivalChart(scn({ adjustForContext, duration: { kind: 'hour', hours: 1 }, startHour: 14 }), ctx))).toEqual([14]);
        const several = arrivalChart(scn({ adjustForContext, duration: { kind: 'several', hours: 3 }, startHour: 17 }), ctx);
        expect(inRun(several)).toEqual([17, 18, 19]);
        expect(several.pickStart).toBe(true);
      });
    });
  }

  it('with adjustments off, arrivals are flat at the base rate', () => {
    const c = arrivalChart(scn({ adjustForContext: false, duration: { kind: 'day', hours: 12 }, crowd: { level: 'custom', arrivalsPerHour: 90 } }), ctx);
    expect(new Set(c.days[0].bars.map((b) => b.rate))).toEqual(new Set([90]));
  });

  it('with adjustments on, the week has a curve and weekends differ from weekdays', () => {
    const c = arrivalChart(scn({ adjustForContext: true, duration: { kind: 'week', hours: 84 } }), ctx);
    const mon = c.days[0].bars.map((b) => b.rate);
    expect(new Set(mon.map((r) => r.toFixed(2))).size).toBeGreaterThan(1);
    expect(c.days[5].bars.map((b) => b.rate)).not.toEqual(mon);
  });

  it('location and store setting change the simulated mix only with adjustments on', () => {
    const day = { duration: { kind: 'day' as const, hours: 12 } };
    const mixOf = (on: boolean, c: object) => buildDemand(scn({ ...day, adjustForContext: on }), { openingHours: ctx.openingHours, mrtStation: null, ...c }).mixByDay.weekday;
    expect(mixOf(false, { mrtStation: 'Orchard', siteType: 'mall' })).toEqual(mixOf(false, { mrtStation: 'Raffles Place', siteType: 'mrt' }));
    expect(mixOf(true, { mrtStation: 'Orchard' })).not.toEqual(mixOf(true, { mrtStation: 'Raffles Place' }));
    expect(mixOf(true, { mrtStation: 'Orchard', siteType: 'mall' })).not.toEqual(mixOf(true, { mrtStation: 'Orchard', siteType: 'mrt' }));
  });

  it('new scenarios shape by location, day and time by default', () => {
    expect(createScenario('normal', 1).adjustForContext).toBe(true);
  });

  it('a hand-set mix is simulated exactly as set, whatever the location', () => {
    const mine = { quick: 40, considered: 30, exploratory: 20, social: 10 };
    const d = buildDemand(scn({ missionMix: mine, missionMixSource: 'manual', adjustForContext: true, duration: { kind: 'week', hours: 84 } }), { ...ctx, siteType: 'mrt' });
    expect(d.mixByDay.weekday).toEqual(mine);
    expect(d.mixByDay.weekend).toEqual(mine);
  });
});

describe('setting one mission share', () => {
  it('rebalances the others in proportion and keeps the total at 100', () => {
    const next = setShare({ quick: 30, considered: 40, exploratory: 20, social: 10 }, 'quick', 50);
    expect(next.quick).toBe(50);
    expect(mixTotal(next)).toBe(100);
    expect(next.considered).toBeGreaterThan(next.exploratory);
    expect(next.exploratory).toBeGreaterThan(next.social);
  });

  it('shares the rest equally when the others are all zero, and clamps to 0-100', () => {
    expect(setShare({ quick: 100, considered: 0, exploratory: 0, social: 0 }, 'quick', 70)).toEqual({ quick: 70, considered: 10, exploratory: 10, social: 10 });
    expect(setShare({ quick: 25, considered: 25, exploratory: 25, social: 25 }, 'social', 140).social).toBe(100);
  });
});
