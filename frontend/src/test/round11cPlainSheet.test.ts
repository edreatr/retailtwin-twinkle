import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
// What the backend reader returns for each synthetic sheet (kept in step by backend/tests/test_plain_sheet.py).
import T1 from '../../../fixtures/round11c/T1_location_only.read.json';
import T2 from '../../../fixtures/round11c/T2_festive.read.json';
import T3 from '../../../fixtures/round11c/T3_sale.read.json';
import T4 from '../../../fixtures/round11c/T4_full_sheet.read.json';
import T5 from '../../../fixtures/round11c/T5_sale_sheet.read.json';
import T6 from '../../../fixtures/round11c/T6_letter_not_read.read.json';
import { applyClientForm, dayTypePatch, fillPartialMix, perHourFromDay, type ClientFormRead } from '../domain/clientForm';
import { buildDemand, openingOf } from '../domain/demand';
import { buildBlankProject } from '../domain/sample';
import { selectActiveScenario, syncProject, useProject } from '../store/projectStore';
import { mixWhy, presetPatch } from '../pages/ScenarioPage';
import type { Project } from '../domain/types';

const read = (x: unknown) => x as ClientFormRead;
const blank = (): Project => syncProject(buildBlankProject());
const apply = (x: unknown, file: string, p = blank()) => applyClientForm(p, read(x), file);
const perDayShown = (p: Project) => {
  // What "Shoppers … Per day" shows on the Scenario page for the active scenario.
  const sc = selectActiveScenario(p);
  const d = buildDemand(sc, p.context);
  return sc.crowd.arrivalsPerHour * (d.adjusted ? d.opening.close - d.opening.open : 12);
};

