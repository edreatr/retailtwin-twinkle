/**
 * Autosave within the ~5 MB localStorage quota. A large reference image, or many saved results (each up to a few
 * hundred KB on a big store), can exceed it. Then save without the image, then without the oldest results (always
 * keeping the newest). `notice` is called once per kind of loss so the page can say so.
 */
import type { Project } from '../domain/types';

export const isQuotaError = (e: unknown) => /quota/i.test((e as Error)?.name ?? ''); // QuotaExceededError, or NS_ERROR_DOM_QUOTA_REACHED in Firefox

export function saveWithin(project: Project, save: (p: Project) => void, notice: (kind: 'underlay' | 'results') => void): void {
  let p = project;
  for (;;) {
    try {
      return save(p);
    } catch (e) {
      if (!isQuotaError(e)) throw e;
      if (p.floorPlan.underlay) {
        notice('underlay');
        p = { ...p, floorPlan: { ...p.floorPlan, underlay: null } };
      } else if (p.results.length > 1) {
        notice('results');
        p = { ...p, results: p.results.slice(1) };
      } else throw e;
    }
  }
}
