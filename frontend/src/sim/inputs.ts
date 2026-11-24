import { MISSION_ORDER } from '../domain/missions';
import { DEFAULT_DWELL_BASELINE } from '../domain/model';
import type { Category, MissionType, Scenario, WeightBasis, Zone } from '../domain/types';
import { zoneArea } from '../domain/geometry';

/**
 * The mission mix and category weights a run actually uses: the scenario's low / base / high variant, normalised to
 * total 100. A value without a range uses its base value in every variant.
 */
export function effectiveMix(sc: Pick<Scenario, 'missionMix' | 'missionMixRange' | 'inputVariant'>): Record<MissionType, number> {
  const pick = (m: MissionType) => {
    const r = sc.missionMixRange?.[m];
    const v = sc.inputVariant === 'low' && r ? r.low : sc.inputVariant === 'high' && r ? r.high : sc.missionMix[m];
    return Math.max(0, v || 0);
  };
  const raw = MISSION_ORDER.map(pick);
  const total = raw.reduce((s, v) => s + v, 0);
  // A mix that already totals 100 is used as is (rescaling would only add floating-point drift).
  return Object.fromEntries(MISSION_ORDER.map((m, i) => [m, total === 100 ? raw[i] : total > 0 ? (raw[i] / total) * 100 : 25])) as Record<MissionType, number>;
}

/** Zoned floor area per category, m² (every zone carrying the category; overlapping zones each count in full). */
export function categoryAreas(categories: readonly Category[], zones: readonly Zone[]): number[] {
  return categories.map((c) => zones.reduce((t, z) => t + (z.categoryId === c.id ? zoneArea(z) : 0), 0));
}

/**
 * The category weights (percent, total 100) a run uses. 'area': each category's share of the zoned floor area, measured
 * from the layout (the low / high variants do not change it). 'popularity': the percentages with their low / high ends.
 */
export function runWeights(categories: readonly Category[], zones: readonly Zone[], basis: WeightBasis, variant: Scenario['inputVariant']): number[] {
  if (basis === 'popularity') return effectiveWeights(categories, variant);
  const a = categoryAreas(categories, zones);
  const total = a.reduce((s, v) => s + v, 0);
  return a.map((v) => (total > 0 ? (v / total) * 100 : 0));
}

/** A category's pull is always its popularity (the AI estimate, checked by the designer). The zoned-area basis remains
 *  in the engine for tests but is no longer offered; a saved project's old choice is ignored. */
export const weightBasisOf = (_ctx: { weightBasis?: WeightBasis }): WeightBasis => 'popularity';

export function effectiveWeights(categories: readonly Category[], variant: Scenario['inputVariant']): number[] {
  const raw = categories.map((c) => Math.max(0, (variant === 'low' && c.range ? c.range.low : variant === 'high' && c.range ? c.range.high : c.weight) || 0));
  const total = raw.reduce((s, v) => s + v, 0);
  return raw.map((v) => (total > 0 ? (v / total) * 100 : 0));
}

export const dwellBaselineSec = (c: Category) => Math.max(0, c.dwellBaseline?.value ?? DEFAULT_DWELL_BASELINE.value);

/** Dwell baseline a run uses: the low or high end of the category's dwell range for those variants, else the baseline. */
export const dwellForVariant = (c: Category, variant: Scenario['inputVariant']) =>
  Math.max(0, variant === 'low' && c.dwellRange ? c.dwellRange.low : variant === 'high' && c.dwellRange ? c.dwellRange.high : dwellBaselineSec(c));

/** Bounds of the category stop multiplier (spec E): it scales the stop chance per pass, default 1. */
export const STOP_MULT_MIN = 0.5;
export const STOP_MULT_MAX = 2;
export const stopMultiplier = (c: Category) => Math.min(STOP_MULT_MAX, Math.max(STOP_MULT_MIN, c.stopMultiplier?.value ?? 1));

/** True when the scenario has any range to vary (otherwise low / base / high give the same run). */
export const hasRanges = (sc: Pick<Scenario, 'missionMixRange'>, categories: readonly Category[]) => !!sc.missionMixRange || categories.some((c) => c.range || c.dwellRange);
