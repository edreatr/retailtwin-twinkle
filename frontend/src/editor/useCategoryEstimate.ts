import { useEffect } from 'react';
import { create } from 'zustand';
import { suggestCategories } from '../api/contextApi';
import { canEstimate, categoriesRequest, estimateSignature, needsEstimate } from '../domain/categoryEstimate';
import { useProject } from '../store/projectStore';

/** Shared by every component that shows the estimate: whether a request is in flight, and for which inputs. */
const useEstimateState = create<{ running: string | null }>(() => ({ running: null }));

/** Placeholder estimates already retried in this visit (by signature), so a still-unreachable AI is not asked in a loop. */
const retried = new Set<string>();

/** Wait this long after the last category edit before asking, so typing a name does not send a request per key. */
const DEBOUNCE_MS = 2000;

/** Ask the AI for the current categories and apply the answer (it is dropped if the categories changed meanwhile). */
export async function runCategoryEstimate() {
  const { context: ctx, floorPlan } = useProject.getState().project;
  if (!canEstimate(ctx)) return;
  const req = categoriesRequest(ctx, floorPlan.zones); // with each zone's brands
  if (!req.categories.length) return; // every zone's demand came from the client form
  const sig = estimateSignature(req);
  if (useEstimateState.getState().running === sig) return;
  useEstimateState.setState({ running: sig });
  try {
    const sg = await suggestCategories(req);
    useProject.getState().applyCategoryEstimate(sg, sig);
  } finally {
    if (useEstimateState.getState().running === sig) useEstimateState.setState({ running: null });
  }
}

/** Mounted once for the whole app (AppShell), so the estimate is made on any page, not only while Design is open. */
export function AutoCategoryEstimate() {
  useCategoryEstimate();
  return null;
}

/**
 * Keeps the category estimate up to date: when the categories, the designer's information, the
 * store type or the location change, a new estimate is made once things settle. A failed attempt is saved too (as
 * labelled placeholders), so it is not retried in a loop; "Re-estimate" asks again.
 */
export function useCategoryEstimate() {
  const ctx = useProject((s) => s.project.context);
  const running = useEstimateState((s) => s.running);
  const stale = needsEstimate(ctx);
  // Placeholders saved while the AI was unreachable (e.g. the backend was off) are retried once per visit.
  const failed = !stale && ctx.categoryEstimate?.status === 'default-fallback' && canEstimate(ctx) && !retried.has(ctx.categoryEstimate.signature);
  if (failed) retried.add(ctx.categoryEstimate!.signature);
  const sig = stale || failed ? estimateSignature(categoriesRequest(ctx)) + (failed ? '#retry' : '') : null;
  useEffect(() => {
    if (!sig) return;
    const t = setTimeout(() => void runCategoryEstimate(), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [sig]);
  return { estimating: running !== null, stale, ready: canEstimate(ctx), estimate: ctx.categoryEstimate ?? null, rerun: runCategoryEstimate };
}
