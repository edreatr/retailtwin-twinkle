import { beforeEach, describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import B5 from '../../../fixtures/round11/B5.expected.json';
import CONTRACT from '../../../fixtures/round11/client_form_fields.json';
import { applyClientForm, matchFormZone, matchableZones, perHourFromDay, unmatchedText, type ClientFormRead, type ClientFormReading } from '../domain/clientForm';
import { categoriesRequest, estimateChecked, estimateSignature, needsEstimate } from '../domain/categoryEstimate';
import { buildDemand, shapeFor } from '../domain/demand';
import { makeObject, buildBlankProject, buildSampleProject } from '../domain/sample';
import { syncProject, useProject, selectActiveScenario } from '../store/projectStore';
import { patchZone } from '../editor/actions';
import { contextChecks, stageComplete } from '../domain/progress';
import { ContextStrip, TimeFrame, presetPatch, simulationBlockers } from '../pages/ScenarioPage';
import { ZoneFormFacts } from '../editor/StoreCategories';
import { SourceChip } from '../components/SourceChip';
import { WhoWith } from '../components/WhoWith';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project, Zone } from '../domain/types';

const FILE = 'B5_S1_form.pdf';
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** The reader's `values`: every contract field with its label and the page it is on (zones 1-12 p.2, 13-24 p.3). */
function valuesFor(): ClientFormRead['values'] {
  const page = (n: string) => (/^(store|entrance|form_id)/.test(n) ? 1 : /^zone\.(\d+)\./.test(n) ? (Number(n.split('.')[1]) <= 12 ? 2 : 3) : 4);
  return Object.fromEntries(CONTRACT.fields.map((f) => [f.name, { raw: 'x', value: null, page: page(f.name), label: f.label }]));
}
const form = (reading: ClientFormReading, warnings: string[] = []): ClientFormRead => ({ formId: 'retailtwin-client-form-v1', values: valuesFor(), reading, warnings, error: null });
const b5 = () => clone(B5.reading) as unknown as ClientFormReading;

const zone = (name: string, i: number): Zone => ({ id: `z${i}`, name, categoryId: null, x: 2 + 3 * i, y: 3, width: 2.5, depth: 2.5 });
/** A store like S1: its plan's zones and openings (two escalator landings, the BOH door still an entrance). */
function s1(names = ['Skincare', 'Make Up', 'Fragrance', 'Cafe', 'Lifestyle', "Men's Grooming", 'Cashier', 'BOH']): Project {
  const p = buildBlankProject();
  const objects = [
    ...p.floorPlan.objects,
    makeObject('entrance', 10, 0, { id: 'main', name: 'MAIN ENTRANCE' }),
    makeObject('entrance', 14, 6, { id: 'escFrom', name: 'Escalator FROM L2', source: 'escalator' }),
    makeObject('entrance', 16, 6, { id: 'escTo', name: 'Escalator TO L4', source: 'escalator' }),
    makeObject('entrance', 0, 8, { id: 'boh', name: 'BOH DOOR' }),
    makeObject('checkout', 12, 4, { id: 'till', name: 'Checkout' }), // required since engine 0.13 (main)
  ];
  return syncProject({ ...p, floorPlan: { ...p.floorPlan, objects, zones: names.map(zone) } });
}
const catOf = (p: Project, name: string) => p.context.categories.find((c) => c.name === name)!;
const zoneOf = (p: Project, name: string) => p.floorPlan.zones.find((z) => z.name === name)!;
const obj = (p: Project, id: string) => p.floorPlan.objects.find((o) => o.id === id)!;
const formScenarios = (p: Project) => p.scenarios.filter((s) => s.formRow);

