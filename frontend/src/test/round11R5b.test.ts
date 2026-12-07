import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
const mem = vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  return m;
});
import B5 from '../../../fixtures/round11/B5.expected.json';
import CONTRACT from '../../../fixtures/round11/client_form_fields.json';
import { applyClientForm, claimedZones, formDayNote, matchFormZone, matchableZones, type ClientFormRead, type ClientFormReading } from '../domain/clientForm';
import { buildBlankProject } from '../domain/sample';
import { syncProject, useProject } from '../store/projectStore';
import { TimeFrame, mixWhy } from '../pages/ScenarioPage';
import { inputSource } from '../simulation/HowItWorks';
import { DemandStep } from '../editor/StoreCategories';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project, Zone } from '../domain/types';

const FILE = 'B5_S1_form.pdf';
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const valuesFor = (): ClientFormRead['values'] => Object.fromEntries(CONTRACT.fields.map((f) => [f.name, { raw: 'x', value: null, page: 1, label: f.label }]));
const form = (reading: ClientFormReading): ClientFormRead => ({ formId: 'retailtwin-client-form-v1', values: valuesFor(), reading, warnings: [], error: null });
const b5 = () => clone(B5.reading) as unknown as ClientFormReading;
const zone = (name: string, i: number): Zone => ({ id: `z${i}`, name, categoryId: null, x: 2 + 3 * i, y: 3, width: 2.5, depth: 2.5 });
const s1 = (names = ['Skincare', 'Make Up', 'Fragrance', 'Cafe', 'Lifestyle', "Men's Grooming", 'Cashier', 'BOH']): Project => {
  const p = buildBlankProject();
  return syncProject({ ...p, floorPlan: { ...p.floorPlan, zones: names.map(zone) } });
};
const formScenarios = (p: Project) => p.scenarios.filter((s) => s.formRow);
const show = (project: Project) => { useProject.setState({ project }); (useProject.getInitialState() as { project: Project }).project = project; };

describe("R5b 1. the form's visitors a day is shown, and a different day total is explained", () => {
  it("per-hour rows keep the form's daily figure for their day type (not counted as a filled value)", () => {
    const { project: p } = applyClientForm(s1(), form(b5()), FILE);
    const [r1, r2] = formScenarios(p);
    expect(r1.from?.perDay).toMatchObject({ kind: 'client-form', field: 'footfall.weekday_per_day', raw: '900' });
    expect(r2.from?.perDay).toMatchObject({ kind: 'client-form', field: 'footfall.weekend_per_day', raw: '1,500' });
    // 110 an hour (the form's figure for 17:00–20:00) over 12 open hours is 1,320, not the form's 900.
    const note = formDayNote(r1, 110, 12)!;
    expect(note.form).toBe('Form: 900 a day (typical weekday)');
    expect(note.why).toMatch(/1,320/);
    expect(note.why).toMatch(/17:00–20:00/);
    expect(formDayNote(r1, 75, 12)!.why).toBeNull(); // agrees with the form: nothing to explain
  });

  it('TimeFrame shows "Form: 900 a day" in both views; per day, it explains the app\'s total', () => {
    show(applyClientForm(s1(), form(b5()), FILE).project);
    mem.set('twinkle.crowdUnit', 'hour');
    expect(renderToStaticMarkup(createElement(TimeFrame, {}))).toContain('Form: 900 a day');
    mem.set('twinkle.crowdUnit', 'day');
    const out = renderToStaticMarkup(createElement(TimeFrame, {}));
    expect(out).toContain('Form: 900 a day');
    expect(out).toMatch(/1,320 is 110 an hour/);
    mem.delete('twinkle.crowdUnit');
  });

  it('a crowd worked out from the day says so; per day it is the form\'s own total, with nothing to explain', () => {
    const r = b5();
    r.scenarios[0].arrivalsPerHour = null;
    show(applyClientForm(s1(), form(r), FILE).project);
    mem.set('twinkle.crowdUnit', 'day');
    const out = renderToStaticMarkup(createElement(TimeFrame, {}));
    expect(out).toContain('worked out from 900 a day');
    // QA 11c option 2: the day is shaped but totals the form's 900, so the box shows 900 and no "differs" note.
    expect(out).toContain('value="900"');
    expect(out).not.toMatch(/worked out for 17:00–20:00|not the form/);
    mem.delete('twinkle.crowdUnit');
  });
});

