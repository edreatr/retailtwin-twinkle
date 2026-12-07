import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import B5 from '../../../fixtures/round11/B5.expected.json';
import CONTRACT from '../../../fixtures/round11/client_form_fields.json';
import { applyClientForm, formCrowd, type ClientFormRead, type ClientFormReading } from '../domain/clientForm';
import { openingOf } from '../domain/demand';
import { buildBlankProject } from '../domain/sample';
import { selectActiveScenario, syncProject, useProject } from '../store/projectStore';
import { DemandStep } from '../editor/StoreCategories';
import { ZonesStep } from '../editor/DesignFlow';
import { ScenarioPage, TimeFrame } from '../pages/ScenarioPage';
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
const show = (project: Project) => { useProject.setState({ project }); (useProject.getInitialState() as { project: Project }).project = project; };
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
// Server rendering reads the store's initial state: mirror the live one into it.
const page = () => { Object.assign(useProject.getInitialState(), useProject.getState()); return renderToStaticMarkup(createElement(ScenarioPage)); };
const designProgress = { storeType: true, zones: true, demand: false, layout: false } as never;

describe("R5c 1. the form's brands and share of sales are shown, each with its chip", () => {
  it('Zone demand: each zone row shows its brands as text and the client\'s share % next to the pull', () => {
    show(applyClientForm(s1(), form(b5()), FILE).project);
    const out = renderToStaticMarkup(createElement(DemandStep));
    const t = text(out);
    expect(t).toContain('Brands Brand A, Brand B, Brand C');
    expect(t).toContain('Brands Brand D, Brand E');
    expect(t).toMatch(/Share of sales 30 %/);
    expect(t).toMatch(/Share of sales 25 % → pull 8/);
    // The chip beside the brands cites the brands field.
    expect(out).toMatch(/Brand A, Brand B, Brand C<\/span>\s*<span title="[^"]*Brands[^"]*"/);
  });

  it("Design zone cards show the zone's brands and share of sales with chips", () => {
    show(applyClientForm(s1(), form(b5()), FILE).project);
    const t = text(renderToStaticMarkup(createElement(ZonesStep, { p: designProgress })));
    expect(t).toContain('Brands Brand A, Brand B, Brand C');
    expect(t).toMatch(/Share of sales 15 %/);
  });
});

describe("R5c 3. a form message goes when another project is opened", () => {
  const MSG = 'This is not the Retail Twin client form.';
  const opens: [string, () => void][] = [
    ['Load sample', () => useProject.getState().loadSample()],
    ['New project', () => useProject.getState().newBlank()],
    ['Open JSON', () => { const s = useProject.getState(); expect(s.importJson(JSON.stringify({ format: 'retail-twin-project', schemaVersion: 12, project: s1() }))).toEqual({ ok: true }); }],
  ];
  for (const [name, open] of opens) {
    it(`${name} clears the form error and the form review`, () => {
      show(s1());
      useProject.getState().setFormNotice({ error: MSG, review: { matched: [], unmatched: [], warnings: ['Check this'] } });
      expect(page()).toContain(MSG);
      open();
      expect(useProject.getState().formNotice).toEqual({ error: '', review: null });
      expect(useProject.getState().clientFormRead).toBeNull();
      const out = page();
      expect(out).not.toContain(MSG);
      expect(out).not.toContain('Check this');
    });
  }
});

describe('R5c 2. scenario names survive Save JSON → Open JSON', () => {
  it("form-made names like 'Normal day · Weekday 17:00–20:00' come back as saved", () => {
    const r = b5();
    r.scenarios = [r.scenarios[0], { ...r.scenarios[1], row: 2, preset: 'normal' }];
    show(applyClientForm(s1(), form(r), FILE).project);
    const before = useProject.getState().project.scenarios.map((s) => s.name);
    expect(before).toContain('Normal day · Weekday 17:00–20:00');
    expect(useProject.getState().importJson(useProject.getState().exportJson())).toEqual({ ok: true });
    expect(useProject.getState().project.scenarios.map((s) => s.name)).toEqual(before);
  });
});

