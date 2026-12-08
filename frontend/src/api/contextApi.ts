/**
 * Clients for the AI suggestion endpoints (backend/app/api/v1/context_suggest.py). The Context section's Suggest action
 * asks for the mix, category properties and arrival rate in one call; a CUSTOM scenario can also ask for a mix from
 * its event description. Never called during a run or on a layout edit. The backend holds the
 * API key. If a request fails for any reason, the caller gets the documented fallback, labelled 'default-fallback'.
 */
import { MISSION_ORDER } from '../domain/missions';
import { DEFAULT_MIX } from '../domain/model';
import type { CategoriesSuggestion, ContextSuggestion, MissionType, MixSuggestion, WeightSuggestion } from '../domain/types';

export interface WeightsRequest {
  location: string | null;
  storeType: string;
  categories: string[];
}

export interface MixRequest {
  storeType: string;
  scenarioName: string;
  description: string;
  dayType: 'weekday' | 'weekend' | 'custom';
}

const RANGE = 0.25; // fallback range: ±25% of each default, a labelled assumption

export function fallbackWeights(req: WeightsRequest, error: string): WeightSuggestion {
  const eq = Math.round(1000 / Math.max(1, req.categories.length)) / 10;
  return {
    status: 'default-fallback',
    categories: req.categories.map((name) => ({
      name, weight: eq, low: Math.round(eq * (1 - RANGE) * 10) / 10, high: Math.round(eq * (1 + RANGE) * 10) / 10,
      type: 'destination', rationale: 'Equal weights: no evidence available.', sources: [], confidence: 'low',
    })),
    model: null,
    generatedAt: new Date().toISOString(),
    inputs: { ...req },
    error,
  };
}

export function fallbackMix(req: MixRequest, error: string): MixSuggestion {
  return {
    status: 'default-fallback',
    missionMix: Object.fromEntries(
      MISSION_ORDER.map((m) => [m, { base: DEFAULT_MIX[m], low: Math.round(DEFAULT_MIX[m] * (1 - RANGE)), high: Math.round(DEFAULT_MIX[m] * (1 + RANGE)) }]),
    ) as Record<MissionType, { base: number; low: number; high: number }>,
    rationale: 'Default mix: survey-weight proxy (Anić, Radas & Miller 2008).',
    model: null,
    generatedAt: new Date().toISOString(),
    inputs: { ...req },
    error,
  };
}

async function post<T>(path: string, body: unknown, fallback: (error: string) => T, signal?: AbortSignal): Promise<T> {
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return fallback(`Server returned ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    return (await res.json()) as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return fallback(`Could not reach the backend (${(e as Error).message}).`);
  }
}

export const suggestWeights = (req: WeightsRequest, signal?: AbortSignal) =>
  post<WeightSuggestion>('/api/v1/context/suggest-weights', req, (e) => fallbackWeights(req, e), signal);

export const suggestMix = (req: MixRequest, signal?: AbortSignal) =>
  post<MixSuggestion>('/api/v1/scenario/suggest-mix', req, (e) => fallbackMix(req, e), signal);

export type ContextRequest = ContextSuggestion['inputs'];

/** Neutral defaults: the proxy mix, equal weights, 30 s dwell with no range, stop multiplier 1, 90 arrivals per hour. */
export function fallbackContext(req: ContextRequest, error: string): ContextSuggestion {
  const m = fallbackMix({ storeType: req.storeType, scenarioName: 'Context', description: 'from context', dayType: 'weekday' }, error);
  const w = fallbackWeights({ location: req.location, storeType: req.storeType, categories: req.categories }, error);
  return {
    status: 'default-fallback', missionMix: m.missionMix, mixRationale: m.rationale,
    categories: w.categories.map((c) => ({ ...c, dwellSec: { base: 30, low: 30, high: 30 }, stopMultiplier: 1 })),
    arrivalsPerHour: { base: 90, low: Math.round(90 * (1 - RANGE)), high: Math.round(90 * (1 + RANGE)) },
    arrivalsRationale: "Default: the Normal scenario's moderate level (assumption).",
    model: null, generatedAt: new Date().toISOString(), inputs: { ...req }, error,
  };
}

export const suggestContext = (req: ContextRequest, signal?: AbortSignal) =>
  post<ContextSuggestion>('/api/v1/context/suggest', req, (e) => fallbackContext(req, e), signal);

export type CategoriesRequest = CategoriesSuggestion['inputs'];

/** Placeholders, labelled: equal popularity, 30 s browse time, stop multiplier 1. */
export function fallbackCategories(req: CategoriesRequest, error: string): CategoriesSuggestion {
  const eq = Math.round(1000 / Math.max(1, req.categories.length)) / 10;
  return {
    status: 'default-fallback',
    categories: req.categories.map((c) => ({
      name: c.name, weight: eq, low: eq, high: eq, type: 'destination', rationale: 'Placeholder: no AI estimate available.', sources: [], confidence: 'low',
      dwellSec: { base: 30, low: 30, high: 30 }, stopMultiplier: 1,
    })),
    model: null, generatedAt: new Date().toISOString(), inputs: { ...req }, warnings: [], error,
  };
}

/** Design page: every category's popularity, browse time and stop multiplier, using the designer's own information. */
export const suggestCategories = (req: CategoriesRequest, signal?: AbortSignal) =>
  post<CategoriesSuggestion>('/api/v1/context/suggest-categories', req, (e) => fallbackCategories(req, e), signal);

/** One live step of the zone estimate: a stage, a web search the AI sent (its real query), or a page the search found. */
export type EstimateEvent =
  | { type: 'stage'; text: string }
  | { type: 'search'; query: string }
  | { type: 'source'; title: string; url: string };

/**
 * The zone estimate with live progress: the backend streams NDJSON, one progress event per line (each real web search
 * and each page it found), then the result. Falls back to the plain request if the stream is not available.
 */
export async function suggestCategoriesStream(req: CategoriesRequest, onEvent: (e: EstimateEvent) => void, signal?: AbortSignal): Promise<CategoriesSuggestion> {
  let res: Response;
  try {
    res = await fetch('/api/v1/context/suggest-categories/stream', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req), signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return fallbackCategories(req, `Could not reach the backend (${(e as Error).message}).`);
  }
  if (!res.ok || !res.body) return suggestCategories(req, signal); // an older backend without the stream
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as EstimateEvent | { type: 'result'; data: CategoriesSuggestion };
        if (msg.type === 'result') return msg.data;
        onEvent(msg);
      }
      if (done) break;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return fallbackCategories(req, `The estimate stream broke off (${(e as Error).message}).`);
  }
  return fallbackCategories(req, 'The estimate stream ended without a result.');
}
