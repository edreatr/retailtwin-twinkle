import { describe, expect, it } from 'vitest';
import { arrivalChart, buildDemand } from '../domain/demand';
import { createScenario } from '../domain/missions';
import type { Scenario } from '../domain/types';

const ctx = { mrtStation: 'Orchard', openingHours: { open: 10, close: 22 } };
const scn = (patch: Partial<Scenario>): Scenario => ({ ...createScenario('normal', 1), ...patch });
const inRun = (c: ReturnType<typeof arrivalChart>) => c.days.flatMap((d) => d.bars.filter((b) => b.inRun).map((b) => b.hour));

describe('arrivals chart', () => {
  for (const adjustForContext of [false, true]) {
    describe(adjustForContext ? 'adjustments on' : 'adjustments off (default)', () => {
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
    const c = arrivalChart(scn({ duration: { kind: 'day', hours: 12 }, crowd: { level: 'custom', arrivalsPerHour: 90 } }), ctx);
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
});