describe('round 11c: a plain sheet fills the scenario', () => {
  it('T1 location and mall: MRT station (close match) and store setting, with chips', () => {
    const { project: p, warnings } = apply(T1, 'T1.pdf');
    expect(p.context.mrtStation).toBe('Somerset');
    expect(p.context.siteType).toBe('mall');
    expect(p.context.from?.mrtStation).toMatchObject({ kind: 'client-form', file: 'T1.pdf', label: 'Location', page: 1 });
    expect(warnings.some((w) => /Somerset Road.*matched to Somerset/.test(w))).toBe(true);
  });

  it('T2 festive: occasion, shoppers a day and Quick Trip 20 % fill the active scenario', () => {
    const { project: p, warnings } = apply(T2, 'T2.pdf');
    const sc = selectActiveScenario(p);
    expect(p.scenarios).toHaveLength(1); // fills the default scenario, does not add beside it
    // QA 11c option 2: "Adjust for location and time" stays on; the day still totals the sheet's 2,000.
    expect(sc).toMatchObject({ preset: 'festive', name: 'Festive season', adjustForContext: true });
    expect(buildDemand(sc, p.context).expectedVisitors).toBeCloseTo(2000, 6);
    // Quick Trip exactly 20 %; the other kinds share the other 80 % as in the festive mix (38 : 20 : 17).
    expect(sc.missionMix).toEqual({ quick: 20, considered: 41, exploratory: 21, social: 18 });
    expect(sc.missionMixSource).toBe('uploaded');
    expect(sc.from?.missionMix).toMatchObject({ kind: 'client-form', label: 'Quick Trip Customers', raw: 'Quick Trip 20%' });
    expect(warnings.some((w) => w.startsWith('Visit mix: only Quick Trip 20% given'))).toBe(true);
    expect(warnings.some((w) => /adds up to/.test(w))).toBe(false);
    expect(mixWhy(sc).text).toBe("The client's own visit mix, from T2.pdf (Quick Trip 20%).");
    // 2,000 people a day over the whole open day.
    expect(sc.crowd).toMatchObject({ level: 'custom', source: 'observed' });
    expect(sc.crowd.arrivalsPerHour).toBeCloseTo(perHourFromDay(2000, 'weekday', null, openingOf(p.context)), 1);
    expect(perDayShown(p)).toBeCloseTo(2000, -1);
    expect(sc.from?.crowd).toMatchObject({ kind: 'client-form', raw: 'worked out from 2,000 a day' });
  });

  for (const [name, x] of [['T3 (PDF)', T3], ['T5 (Word)', T5]] as const) {
    it(`${name} sale: promotion, 20,000 shoppers a day, Quick Trip 20 %`, () => {
      const { project: p } = apply(x, `${name}.file`);
      const sc = selectActiveScenario(p);
      expect(sc).toMatchObject({ preset: 'promo', name: 'Sale or promotion' });
      // 80 × 50 : 13 : 10 ÷ 73 = 54.8, 14.2, 11.0 (largest remainder)
      expect(sc.missionMix).toEqual({ quick: 20, considered: 55, exploratory: 14, social: 11 });
      expect(perDayShown(p)).toBeCloseTo(20000, -2);
    });
  }

  it('T4 full sheet: every scenario detail it gives is filled', () => {
    const { project: p } = apply(T4, 'T4.pdf');
    const sc = selectActiveScenario(p);
    expect(p.name).toBe('Example Beauty');
    expect(p.context).toMatchObject({ mrtStation: 'Bugis', siteType: 'mall', openingHours: { open: 10, close: 22 }, retailType: 'beauty' });
    expect(sc).toMatchObject({ preset: 'normal', dayType: 'weekend', maxConcurrent: 150 });
    expect(sc.missionMix).toEqual({ quick: 25, considered: 35, exploratory: 30, social: 10 });
    expect(Object.values(sc.groups!.byMission)).toEqual(Array(4).fill({ inGroups: 0.4, avgSize: 2.5 }));
    expect(perDayShown(p)).toBeCloseTo(2400, -1); // the weekend figure, as the scenario is a weekend
  });

  it('QA 11d: T4 on the Weekday tab uses the sheet\'s 1,500 a weekday, and back to 2,400 at the weekend', () => {
    useProject.getState().loadSample();
    useProject.getState().applyClientForm(read(T4), 'T4.pdf');
    const opening = openingOf(useProject.getState().project.context);
    const go = (d: 'weekday' | 'weekend') => {
      const sc = selectActiveScenario(useProject.getState().project);
      useProject.getState().patchScenario(sc.id, dayTypePatch(sc, d, opening));
      return selectActiveScenario(useProject.getState().project);
    };
    const wd = go('weekday');
    expect(perDayShown(useProject.getState().project)).toBeCloseTo(1500, 6);
    expect(buildDemand(wd, useProject.getState().project.context).expectedVisitors).toBeCloseTo(1500, 6);
    expect(wd.from?.crowd).toMatchObject({ kind: 'client-form', raw: 'worked out from 1,500 a day' });
    expect(wd.adjustForContext).toBe(true);
    const we = go('weekend');
    expect(perDayShown(useProject.getState().project)).toBeCloseTo(2400, 6);
    expect(we.from?.crowd).toMatchObject({ kind: 'client-form', raw: 'worked out from 2,400 a day' });
    // A sheet with one "per day" figure (T2) has nothing else to switch to: the day type changes, the 2,000 stays.
    useProject.getState().loadSample();
    useProject.getState().applyClientForm(read(T2), 'T2.pdf');
    go('weekend');
    expect(perDayShown(useProject.getState().project)).toBeCloseTo(2000, 6);
  });

  it('T6 a letter is refused with a message and changes nothing', () => {
    const x = read(T6);
    expect(x.reading).toBeNull();
    expect(x.error).toMatch(/^This is not the Retail Twin client form, and no store details were found/);
    const before = blank();
    expect(applyClientForm(before, x, 'T6.pdf').project).toBe(before);
  });

  it('through the store, then picking the occasion again keeps the sheet\'s numbers', () => {
    useProject.setState({ project: blank() });
    useProject.getState().applyClientForm(read(T2), 'T2.pdf');
    const sc = selectActiveScenario(useProject.getState().project);
    useProject.getState().patchScenario(sc.id, presetPatch(sc, 'festive', useProject.getState().project.context));
    const after = selectActiveScenario(useProject.getState().project);
    expect(after.missionMix).toEqual({ quick: 20, considered: 41, exploratory: 21, social: 18 });
    expect(after.from?.missionMix?.kind).toBe('client-form');
    // QA 11c: another occasion keeps the file's Quick Trip 20 % and 2,000 a day; the other kinds are re-shared as in
    // the sale's mix (50 : 13 : 10), and both chips stay the client's.
    const crowd = after.crowd;
    useProject.getState().patchScenario(after.id, presetPatch(after, 'promo', useProject.getState().project.context));
    const sale = selectActiveScenario(useProject.getState().project);
    expect(sale.missionMix).toEqual({ quick: 20, considered: 55, exploratory: 14, social: 11 });
    expect(sale.crowd).toEqual(crowd);
    expect(sale.from?.missionMix?.kind).toBe('client-form');
    expect(sale.from?.crowd?.kind).toBe('client-form');
    expect(perDayShown(useProject.getState().project)).toBeCloseTo(2000, -1);
  });

  it("QA 11c: a sheet's location replaces the one the app started with, but not one the designer picked", () => {
    useProject.getState().loadSample();
    expect(useProject.getState().project.context.mrtStation).toBe('Orchard');
    useProject.getState().applyClientForm(read(T4), 'T4.pdf');
    expect(useProject.getState().project.context.mrtStation).toBe('Bugis');
    useProject.getState().loadSample();
    useProject.getState().patchContext({ mrtStation: 'Tampines' });
    expect(useProject.getState().project.context.from?.mrtStation).toEqual({ kind: 'user' });
    const review = useProject.getState().applyClientForm(read(T4), 'T4.pdf');
    expect(useProject.getState().project.context.mrtStation).toBe('Tampines');
    expect(review.warnings).toContain('Location: kept the one you picked (Tampines); the file says Bugis.');
  });

  it('a sheet uploaded on top of the sample (which has a location) still fills the scenario', () => {
    useProject.getState().loadSample();
    const sample = useProject.getState().project;
    const { project: p } = applyClientForm(sample, read(T3), 'T3.pdf');
    const sc = selectActiveScenario(p);
    expect(sc.preset).toBe('promo');
    expect(sc.missionMix.quick).toBe(20);
    expect(perDayShown(p)).toBeCloseTo(20000, -2);
  });
});

describe('fillPartialMix', () => {
  it('keeps the given kinds exactly and shares the rest by the base mix', () => {
    expect(fillPartialMix({ quick: 20, considered: null, exploratory: null, social: null }, { quick: 25, considered: 25, exploratory: 25, social: 25 })).toEqual({ quick: 20, considered: 27, exploratory: 27, social: 26 });
    expect(fillPartialMix({ quick: 50, considered: 30, exploratory: null, social: null }, { quick: 10, considered: 10, exploratory: 30, social: 10 })).toEqual({ quick: 50, considered: 30, exploratory: 15, social: 5 });
  });
  it('given kinds over 100 are scaled to 100 and the rest get none', () => {
    const m = fillPartialMix({ quick: 80, considered: 40, exploratory: null, social: null }, { quick: 25, considered: 25, exploratory: 25, social: 25 });
    expect(m.exploratory + m.social).toBe(0);
    expect(m.quick + m.considered).toBe(100);
  });
});
