/**
 * Who shoppers come with. Each mission has a share of its *people* who come with someone, and an average size for
 * those groups; from these, every arriving party draws its size (1 = alone, 2, 3 or 4) by probability. The arrival
 * rate and the mission mix stay in people: groups change how those people are bundled, not how many come.
 *
 * Evidence (see CITATIONS in domain/model.ts):
 *  - 55% of pedestrians in a shopping street walked in groups on a working-day afternoon, 70% on a Saturday; groups of
 *    2–4 are the most frequent, 5+ rare; sizes follow a zero-truncated Poisson on the working day (Moussaïd et al. 2010).
 *  - ATC mall, Osaka: 9973 groups of 24 565 people, about 2.5 per group; among groups walking together, pairs were about
 *    5.5 times as common as threes (Zanlungo, Brščić & Kanda 2015).
 *  - Free-forming group sizes follow a (zero-truncated) Poisson (James 1953, as cited by Moussaïd et al.).
 * The split by mission, the store-kind factors and the occasion changes are not measured; their direction has sources
 * (see GROUP_REASONING). The store as a whole is capped at the observed shares: 55% on a weekday, 70% at weekends
 * (Moussaïd et al. 2010), so no combination of store kind and occasion goes past what was measured.
 */
import type { DayKind } from './demand';
import type { MissionType, RetailType, ScenarioPreset } from './types';

export const MAX_PARTY = 4;

/** Per mission: share of its people who come with someone (0–1) and the average size of those groups (2–4). */
export interface GroupSetting {
  inGroups: number;
  avgSize: number;
}
export type GroupSettings = Record<MissionType, GroupSetting>;

/** Probability of each party size, index 0 = alone ... index MAX_PARTY − 1 = MAX_PARTY people. Sums to 1. */
export type PartyTable = Record<MissionType, number[]>;

export type StoreKind = 'errand' | 'mixed' | 'leisure';
export const STORE_KINDS: { id: StoreKind; label: string; examples: string; factor: number }[] = [
  { id: 'errand', label: 'Errand', examples: 'grocery, pharmacy, hardware', factor: 0.4 },
  { id: 'mixed', label: 'Mixed', examples: 'electronics, furniture, specialist equipment', factor: 1 },
  { id: 'leisure', label: 'Leisure', examples: 'fashion, beauty, lifestyle, toys', factor: 1.4 },
];
const KIND_OF: Record<RetailType, StoreKind> = { beauty: 'leisure', fashion: 'leisure', lifestyle: 'leisure', electronics: 'mixed', grocery: 'errand', custom: 'mixed' };
export const storeKindOf = (ctx: { retailType: RetailType; storeKind?: StoreKind }): StoreKind => ctx.storeKind ?? KIND_OF[ctx.retailType] ?? 'mixed';

/** A normal weekday in a mixed store (assumption, set so the store-wide share lands near 40%). */
const BASE: GroupSettings = {
  quick: { inGroups: 0.15, avgSize: 2.3 },
  considered: { inGroups: 0.45, avgSize: 2.3 },
  exploratory: { inGroups: 0.55, avgSize: 2.3 },
  social: { inGroups: 0.95, avgSize: 2.7 },
};
/** How each occasion changes groups: more of them (share ×) and larger ones (size +). Assumptions. */
const OCCASION: Record<ScenarioPreset, { share: number; size: number; why: string }> = {
  normal: { share: 1, size: 0, why: 'A typical day.' },
  promo: { share: 1, size: 0, why: 'Bargain hunting is mostly done alone or in pairs, as on a normal day.' },
  collab: { share: 1.2, size: 0.2, why: 'Launches and pop-ups draw groups of friends.' },
  festive: { share: 1.15, size: 0.4, why: 'Festive shopping brings families, so larger groups.' },
  custom: { share: 1, size: 0, why: 'Estimated by the AI from your description.' },
};
/** Saturday vs working day in Moussaïd et al. 2010: 70% vs 55% in groups. */
export const WEEKEND_GROUP_FACTOR = 70 / 55;
const SHARE_CAP = 0.95;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Built-in group settings for an occasion in a kind of store (before the weekend change). */
export function presetGroups(kind: StoreKind, occasion: ScenarioPreset): GroupSettings {
  const k = STORE_KINDS.find((s) => s.id === kind)?.factor ?? 1;
  const o = OCCASION[occasion] ?? OCCASION.normal;
  const out = {} as GroupSettings;
  for (const m of Object.keys(BASE) as MissionType[]) {
    out[m] = { inGroups: clamp(BASE[m].inGroups * k * o.share, 0, SHARE_CAP), avgSize: clamp(BASE[m].avgSize + o.size, 2, MAX_PARTY) };
  }
  return out;
}
export const occasionGroupWhy = (occasion: ScenarioPreset) => (OCCASION[occasion] ?? OCCASION.normal).why;

