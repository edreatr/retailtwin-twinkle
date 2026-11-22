/**
 * Client for POST /api/v1/context/suggest (backend/app/api/v1/context_suggest.py). The backend holds the LLM API key;
 * the front end never sees it. If the request fails for any reason, the caller gets the documented fallback
 * (32/43/14/11 mix, equal category weights) labelled 'default-fallback', so the workflow never depends on the AI.
 */
import { MISSION_ORDER } from '../domain/missions';
import { DEFAULT_MIX } from '../domain/model';
import type { ContextSuggestion, MissionType } from '../domain/types';

export interface SuggestRequest {
  location: string | null;
  storeType: string;
  categories: string[];
}

const RANGE = 0.25; // fallback range: ±25% of each default, a labelled assumption

export function fallbackSuggestion(req: SuggestRequest, error: string): ContextSuggestion {
  const n = Math.max(1, req.categories.length);
  const eq = Math.round((1000 / n)) / 10;
  return {
    status: 'default-fallback',
    missionMix: Object.fromEntries(
      MISSION_ORDER.map((m) => [m, { base: DEFAULT_MIX[m], low: Math.round(DEFAULT_MIX[m] * (1 - RANGE)), high: Math.round(DEFAULT_MIX[m] * (1 + RANGE)) }]),
    ) as Record<MissionType, { base: number; low: number; high: number }>,
    mixRationale: 'Default mix: survey-weight proxy (Anić, Radas & Miller 2008). Weak evidence. Ranges are ±25%, an assumption.',
    categories: req.categories.map((name) => ({
      name, weight: eq, low: Math.round(eq * (1 - RANGE) * 10) / 10, high: Math.round(eq * (1 + RANGE) * 10) / 10,
      type: 'destination', rationale: 'Equal weights: no evidence available. Replace with measured counts.', sources: [], confidence: 'low',
    })),
    model: null,
    generatedAt: new Date().toISOString(),
    inputs: { ...req },
    error,
  };
}

export async function suggestContext(req: SuggestRequest, signal?: AbortSignal): Promise<ContextSuggestion> {
  try {
    const res = await fetch('/api/v1/context/suggest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req), signal });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return fallbackSuggestion(req, `Server returned ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    return (await res.json()) as ContextSuggestion;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return fallbackSuggestion(req, `Could not reach the backend (${(e as Error).message}).`);
  }
}
