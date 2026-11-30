import { describe, expect, it } from 'vitest';
import { demandSource } from '../domain/categoryEstimate';
import type { Category, CategoryEstimateMeta, StoreContext } from '../domain/types';

const cat = (extra: Partial<Category> = {}): Category => ({ id: 'c1', name: 'Discovery zone', color: '#888', weight: 7, rationale: 'why', confidence: 'low', sources: [], ...extra });
const meta = (status: CategoryEstimateMeta['status']): CategoryEstimateMeta => ({
  status, signature: 's', model: status === 'ai-suggested' ? 'claude-opus-5-5' : null, generatedAt: '2026-11-24T09:00:00Z', warnings: [], error: null,
});
const ctx = (status: CategoryEstimateMeta['status'], extra: Partial<StoreContext> = {}) =>
  ({ retailType: 'custom', customStoreType: 'Matcha shop', categories: [], categoryEstimate: meta(status), ...extra }) as unknown as StoreContext;

describe('where a zone demand value came from', () => {
  it('an AI estimate names the model, the day and exactly what the AI read', () => {
    const s = demandSource(cat({ description: 'new arrivals', userInfo: 'best seller' }), ctx('ai-suggested', { categoryNotes: 'busy at lunch' }));
    expect(s).toMatchObject({ origin: 'ai', aiEstimated: true, model: 'claude-opus-5-5', date: '24 Nov 2026', confidence: 'low' });
    expect(s.inputs.map((i) => i.label)).toEqual(['Store type', 'Zone name', 'Description', 'Your notes on this zone', 'Your notes on the store']);
    expect(s.inputs[0].value).toBe('Matcha shop');
  });

  it("separates the designer's information from published sources", () => {
    const s = demandSource(cat({ sources: ["Designer's information", 'ICSC Shopper Survey 2023'] }), ctx('ai-suggested'));
    expect(s.published).toEqual([{ title: 'ICSC Shopper Survey 2023' }]);
    expect(s.usedDesignerInfo).toBe(true);
  });

  it('web pages the search found are listed with their link and the passage used', () => {
    const references = [{ id: 3, title: 'US Beauty Market 2025', url: 'https://www.circana.com/post/x', quote: 'Makeup remained the largest prestige beauty category' }];
    const s = demandSource(cat({ references, sources: ["Designer's information", 'US Beauty Market 2025 (https://www.circana.com/post/x)'] }), ctx('ai-suggested'));
    expect(s.published).toEqual([{ title: 'US Beauty Market 2025', url: 'https://www.circana.com/post/x', quote: 'Makeup remained the largest prestige beauty category' }]);
    expect(s.usedDesignerInfo).toBe(true);
  });

  it('only lists inputs that were given', () => {
    expect(demandSource(cat(), ctx('ai-suggested')).inputs.map((i) => i.label)).toEqual(['Store type', 'Zone name']);
  });

  it('a placeholder has no model, date or confidence', () => {
    expect(demandSource(cat(), ctx('default-fallback'))).toMatchObject({ origin: 'placeholder', aiEstimated: false, model: null, date: null, confidence: undefined });
  });

  it("a value the designer changed is theirs, while still showing what the AI's estimate was based on", () => {
    expect(demandSource(cat({ weightEdited: true }), ctx('ai-suggested'))).toMatchObject({ origin: 'designer', aiEstimated: true });
  });
});