/** More people come in groups at weekends (same sizes). */
export function weekendGroups(g: GroupSettings): GroupSettings {
  const out = {} as GroupSettings;
  for (const m of Object.keys(g) as MissionType[]) out[m] = { ...g[m], inGroups: clamp(g[m].inGroups * WEEKEND_GROUP_FACTOR, 0, SHARE_CAP) };
  return out;
}

/**
 * Sizes 2..MAX_PARTY for groups averaging `avg`: falling off geometrically (pairs most common), the shape of the
 * truncated Poisson over this short range. Returns probabilities for sizes 2, 3, ..., summing to 1.
 */
export function groupSizes(avg: number): number[] {
  const target = clamp(avg, 2, MAX_PARTY);
  const dist = (r: number) => {
    const w = Array.from({ length: MAX_PARTY - 1 }, (_, i) => r ** i);
    const s = w.reduce((a, b) => a + b, 0);
    return w.map((v) => v / s);
  };
  const mean = (p: number[]) => p.reduce((s, v, i) => s + v * (i + 2), 0);
  let lo = 0, hi = 50;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (mean(dist(mid)) < target) lo = mid;
    else hi = mid;
  }
  return dist((lo + hi) / 2);
}

/**
 * Party-size probabilities from a people-based share. If a share a of people come alone and groups average m people,
 * the share of *parties* that are one person is P1 = a·m / (1 − a + a·m).
 */
export function partyProbs(g: GroupSetting): number[] {
  const q = groupSizes(g.avgSize);
  const m = q.reduce((s, v, i) => s + v * (i + 2), 0);
  const alone = 1 - clamp(g.inGroups, 0, 1);
  const p1 = alone >= 1 ? 1 : (alone * m) / (1 - alone + alone * m);
  return [p1, ...q.map((v) => (1 - p1) * v)];
}

export const partyTable = (g: GroupSettings): PartyTable =>
  Object.fromEntries((Object.keys(g) as MissionType[]).map((m) => [m, partyProbs(g[m])])) as PartyTable;

/** Average people per party for one mission's party table. */
export const meanParty = (p: number[]) => p.reduce((s, v, i) => s + v * (i + 1), 0);

/** Share of all people who come with someone, for a people-based mission mix (%). */
export function storeGroupShare(g: GroupSettings, mix: Record<MissionType, number>): number {
  const total = Object.values(mix).reduce((s, v) => s + v, 0) || 1;
  return (Object.keys(g) as MissionType[]).reduce((s, m) => s + ((mix[m] ?? 0) / total) * g[m].inGroups, 0);
}

/** The most people in groups seen in the study, store-wide: a working-day afternoon and a Saturday (Moussaïd et al. 2010). */
export const GROUP_CEILING: Record<DayKind, number> = { weekday: 0.55, weekend: 0.7 };

/** Scale every mission's share down together when the store-wide share would pass the observed ceiling for the day. */
export function capGroups(g: GroupSettings, mix: Record<MissionType, number>, day: DayKind): GroupSettings {
  const share = storeGroupShare(g, mix);
  if (share <= GROUP_CEILING[day]) return g;
  const k = GROUP_CEILING[day] / share;
  const out = {} as GroupSettings;
  for (const m of Object.keys(g) as MissionType[]) out[m] = { ...g[m], inGroups: g[m].inGroups * k };
  return out;
}

type GroupScenario = { preset: ScenarioPreset; missionMix: Record<MissionType, number>; groups?: { byMission: GroupSettings } | null };

/** Built-in group settings for a day: the occasion and store kind, more at weekends, capped at the observed share. */
export function builtInGroups(sc: GroupScenario, ctx: { retailType: RetailType; storeKind?: StoreKind }, day: DayKind): GroupSettings {
  const g = presetGroups(storeKindOf(ctx), sc.preset);
  return capGroups(day === 'weekend' ? weekendGroups(g) : g, sc.missionMix, day);
}

/** The group settings a scenario uses: its own (AI or edited) if set, else the built-in weekday ones for its occasion. */
export function scenarioGroups(sc: GroupScenario, ctx: { retailType: RetailType; storeKind?: StoreKind }): GroupSettings {
  return sc.groups?.byMission ?? builtInGroups(sc, ctx, 'weekday');
}

/** Weekday and weekend party tables for a run. AI or edited settings are used as given (no weekend change). */
export function runParties(sc: GroupScenario, ctx: { retailType: RetailType; storeKind?: StoreKind }): Record<DayKind, PartyTable> {
  if (sc.groups) return { weekday: partyTable(sc.groups.byMission), weekend: partyTable(sc.groups.byMission) };
  return { weekday: partyTable(builtInGroups(sc, ctx, 'weekday')), weekend: partyTable(builtInGroups(sc, ctx, 'weekend')) };
}