describe('R5c 5. zone-demand rows break names only between words', () => {
  it("the name keeps room for a whole word (chips wrap to their own line instead), full name on hover", () => {
    show(applyClientForm(s1(), form(b5()), FILE).project);
    const out = renderToStaticMarkup(createElement(DemandStep));
    for (const name of ["Men's Grooming", 'Make Up']) {
      const esc = name.replace("'", '&#x27;');
      const row = out.match(new RegExp(`<div class="([^"]*)"><span[^>]*></span><span class="([^"]*)" title="${esc}">${esc}</span>`));
      expect(row, name).toBeTruthy();
      // The row wraps, so the chips and the pull move to the next line rather than squeezing the name.
      expect(row![1].split(' ')).toContain('flex-wrap');
      // The name cannot shrink to below a word (min-w-0 let it, and break-words then cut words: "Groomi / ng").
      expect(row![2]).not.toMatch(/\bmin-w-0\b/);
      expect(row![2]).toMatch(/min-w-\[\d+(\.\d+)?rem\]/);
    }
  });
});

describe('R5c 6. Design zone cards are not cramped', () => {
  it('the full name is on hover, the name row holds only the name, and the chips row wraps without cutting "Demand"', () => {
    const long = 'Make Up Prestige Brand Spa';
    const p = applyClientForm(s1(['Skincare', long, 'Cashier']), form(b5()), FILE).project;
    // A zone named by the zoning plan: its chip used to sit beside the name, squeezing it.
    show({ ...p, floorPlan: { ...p.floorPlan, zones: p.floorPlan.zones.map((z) => ({ ...z, from: { ...z.from, name: { kind: 'zoning-plan' as const, file: 'S1_zoning.pdf' } } })) } });
    const out = renderToStaticMarkup(createElement(ZonesStep, { p: designProgress }));
    const input = out.match(new RegExp(`<input[^>]*value="${long}"[^>]*/?>`))?.[0];
    expect(input).toContain(`title="${long}"`);
    // The name row: the input, then only the "Show on the plan" button (no chip beside the name).
    const nameRow = out.match(new RegExp(`<div class="[^"]*"><input[^>]*value="${long}"[^>]*/?>(.*?)</div>`))?.[1] ?? '';
    expect(nameRow).not.toContain('From zoning plan');
    expect(out).toContain('From zoning plan');
    // The chips row wraps, and "Demand" with its pill never shrinks.
    const chipsRow = out.match(/<div class="(mt-1 [^"]*)"><span title="[^"]*"/)?.[1] ?? '';
    expect(chipsRow.split(' ')).toContain('flex-wrap');
    const demand = out.match(/<span class="([^"]*)">Demand </)?.[1] ?? '';
    expect(demand.split(' ')).toEqual(expect.arrayContaining(['whitespace-nowrap', 'shrink-0']));
  });
});

describe("R5c 4. 'Use the … number' uses the form's visitors a day when there is one", () => {
  const timeFrame = () => { Object.assign(useProject.getInitialState(), useProject.getState()); return text(renderToStaticMarkup(createElement(TimeFrame, {}))); };
  it("after the user types their own number, the reset offers the form's day figure (its average per open hour)", () => {
    show(applyClientForm(s1(), form(b5()), FILE).project);
    let sc = selectActiveScenario(useProject.getState().project);
    useProject.getState().patchScenario(sc.id, { crowd: { level: 'custom', arrivalsPerHour: 42 } });
    sc = selectActiveScenario(useProject.getState().project);
    expect(sc.from?.crowd?.kind).toBe('user');
    expect(timeFrame()).toContain("Use the client form's number (900 a typical weekday)");
    expect(timeFrame()).not.toMatch(/Use the normal day number/);
    const opening = openingOf(useProject.getState().project.context);
    const fc = formCrowd(sc, opening)!;
    // The day's average per open hour; with shaping on, the 17:00–20:00 window is busier than that.
    const want = 900 / (opening.close - opening.open);
    expect(fc.crowd.arrivalsPerHour).toBe(want);
    // Applying it keeps the form's chip: "From client form · worked out from 900 a day".
    useProject.getState().patchScenario(sc.id, { crowd: fc.crowd, from: { ...sc.from, crowd: fc.from } });
    sc = selectActiveScenario(useProject.getState().project);
    expect(sc.crowd.arrivalsPerHour).toBe(want);
    expect(sc.from?.crowd).toMatchObject({ kind: 'client-form', field: 'footfall.weekday_per_day', raw: 'worked out from 900 a day' });
    expect(timeFrame()).toContain('worked out from 900 a day');
  });

  it('no form day figure for the day type: the built-in number as before', () => {
    const p = s1();
    show({ ...p, scenarios: p.scenarios.map((s) => ({ ...s, crowd: { level: 'custom', arrivalsPerHour: 42 } })) });
    expect(formCrowd(selectActiveScenario(p), openingOf(p.context))).toBeNull();
    expect(timeFrame()).toMatch(/Use the normal day number/);
  });
});