describe('13. what the client form fills (B5 on an S1-like store)', () => {
  const { project: p, matched, unmatched } = applyClientForm(s1(), form(b5()), FILE);

  it('store: MRT station, setting, opening hours and store type', () => {
    expect(p.context).toMatchObject({ mrtStation: 'Somerset', siteType: 'mall', openingHours: { open: 10, close: 22 }, retailType: 'beauty', retailTypeChosen: true });
    expect(p.context.clientForm).toMatchObject({ file: FILE });
    expect(p.context.clientForm!.filled).toBeGreaterThan(20);
  });

  it('zones: description, brands, share → pull (share ÷ largest × 10), browse time → dwell, role', () => {
    expect(matched.map((m) => m.zoneName)).toEqual(['Skincare', 'Make Up', 'Fragrance', 'Cafe', 'Lifestyle', "Men's Grooming", 'Cashier', 'BOH']);
    expect(unmatched).toEqual([]);
    expect(zoneOf(p, 'Skincare')).toMatchObject({ description: 'Skincare', brands: ['Brand A', 'Brand B', 'Brand C'] });
    expect(catOf(p, 'Skincare')).toMatchObject({ weight: 10, role: 'destination', description: 'Skincare' });
    expect(catOf(p, 'Make Up').weight).toBeCloseTo((25 / 30) * 10, 6);
    expect(catOf(p, 'Lifestyle')).toMatchObject({ role: 'impulse' });
    expect(catOf(p, 'Skincare').dwellBaseline).toMatchObject({ value: 360, status: 'calibrated' });
    expect(catOf(p, 'Cafe').dwellBaseline?.value).toBe(1500);
    expect(catOf(p, 'Cafe').dwellRange).toEqual({ low: 1200, high: 1800 });
    expect(p.context).toMatchObject({ weightSource: 'uploaded', weightBasis: 'popularity' });
  });

  it('Cashier is a service zone and BOH a staff-only zone, both with weight 0', () => {
    expect(catOf(p, 'Cashier')).toMatchObject({ role: 'service', weight: 0 });
    expect(catOf(p, 'BOH')).toMatchObject({ role: 'staff', weight: 0 });
    expect(zoneOf(p, 'BOH').staffOnly).toBe(true);
    expect(zoneOf(p, 'Cashier').staffOnly).toBeUndefined();
  });

  it('entrances: Shoppers → Entrance & exit, Staff only → Staff door, matched by name incl. escalator landings', () => {
    expect(obj(p, 'boh').kind).toBe('door');
    expect(['main', 'escFrom', 'escTo'].map((id) => obj(p, id).kind)).toEqual(['entrance', 'entrance', 'entrance']);
    expect(obj(p, 'boh').from?.kind).toMatchObject({ kind: 'client-form', field: 'entrance.4.used_by' });
  });

  it('every scenario row becomes a scenario, row 1 active, with the client numbers used as given', () => {
    const [r1, r2] = formScenarios(p);
    expect(formScenarios(p)).toHaveLength(2);
    expect(p.scenarios).toHaveLength(2); // row 1 fills the untouched default scenario rather than adding beside it
    expect(selectActiveScenario(p).id).toBe(r1.id);
    expect(r1).toMatchObject({ formRow: 1, preset: 'normal', dayType: 'weekday', startHour: 17, duration: { kind: 'custom', hours: 3 }, adjustForContext: false });
    expect(r1.crowd).toEqual({ level: 'custom', arrivalsPerHour: 110, source: 'observed' });
    expect(r2).toMatchObject({ formRow: 2, preset: 'promo', dayType: 'weekend', startHour: 12, duration: { kind: 'custom', hours: 6 } });
    for (const s of [r1, r2]) {
      expect(s.maxConcurrent).toBe(120); // footfall capacity
      expect(s.missionMix).toEqual({ quick: 25, considered: 40, exploratory: 20, social: 15 });
      expect(s.missionMixSource).toBe('uploaded');
      expect(s.groups?.source).toBe('uploaded'); // store-wide groups → all four shopper types
      expect(Object.values(s.groups!.byMission)).toEqual(Array(4).fill({ inGroups: 0.3, avgSize: 2.2 }));
    }
  });

  it('an uploaded mix is used as given even with "Adjust for location and time" turned back on', () => {
    const sc = { ...formScenarios(p)[0], adjustForContext: true };
    const d = buildDemand(sc, { ...p.context, mrtStation: 'Orchard', siteType: 'mrt' });
    expect(d.hours.every((h) => JSON.stringify(h.mix) === JSON.stringify(sc.missionMix))).toBe(true);
  });

  it('visitors per day, when a row has no visitors per hour: the day average, shaped over the day, totalling the form', () => {
    const r = b5();
    r.scenarios[0].arrivalsPerHour = null;
    const p = applyClientForm(s1(), form(r), FILE).project;
    const sc = formScenarios(p)[0];
    // QA 11c option 2: "Adjust for location and time" stays on; the rate is the day's average per open hour ...
    expect(sc.adjustForContext).toBe(true);
    expect(sc.crowd.arrivalsPerHour).toBe(75);
    // ... and the area's hourly pattern spreads it: a whole day totals the form's 900 even in a busy area (the count
    // was taken at the store, so the area's volume is not applied again), busier in the 17:00–20:00 window it runs.
    for (const mrtStation of ['Orchard', 'Tampines', null]) {
      const ctx = { ...p.context, mrtStation, areaType: null };
      expect(buildDemand({ ...sc, duration: { kind: 'day', hours: 12 }, startHour: undefined }, ctx).expectedVisitors).toBeCloseTo(900, 6);
      const win = buildDemand(sc, ctx);
      expect(win.hours.map((h) => h.hour)).toEqual([17, 18, 19]);
      expect(win.expectedVisitors).toBeGreaterThan(3 * 75);
    }
    // perHourFromDay still gives a window's share of a day (used nowhere for the crowd any more, kept for the docs).
    const shape = shapeFor('general', 'weekday', { open: 10, close: 22 });
    expect(perHourFromDay(900, 'weekday', [17, 20], { open: 10, close: 22 })).toBeCloseTo(75 * ((shape[17] + shape[18] + shape[19]) / 3), 6);
    expect(sc.from?.crowd).toMatchObject({ kind: 'client-form', field: 'footfall.weekday_per_day', raw: 'worked out from 900 a day' });
  });
});

