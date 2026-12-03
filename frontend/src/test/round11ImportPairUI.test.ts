import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SourceChip } from '../components/SourceChip';
import { ZoningOptionalCard, zoningCardVisible } from '../components/ZoningReview';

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
