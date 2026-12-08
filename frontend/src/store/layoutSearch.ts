/**
 * The layout search behind the New layout page, kept for the whole visit (not tied to the page) so it carries on in
 * the background and is still there when the designer comes back.
 *
 * 1. The AI ranks the safe moves worth testing for the brief (or the app's own order without it).
 * 2. Each move is tried on the current best layout: checked (no overlap, nothing blocked), then simulated quickly on
 *    the same shoppers. It is kept only if the brief gets clearly better; otherwise dropped, with the reason.
 * 3. The final layout gets a full run (all repeats, same shoppers as the original), for the comparison.
 * Saved in the browser's IndexedDB (results can be large), so a page reload brings back the brief, the chat and the
 * last result. A search that was still running when the page reloaded comes back at the brief, ready to start again.
 */
import { create } from 'zustand';
import { planMoves } from '../api/layoutApi';
import { designNotes, type DesignNote } from '../analysis/analysis';
import { briefScore, goalLabel, STORE_SLACK, storeNet, targetsOf, type Brief, type Goal, type Target } from '../analysis/brief';
import { acceptable, unreachableIds } from '../analysis/generate';
import { candidateMoves, type Cand } from '../analysis/moves';
import { measuresOf } from '../analysis/variantCompare';
import { storeTypeLabel } from '../domain/categories';
import type { Category, FloorPlan, Project, Scenario, SimulationResult } from '../domain/types';
import type { SimulationInput } from '../sim/engine';
import type { FromWorker, ToWorker } from '../sim/runner';
import { buildSimInput } from '../simulation/simInput';

/** Repeats per quick test, and how many moves to test at most. */
/** More days per test, so a change that only looked good by luck is not kept. */
export const QUICK_REPEATS = 4;
export const MAX_TESTS = 12;
export const MAX_KEPT = 6;
/** A move is kept only when it improves the brief score by at least this much. */
const KEEP_MARGIN = 1;
/** What a problem the change creates costs in the score (a high-priority one more than a medium one). */
const NEW_PROBLEM_COST = { high: 3, medium: 2 } as const;

/** Problems in `after` that were not in `before` (high and medium only): e.g. the busy fixture a swap left in the quiet spot. */
const newProblems = (beforeIds: Set<string>, after: readonly DesignNote[]) => after.filter((n) => n.priority !== 'low' && !beforeIds.has(n.id) && !n.id.startsWith('cold-'));
const problemsCost = (ps: readonly DesignNote[]) => ps.reduce((t, n) => t + (n.priority === 'high' ? NEW_PROBLEM_COST.high : NEW_PROBLEM_COST.medium), 0);

export type LogStatus = 'info' | 'testing' | 'kept' | 'dropped' | 'skipped';
export interface LogEntry {
  status: LogStatus;
  text: string;
  detail?: string;
  /** Objects or zones the move touches (for highlighting). */
  ids?: string[];
}

export type Phase = 'brief' | 'planning' | 'testing' | 'final' | 'done' | 'error';

export interface Search {
  phase: Phase;
  brief: Brief;
  /** Goals the AI made of the typed goal. */
  aiGoals: Goal[];
  log: LogEntry[];
  tested: number;
  kept: Cand[];
  /** The best layout so far. */
  fp: FloorPlan | null;
  /** The change being tried right now (the best layout with it applied) and what it moves; null between tests. */
  trial?: { fp: FloorPlan; ids: string[] } | null;
  /** Progress of the simulation running now (0–1), and overall (0–1). */
  fraction: number;
  overall: number;
  final: SimulationResult | null;
  /** True while the AI ranked the moves (false: the app's own order). */
  aiUsed: boolean;
  error?: string;
  stop?: boolean;
  /** The final check: is the new layout better overall than the current one (full run, same shoppers)? */
  assessment?: { better: boolean; newProblems: string[]; storeWorse?: boolean };
}

export const useSearch = create<{ searches: Record<string, Search> }>(() => ({ searches: {} }));

