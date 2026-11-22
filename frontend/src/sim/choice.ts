import type { MissionParams } from '../domain/types';
import { pickWeighted, type Rng } from './rng';

/**
 * Destination utility (docs/MODEL.md):
 *
 *   U(c) = β·ln Pref(c) + α·Attr(c) + δ·Disc(c) − γ·Travel(c) − η·Cong(c)
 *   P(c) = exp(U(c)/T) / Σ exp(U(k)/T)        over candidate categories k
 *
 * Pref is a share (sums to 1 over categories), so it enters as a logarithm: with β = 1, T = 1 and the other
 * weights at 0, P(c) equals Pref(c) exactly — a 40% weight draws 40% of choices. Attr, Disc, Travel and Cong
 * are each normalised to 0–1. A category with Pref 0 is never a destination.
 */
export interface Terms {
  /** Preference share for this mission, 0–1, sums to 1 over categories. */
  pref: number;
  /** Layout attractiveness, 0–1. */
  attr: number;
  /** Discovery bonus, 0–1. */
  disc: number;
  /** Normalised travel cost, 0–1. */
  travel: number;
  /** Normalised congestion, 0–1. */
  cong: number;
}

export function utility(t: Terms, p: Pick<MissionParams, 'alpha' | 'beta' | 'gamma' | 'delta' | 'eta'>): number {
  if (!(t.pref > 0)) return -Infinity;
  return p.beta * Math.log(t.pref) + p.alpha * t.attr + p.delta * t.disc - p.gamma * t.travel - p.eta * t.cong;
}

/** Travel term: 1 − exp(−d / tolerance). 0 at the door, 0.63 at the tolerance distance, approaching 1 beyond it. */
export function travelTerm(routeCost: number, distanceTolerance: number): number {
  if (!Number.isFinite(routeCost)) return 1;
  return 1 - Math.exp(-routeCost / Math.max(1e-6, distanceTolerance));
}

/**
 * Discovery term: exploration × (1 − Pref(c) / max Pref). Categories this mission wants least count as the
 * most "unfamiliar", so exploratory shoppers lean towards them. Visited categories are not candidates at all.
 */
export function discoveryTerm(pref: number, maxPref: number, exploration: number): number {
  return maxPref > 0 ? exploration * (1 - pref / maxPref) : 0;
}

/** Density (shoppers/m²) at which the congestion term reaches 1. */
export const CONGESTION_FULL_DENSITY = 0.5;

export function congestionTerm(density: number): number {
  return Math.min(1, density / CONGESTION_FULL_DENSITY);
}

/** Pick one candidate by softmax over utilities at temperature T. Returns -1 if no candidate has finite utility. */
export function softmaxPick(rng: Rng, utilities: readonly number[], temperature: number): number {
  let max = -Infinity;
  for (const u of utilities) if (u > max) max = u;
  if (max === -Infinity) return -1;
  const T = Math.max(1e-6, temperature);
  return pickWeighted(rng, utilities.map((u) => (u === -Infinity ? 0 : Math.exp((u - max) / T))));
}
