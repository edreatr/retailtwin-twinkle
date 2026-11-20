import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Segmented } from '../components/ui';
import { GondolaOptions } from '../editor/GondolaOptions';

// vitest blanks CSS imports (even ?raw), so read the file itself; a variable specifier keeps tsc off the missing node types
const fsMod = 'node:fs';
const css: string = (await import(/* @vite-ignore */ fsMod)).readFileSync(new URL('../index.css', import.meta.url), 'utf8');

describe('liquid-glass switches (T8, R7 F1–F3)', () => {
  it('Segmented: a glass track; buttons keep their text, aria-pressed and the active class (import_review.py:101)', () => {
    const h = renderToStaticMarkup(createElement(Segmented, { value: 'b', onChange: () => {}, options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }] }));
    expect(h).toContain('glass-track');
    expect(h).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Alpha<\/button>/);
    expect(h).toMatch(/<button[^>]*aria-pressed="true"[^>]*class="[^"]*soft-segmented-active[^"]*"[^>]*>Beta<\/button>/);
  });
  it('GondolaOptions: S/M/L/Custom is a glass Segmented, the picked finish has the glass selected state', () => {
    const h = renderToStaticMarkup(createElement(GondolaOptions, { value: { size: 'custom', finish: 'light' }, onChange: () => {} }));
    expect(h).toContain('glass-track');
    expect(h).toMatch(/<button[^>]*aria-pressed="true"[^>]*disabled=""[^>]*>Custom<\/button>/);
    expect(h).toMatch(/<button[^>]*aria-pressed="true"[^>]*class="[^"]*glass-thumb[^"]*"[^>]*>.*Light grey<\/button>/);
    expect(h.match(/glass-thumb/g)).toHaveLength(1); // only the picked finish (the sliding thumb mounts after layout)
  });
  it('glass classes live in index.css, with a solid fallback and a reduced-motion rule', () => {
    for (const sel of ['.glass-track', '.glass-thumb', '.glass-thumb[data-moving]']) expect(css).toContain(sel);
    expect(css).toMatch(/\.glass-thumb\s*{[^}]*backdrop-filter:[^}]*blur\([^}]*saturate\(/);
    expect(css).toMatch(/@supports not \(backdrop-filter: blur\(1px\)\)\s*{[^@]*\.glass-thumb/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*{[^@]*\.glass-thumb[^}]*transition: none/);
  });
});