const get = (key: string) => useSearch.getState().searches[key];
const set = (key: string, p: Partial<Search>) =>
  useSearch.setState((s) => ({ searches: { ...s.searches, [key]: { ...s.searches[key], ...p } } }));
const log = (key: string, e: LogEntry) => set(key, { log: [...(get(key)?.log ?? []), e] });

/** Make (or keep) the search for a base result, starting at the brief step. */
export function ensureSearch(key: string, brief: Brief) {
  if (get(key)) return;
  useSearch.setState((s) => ({ searches: { ...s.searches, [key]: { phase: 'brief', brief, aiGoals: [], log: [], tested: 0, kept: [], fp: null, fraction: 0, overall: 0, final: null, aiUsed: false } } }));
  // Bring back what was saved for this run, unless the designer already started changing the fresh one.
  void loadSaved(key).then((saved) => {
    if (!saved) return;
    const cur = get(key);
    if (!cur || cur.phase !== 'brief' || cur.log.length || JSON.stringify(cur.brief) !== JSON.stringify(brief)) return;
    const running = saved.phase === 'planning' || saved.phase === 'testing' || saved.phase === 'final';
    const kept = (saved.kept ?? []).map((m) => ({ ...m, apply: (fp: FloorPlan) => fp }));
    useSearch.setState((st) => ({ searches: { ...st.searches, [key]: { ...saved, kept, trial: null, phase: running ? 'brief' : saved.phase, fraction: 0, overall: running ? 0 : saved.overall, stop: false } } }));
  });
}

/* ------------------------------------------------------------------ */
/* Saving (IndexedDB)                                                  */
/* ------------------------------------------------------------------ */

const DB = 'retailtwin-briefs';
const STORE = 'searches';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (st: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined; // storage blocked or full: the page still works, it just won't remember
  }
}

/** What is saved: everything except the move functions (only their text and ids are needed afterwards). */
type SavedSearch = Omit<Search, 'kept'> & { kept: Omit<Cand, 'apply'>[] };
const loadSaved = (key: string) => idb<SavedSearch>('readonly', (st) => st.get(key) as IDBRequest<SavedSearch>);

const timers = new Map<string, ReturnType<typeof setTimeout>>();
function scheduleSave(key: string) {
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => {
    const cur = get(key);
    if (!cur) return;
    const saved: SavedSearch = { ...cur, trial: null, kept: cur.kept.map(({ apply: _a, ...m }) => m) };
    void idb('readwrite', (st) => st.put(saved, key));
  }, 400));
}

// Save whenever a search changes (debounced per search).
useSearch.subscribe((s, prev) => {
  for (const key of Object.keys(s.searches)) if (s.searches[key] !== prev.searches[key]) scheduleSave(key);
});

/** A comparison the designer turned into the current layout, kept so New layout can show it again afterwards. */
export interface UsedLayout { search: SavedSearch; before: SimulationResult; plan: FloorPlan }
const usedKey = (resultId: string) => `used|${resultId}`;
/** Remember the comparison behind a used layout, under the result it became. */
export function saveUsed(resultId: string, search: Search, before: SimulationResult, plan: FloorPlan) {
  const saved: UsedLayout = { search: { ...search, kept: search.kept.map(({ apply: _a, ...m }) => m) }, before, plan };
  return idb('readwrite', (st) => st.put(saved, usedKey(resultId)));
}
export const loadUsed = (resultId: string) => idb<UsedLayout>('readonly', (st) => st.get(usedKey(resultId)) as IDBRequest<UsedLayout>);

export const setBrief = (key: string, brief: Brief) => set(key, { brief });
export const backToBrief = (key: string) => set(key, { phase: 'brief', log: [], tested: 0, kept: [], fp: null, trial: null, final: null, fraction: 0, overall: 0, stop: false, error: undefined, assessment: undefined });
export const stopSearch = (key: string) => set(key, { stop: true });
export function dropSearch(key: string) {
  void idb('readwrite', (st) => st.delete(key));
  useSearch.setState((s) => {
    const searches = { ...s.searches };
    delete searches[key];
    return { searches };
  });
}

