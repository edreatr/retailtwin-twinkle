/** The layout search's AI helper (backend app/layout/plan.py). Always resolves: on any failure, an empty ranking. */
import type { GoalKind } from '../analysis/brief';
import type { DesignConcept } from '../analysis/newLayout';

export interface PlanRequest {
  storeType: string;
  brief: { id: string; text: string }[];
  customGoal: string | null;
  categories: { id: string; text: string }[];
  zones: { id: string; name: string; categoryId: string | null; metresFromEntrance: number }[];
  moves: { id: string; text: string }[];
}

export interface PlanResponse {
  status: 'ai-suggested' | 'default-fallback';
  order: string[];
  reasons: { id: string; why: string }[];
  goals: { kind: GoalKind; categoryId: string | null }[];
  model: string | null;
  error?: string | null;
}

export interface BriefChatResponse {
  status: 'ai-suggested' | 'default-fallback';
  reply: string;
  storeGoals: { kind: 'more-footfall' | 'less-crowding' | 'faster-quick' | 'more-spontaneous' | 'more-seen'; categoryId: string | null }[];
  zoneGoals: { zoneId: string; aim: 'seen' | 'stops' | 'less-crowded' | 'quieter' }[];
  lockZones: string[];
  untestable: string | null;
  error?: string | null;
}

/** The brief assistant: a message in plain words, turned into goals and locks. Always resolves. */
export async function briefChat(req: {
  storeType: string;
  message: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  categories: { id: string; text: string }[];
  zones: { id: string; name: string; categoryId: string | null }[];
  briefSoFar: string[];
}): Promise<BriefChatResponse> {
  const fallback = (error: string): BriefChatResponse => ({ status: 'default-fallback', reply: "I can't reach the AI right now. Use the map to set goals and locks.", storeGoals: [], zoneGoals: [], lockZones: [], untestable: null, error });
  try {
    const res = await fetch('/api/v1/layout/brief-chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    if (!res.ok) return fallback(`Server returned ${res.status}`);
    return (await res.json()) as BriefChatResponse;
  } catch (e) {
    return fallback(`Could not reach the backend (${(e as Error).message}).`);
  }
}

export type NoteAction = 'lock' | 'seen' | 'stops' | 'less-crowded' | 'quieter';

export interface InterpretResponse {
  status: 'ai-suggested' | 'default-fallback';
  actions: NoteAction[];
  untestable: string | null;
  error?: string | null;
}

/** A note on one fixture or area, turned by the AI into a lock and / or goals. Always resolves. */
export async function interpretNote(req: { target: 'fixture' | 'zone'; name: string; text: string; storeType: string }): Promise<InterpretResponse> {
  const fallback = (error: string): InterpretResponse => ({ status: 'default-fallback', actions: [], untestable: null, error });
  try {
    const res = await fetch('/api/v1/layout/interpret', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    if (!res.ok) return fallback(`Server returned ${res.status}`);
    return (await res.json()) as InterpretResponse;
  } catch (e) {
    return fallback(`Could not reach the backend (${(e as Error).message}).`);
  }
}

export async function planMoves(req: PlanRequest): Promise<PlanResponse> {
  const fallback = (error: string): PlanResponse => ({ status: 'default-fallback', order: [], reasons: [], goals: [], model: null, error });
  try {
    const res = await fetch('/api/v1/layout/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    if (!res.ok) return fallback(`Server returned ${res.status}`);
    return (await res.json()) as PlanResponse;
  } catch (e) {
    return fallback(`Could not reach the backend (${(e as Error).message}).`);
  }
}

export interface ConceptRequest {
  storeType: string;
  widthM: number;
  depthM: number;
  entranceSide: string;
  brief: { id: string; text: string }[];
  customGoal: string | null;
  categories: { id: string; name: string; demandPct: number; floorPct: number; role?: string | null }[];
  findings: string[];
  /** The store's own fixtures per category, e.g. "Skincare: 3 gondolas, 1 table". */
  fixtures: string[];
  /** Also propose up to 2 new fixture ideas. */
  ideas: boolean;
  /** The designer's design principles, followed over the usual retail rules. */
  principles: string[];
}

export interface ConceptResponse {
  status: 'ai-suggested' | 'default-fallback';
  concepts: DesignConcept[];
  model?: string | null;
  error?: string | null;
}

/** Whole new layout: the AI's design concepts (style, category order, floor shares). Never throws. */
export async function proposeConcepts(req: ConceptRequest): Promise<ConceptResponse> {
  const fallback = (error: string): ConceptResponse => ({ status: 'default-fallback', concepts: [], error });
  try {
    const res = await fetch('/api/v1/layout/concepts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    if (!res.ok) return fallback(`Server returned ${res.status}`);
    return (await res.json()) as ConceptResponse;
  } catch (e) {
    return fallback(`Could not reach the backend (${(e as Error).message}).`);
  }
}
