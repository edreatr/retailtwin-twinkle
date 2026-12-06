import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SourceChip } from '../components/SourceChip';
import { ZoningOptionalCard, zoningCardVisible } from '../components/ZoningReview';
import { ScenarioPicker, formButtonLabel } from '../pages/ScenarioPage';
import { selectActiveScenario, useProject } from '../store/projectStore';

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe('SourceChip', () => {
  it('renders nothing without a source', () => expect(html(createElement(SourceChip, {}))).toBe(''));
  it('names the source kind and puts file, page and label in the tooltip', () => {
    const out = html(createElement(SourceChip, { from: { kind: 'client-form', file: 'B1.pdf', page: 2, label: 'Zone 1 · Share of sales %' } }));
    expect(out).toContain('From client form');
    expect(out).toContain('title="B1.pdf · p.2 · Zone 1 · Share of sales %"');
  });
  it('labels a zoning plan and the user', () => {
    expect(html(createElement(SourceChip, { from: { kind: 'zoning-plan', file: 'S1.pdf' } }))).toContain('From zoning plan');
    expect(html(createElement(SourceChip, { from: { kind: 'user' } }))).toContain('Your numbers');
  });
});

describe('optional zoning card', () => {
  it('shows with a model alone, and Skip hides it', () => {
    expect(zoningCardVisible({ model: true, plan: false, skipped: false })).toBe(true);
    expect(zoningCardVisible({ model: true, plan: false, skipped: true })).toBe(false);
  });
  it('stays away without a model or once a plan is added', () => {
    expect(zoningCardVisible({ model: false, plan: false, skipped: false })).toBe(false);
    expect(zoningCardVisible({ model: true, plan: true, skipped: false })).toBe(false);
  });
  it('offers Add and Skip', () => {
    const out = html(createElement(ZoningOptionalCard, { onAdd: () => {}, onSkip: () => {} }));
    expect(out).toContain('Have a zoning plan?');
    expect(out).toContain('Skip');
  });
});

describe('Scenario page: form button and picker', () => {
  it('reads "Reupload form" once a client form is set, whether it was a PDF or a Word copy (R5b 6)', () => {
    expect(formButtonLabel(null)).toBe('Fill from client form');
    expect(formButtonLabel({ file: 'B5.pdf' })).toBe('Reupload form');
    expect(formButtonLabel({ file: 'B1_form.docx' })).toBe('Reupload form');
  });
  it('lists the scenarios, marks the active one, and switching sets the active scenario', () => {
    useProject.getState().newBlank();
    useProject.getState().addScenario('custom');
    const { scenarios } = useProject.getState().project;
    const [a, b] = scenarios;
    useProject.getState().setActiveScenario(a.id);
    const out = html(createElement(ScenarioPicker, { scenarios, activeId: a.id, onChange: () => {} }));
    expect(out).toContain(`value="${b.id}"`);
    expect(out).toContain(`<option value="${a.id}" selected`);
    useProject.getState().setActiveScenario(b.id);
    expect(selectActiveScenario(useProject.getState().project).id).toBe(b.id);
  });
  it('shows nothing with one scenario', () => {
    expect(html(createElement(ScenarioPicker, { scenarios: [{ id: 'x', name: 'X' }], activeId: 'x', onChange: () => {} }))).toBe('');
  });
});

describe('round 11b: the zoning review preview names every zone (A3)', () => {
  it('draws each zone with its number and its name, inside the plan', async () => {
    const { FloorPlanPreview } = await import('../components/FloorPlanPreview');
    const { buildSampleProject } = await import('../domain/sample');
    const fp = buildSampleProject().floorPlan;
    const zones = [...fp.zones, { ...fp.zones[0], id: 'z-long', name: 'Make Up Prestige Brand Spa' }];
    const out = html(createElement(FloorPlanPreview, { fp: { ...fp, zones }, cats: [], paletteZones: true }));
    expect((out.match(/data-testid="zone-number"/g) ?? []).length).toBe(zones.length);
    const names = [...out.matchAll(/data-testid="zone-name"[^>]*>([^<]*)</g)].map((m) => m[1]).join(' ');
    for (const z of zones) for (const w of z.name.toUpperCase().split(/\s+/)) expect(names).toContain(w);
  });
});