/* ------------------------------------------------------------------ */
/* Simulations, one at a time, in a worker that outlives the page       */
/* ------------------------------------------------------------------ */

let worker: Worker | null = null;
let runId = 0;
let waiting: { id: number; resolve: (r: SimulationResult) => void; reject: (e: Error) => void; onProgress: (f: number) => void } | null = null;

function simulate(input: SimulationInput, replications: number, onProgress: (f: number) => void): Promise<SimulationResult> {
  if (!worker) {
    worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (!waiting || m.runId !== waiting.id) return;
      if (m.type === 'progress') waiting.onProgress(m.progress.fraction);
      else if (m.type === 'done') (waiting.resolve(m.result), (waiting = null));
      else if (m.type === 'error') (waiting.reject(new Error(m.message)), (waiting = null));
    };
  }
  const id = ++runId;
  return new Promise((resolve, reject) => {
    waiting = { id, resolve, reject, onProgress };
    worker!.postMessage({ type: 'run', runId: id, input, meta: { id: `res-search-${id}`, createdAt: new Date().toISOString() }, replications } satisfies ToWorker);
  });
}

/* ------------------------------------------------------------------ */
/* The search                                                          */
/* ------------------------------------------------------------------ */

const describe = (targets: readonly Target[], before: SimulationResult, after: SimulationResult) => {
  // The clearest gain and the clearest loss, in plain words, for the log line.
  const parts: string[] = [];
  const moved = targets
    .map((t) => ({ t, d: t.measure(after) - t.measure(before) }))
    .filter((x) => Number.isFinite(x.d) && Math.abs(x.d) >= x.t.step * 0.5)
    .sort((a, b) => Math.abs(b.d) / b.t.step - Math.abs(a.d) / a.t.step);
  for (const { t, d } of moved.slice(0, 2)) parts.push(`${(d > 0) === (t.better === 'up') ? 'better' : 'worse'}: ${t.label.toLowerCase()}`);
  const side = measuresOf(before, after).filter((m) => Number.isFinite(m.after - m.before) && ((m.after - m.before) / m.min) * (m.better === 'up' ? 1 : -1) <= -1);
  if (side[0]) parts.push(`worse: ${side[0].label.toLowerCase()}`);
  return parts.join(' · ');
};

