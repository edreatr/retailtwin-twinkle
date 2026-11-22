import { MISSION_ORDER } from '../domain/missions';
import { DEFAULT_DWELL_BASELINE } from '../domain/model';
import type { Category, MissionType, Scenario } from '../domain/types';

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

export function effectiveWeights(categories: readonly Category[], variant: Scenario['inputVariant']): number[] {
  const raw = categories.map((c) => Math.max(0, (variant === 'low' && c.range ? c.range.low : variant === 'high' && c.range ? c.range.high : c.weight) || 0));
  const total = raw.reduce((s, v) => s + v, 0);
  return raw.map((v) => (total > 0 ? (v / total) * 100 : 0));
}

export const dwellBaselineSec = (c: Category) => Math.max(0, c.dwellBaseline?.value ?? DEFAULT_DWELL_BASELINE.value);

/** True when the scenario has any range to vary (otherwise low / base / high give the same run). */
export const hasRanges = (sc: Pick<Scenario, 'missionMixRange'>, categories: readonly Category[]) => !!sc.missionMixRange || categories.some((c) => c.range);