describe('14. name matching (synthetic reading)', () => {
  const plan = ['Skincare (1)', 'Skincare (2)', 'Make Up', 'Hair & Nail Color Spa', "Men's Grooming", 'Cafe', 'BOH'];
  const row = (n: number, name: string, weight_pct: number | null = 10) => ({ row: n, name, description: null, brands: [], weight_pct, dwell_s: null, role: null, notes: null, refs: {} });
  const reading = (): ClientFormReading => ({
    ...b5(), entrances: [], scenarios: [],
    context: { mrtStation: 'Orchard Road' },
    zones: [row(1, 'Skincare (1)'), row(2, 'Skincare 2', 20), row(3, 'Make-up'), row(4, 'Hair and Nail Colour Spa'), row(5, 'Mens Grooming'), row(6, 'Café'), row(7, 'Pop-up', 1)],
  });

  it('exact and close matches apply; anything else is listed for the user', () => {
    const { project: p, matched, unmatched, warnings } = applyClientForm(s1(plan), form(reading()), 'B3.pdf');
    expect(Object.fromEntries(matched.map((m) => [m.formName, m.zoneName]))).toEqual({
      'Skincare (1)': 'Skincare (1)', 'Skincare 2': 'Skincare (2)', 'Make-up': 'Make Up', 'Hair and Nail Colour Spa': 'Hair & Nail Color Spa', 'Mens Grooming': "Men's Grooming", 'Café': 'Cafe',
    });
    expect(matched.find((m) => m.formName === 'Make-up')!.close).toBe(true);
    expect(matched.find((m) => m.formName === 'Skincare (1)')!.close).toBe(false);
    expect(unmatched).toEqual([expect.objectContaining({ kind: 'zone', row: 7, name: 'Pop-up' })]);
    expect(catOf(p, 'Skincare (2)').weight).toBe(10);
    // MRT close match: applied, and the chip keeps what the client wrote.
    expect(p.context.mrtStation).toBe('Orchard');
    expect(p.context.from?.mrtStation).toMatchObject({ kind: 'client-form', raw: 'Orchard Road' });
    expect(warnings.join(' ')).toMatch(/Orchard Road.*Orchard/);
  });

  it('R5 5. an unmatched row is offered only zones no other form row filled; matching onto one is refused', () => {
    const f = form(reading());
    const { project } = applyClientForm(s1(plan), f, 'B3.pdf');
    expect(matchableZones(project, 7).map((z) => z.name)).toEqual(['BOH']);
    const sk2 = zoneOf(project, 'Skincare (2)');
    const res = matchFormZone(project, f, 7, sk2.id);
    expect(res.project).toBe(project);
    expect(res.warnings.join(' ')).toMatch(/Skincare \(2\).*row 2/);
    expect(catOf(res.project, 'Skincare (2)').from?.weight).toMatchObject({ field: 'zone.2.share_pct' });
    // Once matched, the row's own zone stays offered to it (re-matching the same row is allowed).
    const after = matchFormZone(project, f, 7, zoneOf(project, 'BOH').id).project;
    expect(matchableZones(after, 7).map((z) => z.name)).toEqual(['BOH']);
    expect(matchableZones(after, 8).map((z) => z.name)).toEqual([]);
  });

  it('R5 6. an entrance row that matches no opening is worded as an entrance, with who uses it', () => {
    const r = reading();
    r.entrances = [{ row: 7, name: 'BOH door', used_by: 'Staff only' }];
    const p0 = s1(plan); // the model has no opening into BOH
    const { unmatched } = applyClientForm({ ...p0, floorPlan: { ...p0.floorPlan, objects: p0.floorPlan.objects.filter((o) => o.id !== 'boh') } }, form(r), 'B3.pdf');
    const e = unmatched.find((u) => u.kind === 'entrance')!;
    expect(unmatchedText(e)).toBe("Entrance 'BOH door' (Staff only) matches no opening on the plan.");
    expect(unmatchedText(unmatched.find((u) => u.kind === 'zone')!)).toBe("The form's zone “Pop-up” has no match on the plan.");
  });

  it('the user matches an unmatched row to a zone later', () => {
    const f = form(reading());
    const { project } = applyClientForm(s1(plan), f, 'B3.pdf');
    const boh = zoneOf(project, 'BOH');
    const after = matchFormZone(project, f, 7, boh.id).project;
    expect(catOf(after, 'BOH').weight).toBeCloseTo((1 / 20) * 10, 6);
    expect(catOf(after, 'BOH').from?.weight).toMatchObject({ kind: 'client-form', file: 'B3.pdf', field: 'zone.7.share_pct' });
  });
});