export async function runSearch(key: string, ctx: { project: Project; scenario: Scenario; base: SimulationResult; plan: FloorPlan; cats: Category[]; notes: DesignNote[]; replications: number }) {
  const s0 = get(key);
  if (!s0) return;
  const { project, scenario, base, plan, cats, notes } = ctx;
  const nextVersion = plan.layoutVersion + 1;
  const input = (fp: FloorPlan) => buildSimInput({ ...project, floorPlan: { ...fp, layoutVersion: nextVersion } }, scenario, base.meta.seed);
  set(key, { phase: 'planning', log: [], tested: 0, kept: [], fp: plan, final: null, overall: 0.02, stop: false, error: undefined, aiGoals: [] });

  try {
    // 1. The brief's targets; the typed goal is turned into goals by the AI with the move ranking.
    let brief = s0.brief;
    const moves = candidateMoves(plan, base, cats, brief);
    log(key, { status: 'info', text: `Found ${moves.length} safe moves to consider.` });
    const doors = plan.objects.filter((o) => o.visible !== false && (o.kind === 'entrance' || o.kind === 'exit'));
    const fromDoor = (p: { x: number; y: number }) => (doors.length ? Math.min(...doors.map((d) => Math.hypot(d.x - p.x, d.y - p.y))) : 0);
    const plan0 = await planMoves({
      storeType: storeTypeLabel(project.context),
      brief: [
        ...notes.filter((n) => brief.noteIds.includes(n.id)).map((n) => ({ id: n.id, text: n.finding })),
        ...brief.goals.map((g, i) => ({ id: `goal-${i}`, text: goalLabel(g, cats) })),
        ...(brief.remarks ?? []).map((m) => ({ id: `note-${m.id}`, text: `Designer's note on ${m.name}: ${m.text}` })),
      ],
      customGoal: brief.customText.trim() || null,
      categories: cats.map((c) => ({ id: c.id, text: c.name })),
      zones: plan.zones.map((z) => ({ id: z.id, name: z.name, categoryId: z.categoryId ?? null, metresFromEntrance: fromDoor(z) })),
      moves: moves.map((m) => ({ id: m.id, text: m.text })),
    });
    const aiUsed = plan0.status === 'ai-suggested' && plan0.order.length > 0;
    if (plan0.goals.length) {
      brief = { ...brief, goals: [...brief.goals, ...plan0.goals.map((g) => ({ ...g, fromText: brief.customText.trim() }))] };
      log(key, { status: 'info', text: `Your goal "${brief.customText.trim()}" became: ${plan0.goals.map((g) => goalLabel(g, cats).toLowerCase()).join(', ')}.` });
    } else if (brief.customText.trim()) log(key, { status: 'info', text: `Couldn't turn "${brief.customText.trim()}" into something measurable; it was left out.` });
    const why = new Map(plan0.reasons.map((r) => [r.id, r.why]));
    const ranked = aiUsed ? [...plan0.order.map((id) => moves.find((m) => m.id === id)!).filter(Boolean), ...moves.filter((m) => !plan0.order.includes(m.id))] : moves;
    log(key, { status: 'info', text: aiUsed ? `The AI picked ${plan0.order.length} moves to try first.` : `Trying moves in the app's own order${plan0.error ? ' (AI not available)' : ''}.` });
    set(key, { aiUsed, aiGoals: plan0.goals, brief });

    const targets = targetsOf(brief, notes, cats, base, plan);
    const explore = brief.explore !== false;
    if (!targets.length) throw new Error('The brief is empty: tick at least one change or add a goal.');

    // 2. A quick run of the current layout, to measure every move against.
    set(key, { phase: 'testing' });
    log(key, { status: 'info', text: 'Simulating your current layout as the starting point…' });
    const total = MAX_TESTS + 2;
    let done = 0;
    const tick = (f: number) => set(key, { fraction: f, overall: (done + f) / total });
    const quickBase = await simulate(input(plan), QUICK_REPEATS, tick);
    done++;
    const baseIds = new Set(designNotes(quickBase, cats, plan).map((n) => n.id));
    let cur = plan;
    let curScore = 0;
    let curStore = 0; // the whole store so far (0: as it was)
    const kept: Cand[] = [];
    const blocked = unreachableIds(plan, cats);
    const touched = new Set<string>();

    for (const m of ranked) {
      if (get(key)?.stop || done - 1 >= MAX_TESTS || kept.length >= MAX_KEPT) break;
      if (m.ids.some((id) => touched.has(id))) continue; // one change per fixture or zone
      const next = m.apply(cur);
      if (!acceptable(cur, next, m.ids, cats, blocked)) {
        log(key, { status: 'skipped', text: m.text, detail: 'would overlap something or block a fixture', ids: m.ids });
        continue;
      }
      log(key, { status: 'testing', text: m.text, detail: why.get(m.id), ids: m.ids });
      set(key, { trial: { fp: next, ids: m.ids } });
      const rq = await simulate(input(next), QUICK_REPEATS, tick);
      done++;
      set(key, { tested: done - 1 });
      // The brief's progress, minus whatever new problems the layout now has (counted, not just reported).
      const created = newProblems(baseIds, designNotes(rq, cats, next));
      const sc = briefScore(targets, quickBase, rq, explore) - problemsCost(created);
      const line = [describe(targets, quickBase, rq), created.length ? `creates a new problem: ${created[0].finding.toLowerCase()}` : ''].filter(Boolean).join(' · ');
      const entries = get(key)!.log.slice(0, -1);
      // Kept only if the brief clearly gains and the store as a whole does not get worse.
      const storeOk = storeNet(quickBase, rq) >= curStore - 1;
      if (sc >= curScore + KEEP_MARGIN && storeOk) {
        cur = next;
        curScore = sc;
        curStore = Math.max(curStore, storeNet(quickBase, rq));
        kept.push(m);
        m.ids.forEach((id) => touched.add(id));
        set(key, { log: [...entries, { status: 'kept', text: m.text, detail: line || 'helps the brief', ids: m.ids }], kept: [...kept], fp: cur, trial: null });
      } else {
        set(key, { trial: null, log: [...entries, { status: 'dropped', text: m.text, detail: !storeOk ? `${line ? `${line} · ` : ''}the rest of the store got worse` : line ? `${line} — not better overall` : 'made no real difference', ids: m.ids }] });
      }
    }

    // 3. A full run of the final layout, on the same shoppers as the original.
    if (!kept.length) {
      log(key, { status: 'info', text: 'No move helped the brief enough to keep. Try other goals, or unlock more of the store.' });
      set(key, { phase: 'done', final: null, fp: plan, trial: null, overall: 1, fraction: 0 });
      return;
    }
    set(key, { phase: 'final' });
    set(key, { trial: null });
    log(key, { status: 'info', text: `Made ${kept.length} change${kept.length === 1 ? '' : 's'}. Running the full simulation of the new layout…` });
    done = MAX_TESTS + 1;
    // Proof gate: on the full run (same shoppers as the original), better overall, counting any new problems?
    const baseIds0 = new Set(notes.map((n) => n.id));
    const judge = (res: SimulationResult, fpNow: FloorPlan) => {
      const created = newProblems(baseIds0, designNotes(res, cats, fpNow));
      const store = storeNet(base, res);
      const score = briefScore(targets, base, res, explore) - problemsCost(created);
      return { score, created, store, ok: score >= KEEP_MARGIN && store >= -STORE_SLACK };
    };
    let used = [...kept];
    let fpUsed = cur;
    let final = await simulate(input(fpUsed), ctx.replications, tick);
    let verdict = judge(final, fpUsed);
    // Not better: drop the change that hurts most (tested quickly on the same shoppers), then check again on a full run.
    while (!verdict.ok && used.length > 1 && !get(key)?.stop) {
      log(key, { status: 'info', text: 'Together the changes are not better yet. Finding the one that hurts…' });
      let bestDrop = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < used.length; i++) {
        const fpTry = used.filter((_, j) => j !== i).reduce((f, m) => m.apply(f), plan);
        const rq = await simulate(input(fpTry), QUICK_REPEATS, tick);
        const sc = briefScore(targets, quickBase, rq, explore) - problemsCost(newProblems(baseIds, designNotes(rq, cats, fpTry))) + Math.min(0, storeNet(quickBase, rq));
        if (sc > bestScore) (bestScore = sc), (bestDrop = i);
      }
      const dropped = used[bestDrop];
      used = used.filter((_, j) => j !== bestDrop);
      fpUsed = used.reduce((f, m) => m.apply(f), plan);
      log(key, { status: 'dropped', text: dropped.text, detail: 'undone: it hurt the result once all changes were together', ids: dropped.ids });
      set(key, { kept: [...used], fp: fpUsed });
      final = await simulate(input(fpUsed), ctx.replications, tick);
      verdict = judge(final, fpUsed);
    }
    const better = verdict.ok;
    set(key, { phase: 'done', final, kept: [...used], fp: { ...fpUsed, layoutVersion: nextVersion }, overall: 1, fraction: 0, assessment: { better, newProblems: verdict.created.map((n) => n.finding), storeWorse: verdict.store < -STORE_SLACK } });
    log(key, {
      status: 'info',
      text: better ? 'Done. On the full simulation the new layout is better. Compare it below.' : 'Done: no layout better than your current one was found for this brief.',
    });
  } catch (e) {
    set(key, { phase: 'error', trial: null, error: (e as Error).message });
  }
}

/** The suggestions of the final layout (for the scorecard). */
export const notesOf = (r: SimulationResult, cats: Category[], fp: FloorPlan) => designNotes(r, cats, fp);
