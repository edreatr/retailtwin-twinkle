import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
});
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoreTypeQuestion } from '../components/StoreTypePicker';
import { useProject } from '../store/projectStore';


// zustand's server snapshot is the initial state, so sync it with the live one before each render
const sync = () => void Object.assign(useProject.getInitialState(), useProject.getState());

describe('T4: store type is one compact line', () => {
  const render = () => (sync(), renderToStaticMarkup(createElement(StoreTypeQuestion)));
  it('short label, no wrapping row, help only in the tooltip button', () => {
    useProject.getState().patchContext({ retailType: 'custom', retailTypeChosen: false, customStoreType: '' });
    const h = render();
    expect(h).toContain('Store type');
    expect(h).not.toContain('What type of store are you designing for?</span>');
    expect(h).not.toContain('flex-wrap');
    expect(h).not.toContain('basis-full');
    expect(h).toContain('Required');
    expect(h).toContain('border-warn');
    expect(h).toMatch(/<button[^>]*aria-label="Pick the closest type/);
  });
  it('answered preset shows its description in the tooltip and the Answered badge', () => {
    useProject.getState().setRetailType('beauty');
    const h = render();
    expect(h).toContain('Answered');
    expect(h).not.toContain('flex-wrap');
    expect(h).toMatch(/<button[^>]*aria-label="[^"]*usual categories/);
  });
  it('Custom keeps the description input on the same line', () => {
    useProject.getState().setRetailType('custom');
    useProject.getState().patchContext({ customStoreType: 'QA boutique', retailTypeChosen: true });
    const h = render();
    expect(h).toContain('aria-label="Describe your store type"');
    expect(h).not.toContain('flex-wrap');
  });
});