describe('R5b 2. a leftover row can replace a zone another row filled, only when asked', () => {
  const plan = ['Skincare (1)', 'Skincare (2)', 'Cafe', 'BOH'];
  const row = (n: number, name: string, weight_pct: number | null, description: string | null = null) => ({ row: n, name, description, brands: [], weight_pct, dwell_s: null, role: null, notes: null, refs: {} });
  const reading = (): ClientFormReading => ({
    ...b5(), entrances: [], scenarios: [], context: {},
    zones: [row(1, 'Skincare (1)', 10), row(2, 'Skincare (2)', 20, 'K-beauty'), row(3, 'Cafe', 5), row(4, 'BOH', null), row(7, 'Pop-up', 1)],
  });
  const catOf = (p: Project, name: string) => p.context.categories.find((c) => c.name === name)!;
  const zoneOf = (p: Project, name: string) => p.floorPlan.zones.find((z) => z.name === name)!;

  it('claimed zones are offered separately, each naming the row that filled it', () => {
    const f = form(reading());
    const { project, matched } = applyClientForm(s1(plan), f, 'B3.pdf');
    expect(matchableZones(project, 7, matched)).toEqual([]);
    expect(claimedZones(project, 7, matched).map((c) => [c.zone.name, c.row, c.rowName])).toEqual([
      ['Skincare (1)', 1, 'Skincare (1)'], ['Skincare (2)', 2, 'Skincare (2)'], ['Cafe', 3, 'Cafe'], ['BOH', 4, 'BOH'],
    ]);
  });

  it("without the replace flag it is refused; with it, the old row's values go and the new row's apply", () => {
    const f = form(reading());
    const { project } = applyClientForm(s1(plan), f, 'B3.pdf');
    const sk2 = zoneOf(project, 'Skincare (2)');
    expect(zoneOf(project, 'Skincare (2)').description).toBe('K-beauty');
    expect(matchFormZone(project, f, 7, sk2.id).project).toBe(project);
    const res = matchFormZone(project, f, 7, sk2.id, true);
    expect(res.replaced).toBe(2);
    const p = res.project;
    expect(catOf(p, 'Skincare (2)').weight).toBeCloseTo((1 / 20) * 10, 6);
    expect(catOf(p, 'Skincare (2)').from?.weight).toMatchObject({ field: 'zone.7.share_pct' });
    expect(zoneOf(p, 'Skincare (2)').description).toBeUndefined(); // row 2's description is gone; row 7 gives none
    expect(zoneOf(p, 'Skincare (2)').from?.description).toBeUndefined();
    expect(catOf(p, 'Skincare (1)').from?.weight).toMatchObject({ field: 'zone.1.share_pct' }); // other zones untouched
  });
});

describe('R5b 3. where the mix and the zone pulls come from is worded from their real source', () => {
  it('Why this mix: client form names the file; your numbers; otherwise an estimate', () => {
    const { project: p } = applyClientForm(s1(), form(b5()), FILE);
    const sc = formScenarios(p)[0];
    expect(mixWhy(sc)).toMatchObject({ badge: 'From client form', text: expect.stringContaining(FILE) });
    expect(mixWhy({ ...sc, missionMixSource: 'manual', from: { ...sc.from, missionMix: { kind: 'user' } } }).badge).toBe('Your numbers');
    expect(mixWhy({ ...sc, missionMixSource: 'survey-proxy', from: undefined }).badge).toBe('Estimate');
  });

  it("How it works: the zone pulls and dwell say the client form when the form gave them, the AI estimate otherwise", () => {
    const { project: p } = applyClientForm(s1(), form(b5()), FILE);
    expect(inputSource(p.context, 'weight')).toMatch(/client form B5_S1_form\.pdf/);
    expect(inputSource(p.context, 'weight')).not.toMatch(/AI/);
    expect(inputSource(p.context, 'dwellBaseline')).toMatch(/client form B5_S1_form\.pdf/);
    const blank = s1();
    expect(inputSource(blank.context, 'weight')).toMatch(/AI estimate you checked in Design/);
    const typed = { ...blank.context, categories: blank.context.categories.map((c) => ({ ...c, weightEdited: true })) };
    expect(inputSource(typed, 'weight')).toMatch(/your numbers/i);
  });
});

describe('R5b 4. scenarios the form creates get distinct names', () => {
  it('two "Normal day" rows are told apart by day type and hours; a unique name stays as it is', () => {
    const r = b5();
    r.scenarios = [r.scenarios[0], { ...r.scenarios[1], row: 2, preset: 'normal' }, { ...r.scenarios[1], row: 3 }];
    const names = formScenarios(applyClientForm(s1(), form(r), FILE).project).map((s) => s.name);
    expect(names).toEqual(['Normal day · Weekday 17:00–20:00', 'Normal day · Weekend 12:00–18:00', 'Sale or promotion']);
    expect(new Set(names).size).toBe(3);
  });

  it('rows alike in every way still get distinct names', () => {
    const r = b5();
    r.scenarios = [r.scenarios[0], { ...r.scenarios[0], row: 2 }];
    const names = formScenarios(applyClientForm(s1(), form(r), FILE).project).map((s) => s.name);
    expect(new Set(names).size).toBe(2);
  });
});

describe('R5b 5. zone-demand cards show the full zone name', () => {
  it('a long name is not cut: it wraps, and the full name is on hover', () => {
    const long = 'Make Up Prestige Brand Spa';
    show(applyClientForm(s1(['Skincare', long, 'Cashier']), form(b5()), FILE).project);
    const out = renderToStaticMarkup(createElement(DemandStep));
    const tag = out.match(new RegExp(`<span[^>]*>${long}</span>`))?.[0];
    expect(tag).toBeTruthy();
    expect(tag).not.toMatch(/truncate/);
    expect(tag).toContain(`title="${long}"`);
  });
});
