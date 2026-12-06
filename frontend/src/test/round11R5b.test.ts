import { describe, expect, it, vi } from 'vitest';

// The project store persists to localStorage, which the node test environment does not have.
const mem = vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  return m;
});
import B5 from '../../../fixtures/round11/B5.expected.json';
import CONTRACT from '../../../fixtures/round11/client_form_fields.json';
import { applyClientForm, formDayNote, type ClientFormRead, type ClientFormReading } from '../domain/clientForm';
import { buildBlankProject } from '../domain/sample';
import { syncProject, useProject } from '../store/projectStore';
import { TimeFrame } from '../pages/ScenarioPage';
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
    expect(note.form).toBe('Form: 900 a day');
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

  it('a crowd worked out from the day says so; per day it explains why the total differs', () => {
    const r = b5();
    r.scenarios[0].arrivalsPerHour = null;
    show(applyClientForm(s1(), form(r), FILE).project);
    mem.set('twinkle.crowdUnit', 'day');
    const out = renderToStaticMarkup(createElement(TimeFrame, {}));
    expect(out).toContain('worked out from 900 a day');
    expect(out).toMatch(/worked out for 17:00–20:00/);
    mem.delete('twinkle.crowdUnit');
  });
});