describe('15. bad values', () => {
  it('shares or a mix off 100 are warned and scaled; non-numbers and backwards windows are not applied and are listed', () => {
    const r = b5();
    r.zones[0].weight_pct = 34; // shares now total 104
    r.zones[2].dwell_s = null; // the reader could not read 'a few'
    r.missionMix = { quick: 20, considered: 40, exploratory: 28, social: 7 };
    r.scenarios[1].window = [20, 12];
    const { project: p, warnings } = applyClientForm(s1(), form(r, ["Zone 3: Browse time (min): 'a few' is not a number: not applied"]), FILE);
    const w = warnings.join(' | ');
    expect(w).toMatch(/Shares of sales add up to 104%/);
    expect(w).toMatch(/Visit mix adds up to 95%/);
    expect(w).toMatch(/Scenario 2 runs from 20:00 to 12:00: not created/);
    expect(w).toMatch(/'a few' is not a number/);
    expect(catOf(p, 'Skincare').weight).toBe(10);
    expect(catOf(p, 'Fragrance').weight).toBeCloseTo((15 / 34) * 10, 6);
    expect(catOf(p, 'Fragrance').from?.weight?.raw).toBe('15');
    expect(catOf(p, 'Fragrance').dwellBaseline?.status).not.toBe('calibrated');
    expect(formScenarios(p)).toHaveLength(1);
    expect(Object.values(formScenarios(p)[0].missionMix).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('a blank field changes nothing and gets no chip', () => {
    const r = b5();
    delete r.footfall.capacity;
    r.context = { mrtStation: 'Somerset' };
    r.zones[0] = { ...r.zones[0], description: null, brands: [], dwell_s: null, role: null, weight_pct: null };
    const before = s1();
    const { project: p } = applyClientForm(before, form(r), FILE);
    expect(formScenarios(p)[0].maxConcurrent).toBe(60);
    expect(formScenarios(p)[0].from?.maxConcurrent).toBeUndefined();
    expect(p.context.siteType).toBeUndefined();
    expect(p.context.from?.siteType).toBeUndefined();
    expect(catOf(p, 'Skincare')).toMatchObject({ weight: catOf(before, 'Skincare').weight });
    expect(catOf(p, 'Skincare').from?.weight).toBeUndefined();
    expect(zoneOf(p, 'Skincare').from).toBeUndefined();
  });
});

describe('16. chips, edits and the newest form', () => {
  beforeEach(() => useProject.setState({ project: s1(), past: [], future: [] }));
  const st = () => useProject.getState();

  it('each filled value says where it came from: file, page, field and label', () => {
    st().applyClientForm(form(b5()), FILE);
    const p = st().project;
    expect(catOf(p, 'Make Up').from?.weight).toEqual({ kind: 'client-form', file: FILE, page: 2, field: 'zone.2.share_pct', label: 'Zone 2: Share of sales %', raw: '25' });
    expect(p.context.from?.siteType).toMatchObject({ file: FILE, page: 1, field: 'store.setting' });
    expect(formScenarios(p)[1].from?.window).toMatchObject({ page: 4, field: 'scenario.2.from' });
  });

  it('editing a filled value flips its chip to "Your numbers"; a re-upload keeps the user value', () => {
    st().applyClientForm(form(b5()), FILE);
    const sc = formScenarios(st().project)[0];
    st().patchScenario(sc.id, { maxConcurrent: 99 });
    st().patchContext({ mrtStation: 'Orchard' });
    st().setCategories(st().project.context.categories.map((c) => (c.name === 'Fragrance' ? { ...c, weight: 7 } : c)));
    patchZone(zoneOf(st().project, 'Skincare').id, { description: 'Our skincare' });
    let p = st().project;
    expect(formScenarios(p)[0].from?.maxConcurrent).toEqual({ kind: 'user' });
    expect(formScenarios(p)[0].from?.missionMix?.kind).toBe('client-form'); // untouched values keep their chip
    expect(p.context.from?.mrtStation).toEqual({ kind: 'user' });
    expect(catOf(p, 'Fragrance').from?.weight).toEqual({ kind: 'user' });
    expect(catOf(p, 'Skincare').from?.weight?.kind).toBe('client-form');
    expect(zoneOf(p, 'Skincare').from?.description).toEqual({ kind: 'user' });

    st().applyClientForm(form(b5()), 'B5_again.pdf');
    p = st().project;
    expect(formScenarios(p)).toHaveLength(2);
    expect(formScenarios(p)[0].maxConcurrent).toBe(99);
    expect(p.context.mrtStation).toBe('Orchard');
    expect(catOf(p, 'Fragrance').weight).toBe(7);
    expect(zoneOf(p, 'Skincare').description).toBe('Our skincare');
    expect(catOf(p, 'Make Up').from?.weight?.file).toBe('B5_again.pdf');
    expect(p.context.clientForm?.file).toBe('B5_again.pdf');
  });

  it('the newest form wins: values only the old form gave go back to unset', () => {
    st().applyClientForm(form(b5()), FILE);
    const r = b5(); // a second form that leaves the setting, Cafe's share, the mix and scenario 2 blank
    r.context = { mrtStation: 'Orchard', openingHours: { open: 11, close: 21 }, retailType: 'beauty' };
    r.zones[3] = { ...r.zones[3], weight_pct: null, dwell_s: null, refs: { name: 'zone.4.name' } };
    r.zones[0] = { ...r.zones[0], brands: [] };
    r.missionMix = null;
    r.scenarios = [r.scenarios[0]];
    st().applyClientForm(form(r), 'B1_newer.pdf');
    const p = st().project;
    expect(p.context).toMatchObject({ mrtStation: 'Orchard', openingHours: { open: 11, close: 21 } });
    expect(p.context.siteType).toBeUndefined();
    expect(p.context.from?.siteType).toBeUndefined();
    expect(catOf(p, 'Cafe').from?.weight).toBeUndefined();
    expect(catOf(p, 'Cafe').dwellBaseline).toBeUndefined();
    expect(zoneOf(p, 'Skincare').brands).toBeUndefined();
    expect(formScenarios(p)).toHaveLength(1);
    expect(formScenarios(p)[0].from?.missionMix).toBeUndefined();
    expect(formScenarios(p)[0].missionMixSource).not.toBe('uploaded');
    expect(p.context.clientForm?.file).toBe('B1_newer.pdf');
    expect(p.scenarios.length).toBeGreaterThanOrEqual(1);
  });

  it('the store keeps the last form, so the user can match a leftover row by row number and zone', () => {
    const r = b5();
    r.zones[2] = { ...r.zones[2], name: 'Perfume bar' }; // matches no plan zone
    const res = st().applyClientForm(form(r), FILE);
    expect(res.unmatched).toEqual([expect.objectContaining({ row: 3, name: 'Perfume bar' })]);
    st().matchFormZone(3, zoneOf(st().project, 'Fragrance').id);
    expect(catOf(st().project, 'Fragrance').from?.weight).toMatchObject({ kind: 'client-form', field: 'zone.3.share_pct' });
  });

  it('applying is one atomic store update', () => {
    let updates = 0;
    const off = useProject.subscribe(() => updates++);
    st().applyClientForm(form(b5()), FILE);
    off();
    expect(updates).toBe(1);
  });
});

describe('17. zone demand', () => {
  it('zones whose share came from the form count as confirmed; the AI gets the rest with description and brands', () => {
    const r = b5();
    r.zones[0].weight_pct = null; // Skincare: no share
    const { project: p } = applyClientForm(s1(), form(r), FILE);
    const req = categoriesRequest(p.context, p.floorPlan.zones);
    expect(req.categories).toEqual([{ name: 'Skincare', description: 'Skincare', brands: ['Brand A', 'Brand B', 'Brand C'] }]);
    expect(needsEstimate(p.context)).toBe(true);
    expect(estimateChecked(p.context)).toBe(false);
  });

  it('when every zone came from the form, no estimate is needed and zone demand counts as confirmed', () => {
    const { project: p } = applyClientForm(s1(), form(b5()), FILE);
    expect(categoriesRequest(p.context).categories).toEqual([]);
    expect(needsEstimate(p.context)).toBe(false);
    expect(estimateChecked(p.context)).toBe(true);
  });

  it('a re-estimate never overwrites form values', () => {
    useProject.setState({ project: s1(), past: [], future: [] });
    const r = b5();
    r.zones[0].weight_pct = null;
    useProject.getState().applyClientForm(form(r), FILE);
    const ctx = useProject.getState().project.context;
    const names = ctx.categories.map((c) => c.name);
    useProject.getState().applyCategoryEstimate({
      status: 'ai-suggested', model: 'm', generatedAt: '2026-12-04T00:00:00Z', warnings: [], error: null, inputs: categoriesRequest(ctx),
      categories: names.map((name) => ({ name, weight: 3, low: 1, high: 5, type: 'impulse', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 11, low: 10, high: 12 }, stopMultiplier: 1 })),
    }, estimateSignature(categoriesRequest(ctx)));
    const p = useProject.getState().project;
    expect(catOf(p, 'Skincare').weight).toBe(3);
    expect(catOf(p, 'Make Up').weight).toBeCloseTo((25 / 25) * 10, 6);
    expect(catOf(p, 'Make Up').dwellBaseline?.value).toBe(420);
    expect(catOf(p, 'Cashier')).toMatchObject({ role: 'service', weight: 0 });
  });
});

describe('importing over the sample store', () => {
  it("the sample's location goes with its plan, so the form's MRT station, setting and hours apply", () => {
    useProject.setState({ project: buildSampleProject(), past: [], future: [] });
    useProject.getState().replaceFloorPlan(s1().floorPlan);
    useProject.getState().applyClientForm(form(b5()), FILE);
    const ctx = useProject.getState().project.context;
    expect(ctx.mrtStation).toBe(b5().context.mrtStation);
    expect(ctx.from?.mrtStation?.kind).toBe('client-form');
    expect(ctx.openingHours).toEqual(b5().context.openingHours);
  });
});

describe('R5 7. the saved project names the store as the project is named', () => {
  it('a form store name and a rename both reach store.name in the saved JSON', () => {
    useProject.setState({ project: s1(), past: [], future: [] });
    useProject.getState().applyClientForm(form(b5()), FILE);
    const saved = () => JSON.parse(useProject.getState().exportJson()).project as Project;
    expect(saved().name).toBe('Test Store S1');
    expect(saved().store.name).toBe('Test Store S1');
    useProject.getState().setName('Flagship');
    expect(saved().store.name).toBe('Flagship');
  });
});

describe('round 11b: the form names the project', () => {
  it('an untitled project takes the store name, with a chip that names the field', () => {
    const { project } = applyClientForm(s1(), form(b5()), FILE);
    expect(project.name).toBe('Test Store S1');
    expect(project.nameFrom).toMatchObject({ kind: 'client-form', file: FILE, field: 'store.name' });
  });

  it('a name the designer typed is kept; the newest form replaces a form name; a blank name leaves it untitled', () => {
    const typed = applyClientForm({ ...s1(), name: 'My flagship' }, form(b5()), FILE).project;
    expect(typed.name).toBe('My flagship');
    expect(typed.nameFrom).toBeUndefined();
    const first = applyClientForm(s1(), form(b5()), FILE).project;
    const other = b5();
    other.context.name = 'Second Store';
    expect(applyClientForm(first, form(other), 'B1.pdf').project.name).toBe('Second Store');
    const blank = b5();
    delete blank.context.name;
    const after = applyClientForm(first, form(blank), 'B2.pdf').project;
    expect(after.name).toBe('Untitled project');
    expect(after.nameFrom).toBeUndefined();
  });

  it('editing the name flips its chip to "Your numbers", and the next form leaves it alone', () => {
    useProject.setState({ project: applyClientForm(s1(), form(b5()), FILE).project });
    useProject.getState().setName('Renamed');
    expect(useProject.getState().project.nameFrom).toEqual({ kind: 'user' });
    const next = applyClientForm(useProject.getState().project, form(b5()), FILE).project;
    expect(next.name).toBe('Renamed');
  });

  it('importing over the sample drops the sample name', () => {
    useProject.setState({ project: buildSampleProject() });
    useProject.getState().replaceFloorPlan(buildBlankProject().floorPlan);
    expect(useProject.getState().project.name).toBe('Untitled project');
  });
});

describe('round 11b: the lease line is part of the layout', () => {
  it('undo of a layout edit restores the lease line with the zones', () => {
    useProject.setState({ project: { ...s1(), floorPlan: { ...s1().floorPlan, storeOutline: null } }, past: [], future: [] });
    useProject.getState().editLayout((l) => ({ ...l, storeOutline: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] }));
    expect(useProject.getState().project.floorPlan.storeOutline).toHaveLength(3);
    useProject.getState().undo();
    expect(useProject.getState().project.floorPlan.storeOutline ?? null).toBeNull();
  });
});

describe('R5 1. a client form never blocks the simulation without saying why', () => {
  const done = (p: Project): Project => ({ ...p, designDone: true });

  it('staff-only and service zones with no share do not fail "every zone has a pull"; Scenario is complete', () => {
    const p = done(applyClientForm(s1(), form(b5()), FILE).project);
    expect(contextChecks(p).find((c) => c.id === 'weights')?.status).toBe('pass');
    expect(stageComplete(p).scenario).toBe(true);
    expect(simulationBlockers(p)).toEqual([]);
  });

  it('a shopping zone with no pull still blocks, and the reason names it', () => {
    const p0 = done(applyClientForm(s1(), form(b5()), FILE).project);
    const p = { ...p0, context: { ...p0.context, categories: p0.context.categories.map((c) => (c.name === 'Fragrance' ? { ...c, weight: 0 } : c)) } };
    expect(stageComplete(p).scenario).toBe(false);
    expect(simulationBlockers(p).join(' ')).toMatch(/Fragrance/);
  });

  it('Design not finished is named too', () => {
    const p = applyClientForm(s1(), form(b5()), FILE).project;
    expect(simulationBlockers(p).join(' ')).toMatch(/Design/);
  });
});

describe('R5 2. every value the form filled shows its chip where it is shown', () => {
  const chips = (html: string) => html.split('From client form').length - 1;
  // Server rendering reads the store's initial state (zustand): put the project there.
  const show = (project: Project) => { useProject.setState({ project }); (useProject.getInitialState() as { project: Project }).project = project; };

  it('Scenario: MRT station, store setting and opening hours each carry a chip', () => {
    show(applyClientForm(s1(), form(b5()), FILE).project);
    const out = renderToStaticMarkup(createElement(ContextStrip, {}));
    expect(chips(out)).toBe(3);
  });

  it('the crowd worked out from visitors a day says so next to its chip', () => {
    expect(renderToStaticMarkup(createElement(SourceChip, { from: { kind: 'client-form', file: FILE, raw: 'worked out from 1,800 a day' }, showRaw: true }))).toContain('worked out from 1,800 a day');
    const r = b5();
    r.scenarios[0].arrivalsPerHour = null;
    show(applyClientForm(s1(), form(r), FILE).project);
    expect(renderToStaticMarkup(createElement(TimeFrame, {}))).toContain('worked out from 900 a day');
  });

  it('Zone demand: browse time and role per zone, each with a chip', () => {
    const p = applyClientForm(s1(), form(b5()), FILE).project;
    const out = renderToStaticMarkup(createElement(ZoneFormFacts, { cat: catOf(p, 'Skincare') }));
    expect(out).toContain('6 min');
    expect(out).toContain('Destination');
    expect(out).toContain('Share of sales'); // R5c: the client's share of sales shows here too, with its chip
    expect(chips(out)).toBe(3);
    expect(renderToStaticMarkup(createElement(ZoneFormFacts, { cat: catOf(p, 'Cafe') }))).toContain('20–30 min');
    expect(renderToStaticMarkup(createElement(ZoneFormFacts, { cat: catOf(s1(), 'Skincare') }))).toBe('');
  });
});

describe('R5 4. reuploading a form keeps Design done', () => {
  /** S1 with BOH staff-only from the plan, zone demand estimated (pull 3, 11 s) and confirmed, Design done. */
  function designed(): Project {
    const p0 = s1();
    useProject.setState({ project: { ...p0, floorPlan: { ...p0.floorPlan, zones: p0.floorPlan.zones.map((z) => (z.name === 'BOH' ? { ...z, staffOnly: true } : z)) } }, past: [], future: [] });
    const st = useProject.getState();
    st.patchContext({ retailType: 'beauty', retailTypeChosen: true });
    const req = categoriesRequest(useProject.getState().project.context);
    st.applyCategoryEstimate({
      status: 'ai-suggested', model: 'm', generatedAt: '2026-12-04T00:00:00Z', warnings: [], error: null, inputs: req,
      categories: req.categories.map(({ name }) => ({ name, weight: 3, low: 2, high: 4, type: 'destination', rationale: 'r', sources: [], confidence: 'low', dwellSec: { base: 11, low: 10, high: 12 }, stopMultiplier: 1 })),
    }, estimateSignature(req));
    st.confirmCategoryEstimate();
    st.markDesignDone();
    return useProject.getState().project;
  }
  /** A second form that fills names and descriptions only (like B2): no shares, browse times or roles. */
  const partial = () => {
    const r = b5();
    r.zones = r.zones.map((z) => ({ ...z, weight_pct: null, dwell_s: null, role: null }));
    return r;
  };

  it('a partial form after a full one: Design stays done, values only the old form gave go back to what they were', () => {
    expect(stageComplete(designed()).editor).toBe(true);
    useProject.getState().applyClientForm(form(b5()), FILE);
    expect(stageComplete(useProject.getState().project).editor).toBe(true);
    useProject.getState().applyClientForm(form(partial()), 'B2.pdf');
    const p = useProject.getState().project;
    expect(stageComplete(p).editor).toBe(true);
    expect(catOf(p, 'Skincare')).toMatchObject({ weight: 3, role: 'destination' });
    expect(catOf(p, 'Skincare').dwellBaseline?.value).toBe(11);
    expect(catOf(p, 'Skincare').from?.weight).toBeUndefined();
    expect(zoneOf(p, 'Skincare').description).toBe('Skincare'); // the new form's own values still apply
  });

  it('a staff-only zone keeps its staff role when the new form leaves the role blank', () => {
    designed();
    useProject.getState().applyClientForm(form(b5()), FILE);
    useProject.getState().applyClientForm(form(partial()), 'B2.pdf');
    const p = useProject.getState().project;
    expect(zoneOf(p, 'BOH').staffOnly).toBe(true);
    expect(catOf(p, 'BOH').role).toBe('staff');
  });

  it('a form that brings a zone the estimate never saw still asks for an estimate', () => {
    designed();
    useProject.setState({ project: { ...useProject.getState().project, floorPlan: { ...useProject.getState().project.floorPlan, zones: [...useProject.getState().project.floorPlan.zones, zone('Pop-up', 9)] } } });
    useProject.getState().applyClientForm(form(partial()), 'B2.pdf');
    expect(stageComplete(useProject.getState().project).editor).toBe(false);
  });
});

describe('R5 3. a form-filled value is not "Edited"', () => {
  it('"Who they come with" from a fresh form shows its chip and no Edited tag; an edit by hand does', () => {
    const sc = formScenarios(applyClientForm(s1(), form(b5()), FILE).project)[0];
    const out = renderToStaticMarkup(createElement(WhoWith, { sc }));
    expect(out).toContain('From client form');
    expect(out).not.toContain('Edited');
    expect(renderToStaticMarkup(createElement(WhoWith, { sc: { ...sc, groups: { ...sc.groups!, source: 'manual' }, from: { ...sc.from, groups: { kind: 'user' } } } }))).toContain('Edited');
  });
});

describe('round 11c: everything the form gives about the scenario stays filled in', () => {
  const sumDay = (rate: number) => rate * 12; // opening 10–22, "a day" on the Scenario page

  it('a form with no scenario rows still fills the current scenario: visitors a day, mix, groups and capacity', () => {
    const r = b5();
    r.scenarios = [];
    const p = applyClientForm(s1(), form(r), FILE).project;
    const sc = selectActiveScenario(p);
    expect(p.scenarios).toHaveLength(1);
    expect(sc.missionMix).toEqual({ quick: 25, considered: 40, exploratory: 20, social: 15 });
    expect(sc.missionMixSource).toBe('uploaded');
    expect(sc.groups?.source).toBe('uploaded');
    expect(sc.maxConcurrent).toBe(120);
    // 900 a weekday, spread over the whole open day (shaped, "Adjust for location and time" on): about 900 a day.
    expect(sc.adjustForContext).toBe(true);
    expect(buildDemand(sc, p.context).expectedVisitors).toBeCloseTo(900, 6);
    expect(sc.crowd).toMatchObject({ level: 'custom', source: 'observed' });
    expect(sumDay(sc.crowd.arrivalsPerHour)).toBeCloseTo(900, -1);
    expect(sc.from?.crowd).toMatchObject({ kind: 'client-form', field: 'footfall.weekday_per_day', raw: 'worked out from 900 a day' });
    expect(sc.from?.perDay).toMatchObject({ kind: 'client-form', raw: '900' });
  });

  it('a crowd the designer typed is kept when the form has no scenario rows', () => {
    const r = b5();
    r.scenarios = [];
    const base = s1();
    base.scenarios = base.scenarios.map((x) => ({ ...x, crowd: { level: 'custom' as const, arrivalsPerHour: 42 }, from: { crowd: { kind: 'user' as const } } }));
    const sc = selectActiveScenario(applyClientForm(base, form(r), FILE).project);
    expect(sc.crowd.arrivalsPerHour).toBe(42);
    expect(sc.missionMixSource).toBe('uploaded');
  });

  it('picking an occasion keeps the form\'s mix, groups and notes; a normal day keeps its visitors a day', () => {
    const r = b5();
    r.scenarios = [];
    const p = applyClientForm(s1(), form(r), FILE).project;
    const sc = selectActiveScenario(p);
    const normal = { ...sc, ...presetPatch(sc, 'normal', p.context) };
    expect(normal.missionMix).toEqual(sc.missionMix);
    expect(normal.missionMixSource).toBe('uploaded');
    expect(normal.groups).toEqual(sc.groups);
    expect(normal.crowd).toEqual(sc.crowd);
    expect(normal.from?.crowd).toMatchObject({ kind: 'client-form', raw: 'worked out from 900 a day' });

    // Another occasion keeps the client's crowd and mix too (QA 11c: the file's numbers are never swapped for presets).
    const promo = { ...sc, ...presetPatch(sc, 'promo', p.context) };
    expect(promo.missionMix).toEqual(sc.missionMix);
    expect(promo.crowd).toEqual(sc.crowd);
    expect(promo.from?.crowd?.kind).toBe('client-form');

    // Describe your own asks the AI, so it starts from the occasion's mix.
    const custom = { ...sc, ...presetPatch(sc, 'custom', p.context) };
    expect(custom.missionMixSource).not.toBe('uploaded');
  });

  it('through the store, picking an occasion leaves the form chips on the mix (not "Your numbers")', () => {
    const r = b5();
    r.scenarios = [];
    useProject.setState({ project: s1() });
    useProject.getState().applyClientForm(form(r), FILE);
    const sc = selectActiveScenario(useProject.getState().project);
    useProject.getState().patchScenario(sc.id, presetPatch(sc, 'normal', useProject.getState().project.context));
    const after = selectActiveScenario(useProject.getState().project);
    expect(after.from?.missionMix?.kind).toBe('client-form');
    expect(after.from?.groups?.kind).toBe('client-form');
    expect(after.from?.crowd?.kind).toBe('client-form');
  });
});
