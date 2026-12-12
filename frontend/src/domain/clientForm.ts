/**
 * The client form (round 11): what a read form fills in the project, with where each value came from (`from`).
 * Pure; the store applies the result in one update. No AI: the backend reads the form field by field
 * (POST /api/v1/client-form/read) and this maps its `reading` onto the plan's zones, openings and the scenarios.
 *
 * - The newest form wins: values the previous form filled are cleared first, so a field the new form leaves blank
 *   goes back to unset. A value the user typed (`from[k].kind === 'user'`, or set by hand before any form) is never
 *   overwritten.
 * - Share of sales → pull: share ÷ the largest share × 10 (the engine uses only the ratios); the client's % is kept
 *   in `from.weight.raw`.
 * - Form scenarios use the client's numbers as given: "Adjust for location and time" is off and the mix is 'uploaded'.
 */
import { PULL_DEFAULT } from './categories';
import { categoriesRequest, estimateChecked, estimateSignature, needsEstimate } from './categoryEstimate';
import { openingOf, shapeFor, type DayKind } from './demand';
import { createScenario, MISSION_ORDER, MISSIONS, normaliseMix, SCENARIO_PRESETS } from './missions';
import { MRT_STATIONS } from './mrt';
import { scenarioGroups } from './parties';
import type { SiteType } from './site';
import { withZoneCategories } from './zoneCategories';
import type { Category, FilledFrom, From, MissionType, Project, RetailType, Scenario, ScenarioPreset, StoreContext, Zone } from './types';

/* ---------------------------------------------------------------- the reader's response (backend contract) */

export interface FormValue { raw: string; value: unknown; page: number; label: string }
export interface FormZoneRow {
  row: number;
  name: string;
  description: string | null;
  brands: string[];
  weight_pct: number | null;
  dwell_s: { base: number; low?: number; high?: number } | null;
  role: NonNullable<Category['role']> | null;
  notes: string | null;
  refs: Record<string, string>;
}
export interface FormScenarioRow {
  row: number;
  preset: ScenarioPreset | null;
  dayType: 'weekday' | 'weekend' | null;
  window: [number, number] | null;
  arrivalsPerHour: number | null;
  notes: string | null;
}
export interface ClientFormReading {
  context: { name?: string; address?: string; mrtStation?: string; siteType?: SiteType; openingHours?: { open: number; close: number }; retailType?: RetailType; customStoreType?: string };
  entrances: { row: number; name: string; used_by: string | null }[];
  zones: FormZoneRow[];
  footfall: { weekday_per_day?: number; weekend_per_day?: number; capacity?: number; peak?: [string, string] };
  missionMix: Record<MissionType, number | null> | null;
  groups: { inGroupsPct: number | null; avgSize: number | null } | null;
  scenarios: FormScenarioRow[];
  sources: string | null;
  /** A written brief read by the AI: what the fields can't hold (shoppers, goals), for "Anything else the AI should know?". */
  storeNotes?: string | null;
}
/** POST /api/v1/client-form/read. `error` set = not a usable form; nothing was read. */
export interface ClientFormRead {
  formId: string | null;
  values: Record<string, FormValue>;
  reading: ClientFormReading | null;
  warnings: string[];
  error: string | null;
}

export interface FormMatch { row: number; formName: string; zoneName: string; close: boolean }
/** A form row (zone or entrance) or MRT name that matched nothing on the plan: the user matches it (zones) or leaves it. */
export interface FormUnmatched { kind: 'zone' | 'entrance' | 'mrt'; row: number; name: string; note: string; /** Entrance rows: who uses it ("Shoppers", "Staff only"). */ usedBy?: string }

/** What the review says about a row that matched nothing: an entrance row is an entrance, not a zone. */
export function unmatchedText(u: FormUnmatched): string {
  if (u.kind === 'entrance') return `Entrance '${u.name}'${u.usedBy ? ` (${u.usedBy})` : ''} matches no opening on the plan.`;
  if (u.kind === 'mrt') return `MRT station '${u.name}' is not a station: not applied.`;
  return `The form's zone “${u.name}” has no match on the plan.`;
}
/** A form note about where the store is, its hours or who comes (the Persona page's steps). The rest (zones, sales
 *  shares, fields the reader skipped) are about the plan and zones, and are shown in set-up. */
export const isPersonaNote = (w: string) => /^(Location|Store setting|Opening hours|MRT station|Scenario \d|Visit mix)\b/.test(w);

export interface ApplyFormResult { project: Project; matched: FormMatch[]; unmatched: FormUnmatched[]; warnings: string[] }

/* ---------------------------------------------------------------- names */

/** Close-match key: case, accents, punctuation, "&"/"and" and colour/color do not count ("Make-up" = "Make Up"). */
const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/colour/g, 'color').replace(/[^a-z0-9]/g, '');
const exact = (s: string) => s.trim().toLowerCase();

function matchName(name: string, candidates: string[]): { name: string; close: boolean } | null {
  const e = candidates.find((c) => exact(c) === exact(name));
  if (e) return { name: e, close: false };
  const c = candidates.find((x) => norm(x) === norm(name));
  return c ? { name: c, close: true } : null;
}

/** An MRT station by name: exact, or close once words like "Road" or "MRT" are dropped ("Orchard Road" → Orchard). */
export function matchStation(name: string): { name: string; close: boolean } | null {
  const names = MRT_STATIONS.map((s) => s.name);
  const m = matchName(name.replace(/\b(mrt|lrt|station|stn|interchange|road|rd|street|st)\b/gi, ''), names);
  return matchName(name, names) ?? (m && { name: m.name, close: true });
}

/** Opening name key: escalator words and punctuation dropped, so "Escalators TO L4" finds the landing "Escalator TO L4". */
const doorKey = (s: string) => norm(s.replace(/\bescalators?\b/gi, ''));

/* ---------------------------------------------------------------- provenance */

/** Project names the app gives (sample, blank): not the designer's own, so a form's store name may replace them. */
const DEFAULT_NAMES = ['Sample Beauty Store — Demo', 'Untitled project'];

/** A pre-filled value may be replaced: it came from a form or plan, or (no `from`) it is still unset / not typed. */
const fillable = (f: FilledFrom | undefined, unset: boolean) => (f ? f.kind !== 'user' : unset);
const isForm = (f: FilledFrom | undefined) => f?.kind === 'client-form';

/** `from` without its client-form keys (the values they described are being reset). */
function dropForm<K extends string>(from: From<K> | undefined): From<K> | undefined {
  if (!from) return from;
  const kept = Object.entries(from).filter(([, f]) => !isForm(f as FilledFrom));
  return kept.length ? (Object.fromEntries(kept) as From<K>) : undefined;
}

/**
 * Values that changed (field → `from` key) and were pre-filled become the user's own: their chip reads "Your numbers".
 * An edit that brings its own `from` for the key (e.g. back to the form's number) keeps it.
 */
export function withEdits<T extends { from?: From<string> }>(before: T, after: T, fields: Record<string, string>): T {
  const flip = [...new Set(Object.entries(fields)
    .filter(([field, k]) => before.from?.[k] && before.from[k]!.kind !== 'user' && after.from?.[k] === before.from[k] && JSON.stringify((before as Record<string, unknown>)[field]) !== JSON.stringify((after as Record<string, unknown>)[field]))
    .map(([, k]) => k))];
  return flip.length ? { ...after, from: { ...after.from, ...Object.fromEntries(flip.map((k) => [k, { kind: 'user' }])) } } : after;
}
/** Field → `from` key, per record, for the edit flip. */
export const EDIT_KEYS = {
  zone: { name: 'name', description: 'description', brands: 'brands', staffOnly: 'staffOnly' },
  category: { weight: 'weight', dwellBaseline: 'dwellBaseline', dwellRange: 'dwellBaseline', role: 'role', userInfo: 'userInfo' },
  context: { mrtStation: 'mrtStation', siteType: 'siteType', openingHours: 'openingHours', retailType: 'retailType', customStoreType: 'customStoreType', categoryNotes: 'categoryNotes' },
  scenario: { preset: 'preset', dayType: 'dayType', startHour: 'window', duration: 'window', crowd: 'crowd', missionMix: 'missionMix', groups: 'groups', maxConcurrent: 'maxConcurrent', notes: 'notes' },
} as const;

/* ---------------------------------------------------------------- units */

/** Visitors a day → per hour in a window: the day's average per open hour × the hourly pattern's mean over the window. */
export function perHourFromDay(perDay: number, day: DayKind, window: [number, number] | null, opening: { open: number; close: number }): number {
  const shape = shapeFor('general', day, opening);
  const [a, b] = window ?? [opening.open, opening.close];
  const hours = Array.from({ length: Math.max(0, b - a) }, (_, i) => shape[a + i]);
  return (perDay / (opening.close - opening.open)) * (hours.length ? hours.reduce((s, v) => s + v, 0) / hours.length : 1);
}

/**
 * The base rate a day figure gives: its average per open hour. With "Adjust for location and time" on (the default) the
 * area's hourly pattern spreads it over the day, so the day still totals the client's figure, busier at the peaks.
 */
export const dayAverage = (perDay: number, opening: { open: number; close: number }) => perDay / (opening.close - opening.open); // not rounded: the day totals the figure exactly

/**
 * The crowd the client form's visitors a day gives this scenario: the day figure for its day type as the average per
 * open hour (as when the form was applied), with its chip ("worked out from 1,800 a day"). Null when the form gave none for that
 * day type. `perDay`: the form's figure; `typical`: "weekday" or "weekend day".
 */
export function formCrowd(sc: Scenario, opening: { open: number; close: number }): { crowd: Scenario['crowd']; from: FilledFrom; perDay: number; typical: string } | null {
  const f = sc.from?.perDay;
  if (!isForm(f) || !f?.raw) return null;
  const n = Number(f.raw.replace(/[^0-9.]/g, ''));
  const day: DayKind = f.field?.includes('weekend') ? 'weekend' : 'weekday';
  if (!(n > 0) || day !== (sc.dayType === 'weekend' ? 'weekend' : 'weekday')) return null;
  const rate = dayAverage(n, opening);
  return {
    crowd: { level: 'custom', arrivalsPerHour: rate, source: 'observed' },
    from: { ...f, raw: `worked out from ${n.toLocaleString('en-GB')} a day` },
    perDay: n,
    typical: day === 'weekend' ? 'weekend day' : 'weekday',
  };
}

const hhmm = (h: number) =>`${String(h).padStart(2, '0')}:00`;

/**
 * The form's visitors a day next to the app's day total (`ratePerHour` × `dayHours`). `form`: the form's figure, or
 * null when the crowd chip already says it was worked out from it. `why`: why the app's total differs (null when they
 * agree within 5%). Null when the form gave no figure for the scenario's day type.
 */
export function formDayNote(sc: Scenario, ratePerHour: number, dayHours: number): { form: string | null; why: string | null } | null {
  const f = sc.from?.perDay;
  if (!isForm(f) || !f?.raw) return null;
  const n = Number(f.raw.replace(/[^0-9.]/g, ''));
  if (!(n > 0) || (f.field?.includes('weekend') ? 'weekend' : 'weekday') !== (sc.dayType === 'weekend' ? 'weekend' : 'weekday')) return null;
  const fmt = (x: number) => Math.round(x).toLocaleString('en-GB');
  const c = sc.from?.crowd;
  const derived = isForm(c) && c!.field === f.field;
  const total = ratePerHour * dayHours;
  // The form asks for a *typical* weekday or weekend day: a sale or launch day is not that day, so it is named.
  const typical = `typical ${f.field?.includes('weekend') ? 'weekend day' : 'weekday'}`;
  const form = derived ? null : `Form: ${fmt(n)} a day (${typical})`;
  if (Math.abs(total - n) <= 0.05 * n) return { form, why: null };
  const start = sc.startHour;
  const win = start !== undefined ? `${hhmm(start)}–${hhmm(start + Math.round(sc.duration.hours))}` : 'the run';
  const head = `${fmt(total)} is ${fmt(ratePerHour)} an hour over ${dayHours} h`;
  const why = derived
    ? `${head}: ${fmt(ratePerHour)} an hour was worked out for ${win}, busier than the day's average, so it is not the form's ${fmt(n)} for a ${typical}.`
    : isForm(c)
      ? `${head}, but the form's ${fmt(ratePerHour)} an hour is for ${win} only, not every open hour; the form gives ${fmt(n)} for a whole ${typical}.`
      : `${head} (your number), not the form's ${fmt(n)} for a ${typical}.`;
  return { form, why };
}

/* ---------------------------------------------------------------- clearing the previous form */

type IsForm = (f: FilledFrom | undefined) => boolean;

/** A category with the values `is` picks (form-filled ones) reset: back to before the form (the confirmed estimate), or unset. */
function clearCategoryForm(c: Category, planZones: Zone[], is: IsForm): Category {
  const f = c.from ?? {};
  if (!Object.values(f).some(is)) return c;
  // A zone the plan made staff-only stays a staff zone whatever the forms say.
  const ofCat = planZones.filter((z) => z.categoryId === c.id);
  const staff = ofCat.length > 0 && ofCat.every((z) => z.staffOnly && !isForm(z.from?.staffOnly));
  const kept = Object.entries(f).filter(([, x]) => !is(x as FilledFrom));
  return {
    ...c,
    ...(is(f.weight) && { weight: PULL_DEFAULT, range: undefined, ...c.beforeForm?.weight }),
    ...(is(f.dwellBaseline) && { dwellBaseline: undefined, dwellRange: undefined, ...c.beforeForm?.dwellBaseline }),
    ...(is(f.role) && { role: staff ? 'staff' as const : c.beforeForm?.role?.role }),
    beforeForm: undefined,
    ...(is(f.userInfo) && { userInfo: undefined }),
    from: kept.length ? (Object.fromEntries(kept) as Category['from']) : undefined,
  };
}

/** A zone with the values `is` picks (form-filled ones) unset. */
function clearZoneForm(z: Zone, is: IsForm): Zone {
  const f = z.from ?? {};
  if (!Object.values(f).some(is)) return z;
  const kept = Object.entries(f).filter(([, x]) => !is(x as FilledFrom));
  return {
    ...z,
    ...(is(f.description) && { description: undefined }),
    ...(is(f.brands) && { brands: undefined }),
    ...(is(f.staffOnly) && { staffOnly: undefined }),
    from: kept.length ? (Object.fromEntries(kept) as Zone['from']) : undefined,
  };
}

function clearPreviousForm(p: Project): Project {
  const ctx = p.context;
  const cf = ctx.from ?? {};
  const context: StoreContext = {
    ...ctx,
    ...(isForm(cf.mrtStation) && { mrtStation: null }),
    ...(isForm(cf.siteType) && { siteType: undefined }),
    ...(isForm(cf.openingHours) && { openingHours: undefined }),
    ...(isForm(cf.retailType) && { retailType: 'custom' as const, retailTypeChosen: false }),
    ...(isForm(cf.customStoreType) && { customStoreType: undefined }),
    ...(isForm(cf.categoryNotes) && { categoryNotes: undefined }),
    from: dropForm(ctx.from),
    categories: ctx.categories.map((c) => clearCategoryForm(c, p.floorPlan.zones, isForm)),
  };
  const zones = p.floorPlan.zones.map((z) => clearZoneForm(z, isForm));
  // shortcut: a door's kind the old form set keeps its value (only the chip goes); there is no "unset" door kind.
  const objects = p.floorPlan.objects.map((o) => (o.from && Object.values(o.from).some(isForm) ? { ...o, from: dropForm(o.from) } : o));
  // Form scenarios: the form's values go back to the occasion's defaults; one with nothing of the user's left goes.
  const scenarios = p.scenarios.flatMap((s) => {
    if (!s.formRow) return [s];
    if (!Object.values(s.from ?? {}).some((f) => f?.kind === 'user')) return [];
    const d = createScenario(s.preset, s.layoutVersion);
    const f = s.from ?? {};
    return [{
      ...s,
      ...(isForm(f.preset) && { preset: d.preset, name: d.name }),
      ...(isForm(f.dayType) && { dayType: d.dayType }),
      ...(isForm(f.window) && { startHour: undefined, duration: d.duration }),
      ...(isForm(f.crowd) && { crowd: d.crowd }),
      ...(isForm(f.missionMix) && { missionMix: d.missionMix, missionMixSource: d.missionMixSource }),
      ...(isForm(f.groups) && { groups: null }),
      ...(isForm(f.maxConcurrent) && { maxConcurrent: d.maxConcurrent, capacitySource: d.capacitySource }),
      ...(isForm(f.notes) && { notes: d.notes }),
      from: dropForm(s.from),
    }];
  });
  return { ...p, context, floorPlan: { ...p.floorPlan, zones, objects }, scenarios };
}

/* ---------------------------------------------------------------- applying */

interface Ctx { form: ClientFormRead; file: string; filled: number; warnings: string[] }

/** Provenance of one form field: file, page, field and its label (from the reader's `values`). */
function src(c: Ctx, field: string, raw?: string, label?: string, count = true): FilledFrom {
  const v = c.form.values[field];
  if (count) c.filled++;
  return { kind: 'client-form', file: c.file, ...(v && { page: v.page }), field, label: label ?? v?.label, ...(raw !== undefined && { raw }) };
}

const largestShare = (r: ClientFormReading) => Math.max(0, ...r.zones.map((z) => z.weight_pct ?? 0));

/** One form zone row onto every plan zone called `zoneName` and their category. */
function applyZoneRow(p: Project, c: Ctx, row: FormZoneRow, zoneName: string, maxShare: number): Project {
  const f = (k: string) => `zone.${row.row}.${k}`;
  const zones = p.floorPlan.zones.map((z) => {
    if (exact(z.name) !== exact(zoneName)) return z;
    let y: Zone = z;
    if (row.description && fillable(z.from?.description, !z.description?.trim())) y = { ...y, description: row.description, from: { ...y.from, description: src(c, f('sells')) } };
    if (row.brands.length && fillable(z.from?.brands, !z.brands?.length)) y = { ...y, brands: row.brands, from: { ...y.from, brands: src(c, f('brands')) } };
    if (row.role === 'staff' && fillable(z.from?.staffOnly, z.staffOnly === undefined)) y = { ...y, staffOnly: true, from: { ...y.from, staffOnly: src(c, f('role')) } };
    return y;
  });
  const { fp, ctx } = withZoneCategories({ ...p.floorPlan, zones }, p.context);
  const catId = fp.zones.find((z) => exact(z.name) === exact(zoneName))?.categoryId;
  const categories = ctx.categories.map((cat) => {
    if (cat.id !== catId) return cat;
    let y: Category = cat;
    const noShare = row.role === 'service' || row.role === 'staff';
    // Each value keeps what it replaced (e.g. the confirmed AI estimate), so a newer form that leaves it blank puts it back.
    const keep = (k: keyof NonNullable<Category['beforeForm']>, v: NonNullable<Category['beforeForm']>[typeof k]) => ({ ...y.beforeForm, [k]: isForm(cat.from?.[k]) ? cat.beforeForm?.[k] : v });
    if (fillable(cat.from?.weight, !cat.weightEdited)) {
      const beforeForm = keep('weight', { weight: cat.weight, range: cat.range });
      if (noShare) y = { ...y, weight: 0, range: undefined, from: { ...y.from, weight: src(c, f('role')) }, beforeForm };
      else if (row.weight_pct !== null && maxShare > 0)
        y = { ...y, weight: (row.weight_pct / maxShare) * 10, range: undefined, from: { ...y.from, weight: src(c, f('share_pct'), String(row.weight_pct)) }, beforeForm };
    }
    if (row.dwell_s && fillable(cat.from?.dwellBaseline, cat.dwellBaseline?.status !== 'calibrated')) {
      const d = row.dwell_s;
      const raw = c.form.values[f('browse_min')]?.raw;
      y = {
        ...y,
        dwellBaseline: { value: d.base, status: 'calibrated', cite: null, note: `From the client form (${c.file}).` },
        dwellRange: d.low !== undefined && d.high !== undefined ? { low: d.low, high: d.high } : undefined,
        from: { ...y.from, dwellBaseline: src(c, f('browse_min'), raw) },
        beforeForm: keep('dwellBaseline', { dwellBaseline: cat.dwellBaseline, dwellRange: cat.dwellRange }),
      };
    }
    if (row.role && fillable(cat.from?.role, true)) y = { ...y, role: row.role, from: { ...y.from, role: src(c, f('role')) }, beforeForm: keep('role', { role: cat.role }) };
    if (row.notes && fillable(cat.from?.userInfo, !cat.userInfo?.trim())) y = { ...y, userInfo: row.notes.slice(0, 500), from: { ...y.from, userInfo: src(c, f('notes')) } };
    return y;
  });
  return { ...p, floorPlan: fp, context: { ...ctx, categories } };
}

function applyContext(p: Project, c: Ctx, r: ClientFormReading, unmatched: FormUnmatched[]): Project {
  const ctx = p.context;
  const f = ctx.from ?? {};
  let next: StoreContext = ctx;
  const put = (patch: Partial<StoreContext>, key: keyof NonNullable<StoreContext['from']>, from: FilledFrom) => {
    next = { ...next, ...patch, from: { ...next.from, [key]: from } };
  };
  const rc = r.context;
  // Where the store is and its hours, once the designer picked them, stay theirs; the note says what the file gave.
  const kept = (what: string, mine: string | undefined, file: string) => c.warnings.push(`${what}: kept the one you picked (${mine}); the file says ${file}.`);
  if (rc.mrtStation && f.mrtStation?.kind === 'user' && ctx.mrtStation !== matchStation(rc.mrtStation)?.name) kept('Location', ctx.mrtStation ?? undefined, rc.mrtStation);
  if (rc.siteType && f.siteType?.kind === 'user' && ctx.siteType !== rc.siteType) kept('Store setting', ctx.siteType, rc.siteType);
  if (rc.openingHours && f.openingHours?.kind === 'user' && JSON.stringify(ctx.openingHours) !== JSON.stringify(rc.openingHours)) kept('Opening hours', ctx.openingHours && `${ctx.openingHours.open}:00–${ctx.openingHours.close}:00`, `${rc.openingHours.open}:00–${rc.openingHours.close}:00`);
  if (rc.mrtStation && fillable(f.mrtStation, true)) {
    const m = matchStation(rc.mrtStation);
    if (!m) {
      unmatched.push({ kind: 'mrt', row: 0, name: rc.mrtStation, note: 'not an MRT station: not applied' });
      c.warnings.push(`MRT station '${rc.mrtStation}' is not a station: not applied.`);
    } else {
      if (m.close) c.warnings.push(`MRT station '${rc.mrtStation}' is not a station name: matched to ${m.name} (close match).`);
      put({ mrtStation: m.name }, 'mrtStation', src(c, 'store.mrt', m.close ? rc.mrtStation : undefined));
    }
  }
  if (rc.siteType && fillable(f.siteType, true)) put({ siteType: rc.siteType }, 'siteType', src(c, 'store.setting'));
  if (rc.openingHours && fillable(f.openingHours, true)) {
    const { open, close } = rc.openingHours;
    if (close > open) put({ openingHours: { open, close } }, 'openingHours', src(c, 'store.opens', `${open}:00–${close}:00`, 'Opening hours'));
    else c.warnings.push(`Opening hours run from ${open}:00 to ${close}:00: not applied.`);
  }
  if (rc.retailType && fillable(f.retailType, !ctx.retailTypeChosen)) put({ retailType: rc.retailType, retailTypeChosen: true }, 'retailType', src(c, 'store.type'));
  if (rc.customStoreType && fillable(f.customStoreType, !ctx.customStoreType?.trim())) put({ customStoreType: rc.customStoreType }, 'customStoreType', src(c, 'store.type_other'));
  if (r.storeNotes && fillable(f.categoryNotes, !ctx.categoryNotes?.trim())) put({ categoryNotes: r.storeNotes }, 'categoryNotes', { kind: 'client-form', file: c.file, label: 'Summary of the brief' });
  return next === ctx ? p : { ...p, context: next };
}

function applyEntrances(p: Project, c: Ctx, r: ClientFormReading, unmatched: FormUnmatched[]): Project {
  let objects = p.floorPlan.objects;
  for (const e of r.entrances) {
    const keys = e.name.split('/').map(doorKey).filter(Boolean);
    const hits = objects.filter((o) => (o.kind === 'entrance' || o.kind === 'door' || o.kind === 'exit') && keys.includes(doorKey(o.name)));
    if (!hits.length) {
      unmatched.push({ kind: 'entrance', row: e.row, name: e.name, note: 'no opening with this name on the plan', ...(e.used_by && { usedBy: e.used_by }) });
      continue;
    }
    if (!e.used_by) continue;
    const kind = e.used_by === 'Staff only' ? 'door' as const : 'entrance' as const;
    const ids = new Set(hits.filter((o) => fillable(o.from?.kind, true)).map((o) => o.id));
    objects = objects.map((o) => (ids.has(o.id) ? { ...o, kind, from: { ...o.from, kind: src(c, `entrance.${e.row}.used_by`) } } : o));
  }
  return objects === p.floorPlan.objects ? p : { ...p, floorPlan: { ...p.floorPlan, objects } };
}

/**
 * A visit mix where only some kinds are given ("Quick trip 20%"): those stay exactly as given and the kinds not given
 * share what is left, in the proportions of `base` (the scenario's own mix). Whole numbers that add up to 100.
 */
export function fillPartialMix(given: Record<MissionType, number | null>, base: Record<MissionType, number>): Record<MissionType, number> {
  const missing = MISSION_ORDER.filter((m) => given[m] == null);
  const fixed = MISSION_ORDER.reduce((t, m) => t + (given[m] ?? 0), 0);
  const left = 100 - fixed;
  if (!missing.length || left <= 0) return normaliseMix(Object.fromEntries(MISSION_ORDER.map((m) => [m, given[m] ?? 0])) as Record<MissionType, number>);
  const baseLeft = missing.reduce((t, m) => t + Math.max(0, base[m]), 0);
  const out = Object.fromEntries(MISSION_ORDER.map((m) => [m, Math.round(given[m] ?? 0)])) as Record<MissionType, number>;
  // Largest remainder: each kind gets its whole share, then the leftover points go to the largest fractions.
  const exact = missing.map((m) => ({ m, x: baseLeft > 0 ? (left * Math.max(0, base[m])) / baseLeft : left / missing.length }));
  for (const { m, x } of exact) out[m] = Math.floor(x);
  let spare = 100 - MISSION_ORDER.reduce((t, m) => t + out[m], 0);
  for (const { m } of [...exact].sort((a, b) => (b.x - Math.floor(b.x)) - (a.x - Math.floor(a.x)))) {
    if (spare <= 0) break;
    out[m]++;
    spare--;
  }
  return out;
}

/** The kinds a partial visit mix gave, from its chip text ("Quick Trip 20%, Exploratory 30%"); null for a full mix. */
export function partialMixGiven(raw: string | undefined): Record<MissionType, number | null> | null {
  if (!raw || !/[A-Za-z]/.test(raw)) return null;
  const out = Object.fromEntries(MISSION_ORDER.map((m) => [m, null])) as Record<MissionType, number | null>;
  let any = false;
  for (const m of MISSION_ORDER) {
    const hit = new RegExp(`${MISSIONS[m].label}\\s+(\\d+(?:\\.\\d+)?)%`).exec(raw);
    if (hit) { out[m] = Number(hit[1]); any = true; }
  }
  return any ? out : null;
}

/** Footfall capacity, visit mix and groups: the same for every scenario the form fills. */
function applyCommon(s: Scenario, c: Ctx, r: ClientFormReading, p: Project): Scenario {
  let y = s;
  const f = s.from ?? {};
  if (r.footfall.capacity !== undefined && fillable(f.maxConcurrent, true)) y = { ...y, maxConcurrent: Math.round(r.footfall.capacity), capacitySource: 'manual', from: { ...y.from, maxConcurrent: src(c, 'footfall.capacity') } };
  const mix = r.missionMix;
  if (mix && fillable(f.missionMix, s.missionMixSource !== 'manual')) {
    const given = MISSION_ORDER.filter((m) => mix[m] != null);
    const raw = Object.fromEntries(MISSION_ORDER.map((m) => [m, mix[m] ?? 0])) as Record<MissionType, number>;
    const total = MISSION_ORDER.reduce((t, m) => t + raw[m], 0);
    if (given.length === MISSION_ORDER.length && total > 0) {
      y = { ...y, missionMix: normaliseMix(raw), missionMixSource: 'uploaded', missionMixRange: undefined, from: { ...y.from, missionMix: src(c, 'mix.quick_pct', MISSION_ORDER.map((m) => raw[m]).join(' / '), 'Why people come (visit mix) %') } };
    } else if (given.length) {
      // Only some kinds given: they are kept exactly; the rest share what is left as in this scenario's own mix.
      const filled = fillPartialMix(mix, y.missionMix);
      const shown = given.map((m) => `${MISSIONS[m].label} ${raw[m]}%`).join(', ');
      const field = `mix.${given[0]}_pct`;
      const others = MISSION_ORDER.filter((m) => mix[m] == null);
      const msg = `Visit mix: only ${shown} given; ${others.map((m) => MISSIONS[m].label).join(', ')} share the other ${Math.max(0, 100 - total)}% in the proportions of the chosen occasion's own mix (picking another occasion re-shares them).`;
      if (!c.warnings.includes(msg)) c.warnings.push(msg);
      y = { ...y, missionMix: filled, missionMixSource: 'uploaded', missionMixRange: undefined, from: { ...y.from, missionMix: src(c, field, shown, c.form.values[field]?.label) } };
    }
  }
  const g = r.groups;
  if (g?.inGroupsPct != null && fillable(f.groups, s.groups?.source !== 'manual')) {
    const avg = g.avgSize ?? scenarioGroups(y, p.context).quick.avgSize;
    const one = { inGroups: g.inGroupsPct / 100, avgSize: avg };
    y = { ...y, groups: { byMission: { quick: one, considered: one, exploratory: one, social: one }, source: 'uploaded' }, from: { ...y.from, groups: src(c, 'groups.pct') } };
  }
  return y;
}

function applyScenarioRow(s: Scenario, c: Ctx, row: FormScenarioRow, r: ClientFormReading, opening: { open: number; close: number }): Scenario {
  const f = (k: string) => `scenario.${row.row}.${k}`;
  const ok = (k: keyof NonNullable<Scenario['from']>) => fillable(s.from?.[k], true);
  let y: Scenario = { ...s, formRow: row.row };
  if (row.preset && ok('preset')) {
    const def = SCENARIO_PRESETS.find((d) => d.id === row.preset)!;
    // A new occasion brings its own mix, crowd and notes (as picking it on the Scenario page does), unless the
    // designer set them; the form's own numbers, applied below, then replace them.
    if (row.preset !== y.preset) {
      const d = createScenario(row.preset, y.layoutVersion);
      if (fillable(y.from?.missionMix, y.missionMixSource !== 'manual')) y = { ...y, missionMix: d.missionMix, missionMixSource: d.missionMixSource, missionMixRange: undefined };
      if (fillable(y.from?.crowd, y.crowd.level !== 'custom')) y = { ...y, crowd: d.crowd };
      if (fillable(y.from?.notes, true)) y = { ...y, notes: d.notes };
    }
    y = { ...y, preset: row.preset, name: def.label, from: { ...y.from, preset: src(c, f('occasion')) } };
  }
  if (row.dayType && ok('dayType')) y = { ...y, dayType: row.dayType, from: { ...y.from, dayType: src(c, f('day')) } };
  if (row.window && ok('window')) {
    const [a, b] = row.window;
    y = { ...y, startHour: a, duration: { kind: 'custom', hours: b - a }, from: { ...y.from, window: src(c, f('from'), `${a}:00–${b}:00`) } };
  }
  const day: DayKind = (row.dayType ?? y.dayType) === 'weekend' ? 'weekend' : 'weekday';
  const perDay = r.footfall[`${day}_per_day`];
  // The form's "Visitors on a typical weekday (per day)" is the whole day; a row's "Visitors per hour" is for its own
  // From–To hours only. They are different measures, so neither is scaled to the other: the day figure is kept to show.
  if (perDay !== undefined) y = { ...y, from: { ...y.from, perDay: src(c, `footfall.${day}_per_day`, perDay.toLocaleString('en-GB'), undefined, false) } };
  y = withOtherDay(y, c, r, day);
  if (ok('crowd')) {
    // Visitors per hour were counted for the row's own hours: used as given, the same every hour (shaping is off).
    if (row.arrivalsPerHour !== null) y = { ...y, adjustForContext: false, crowd: { level: 'custom', arrivalsPerHour: row.arrivalsPerHour, source: 'observed' }, from: { ...y.from, crowd: src(c, f('visitors_per_hour')) } };
    else if (perDay !== undefined) {
      // A day figure keeps "Adjust for location and time" on: the day totals the client's figure, shaped over the day.
      const rate = dayAverage(perDay, opening);
      y = { ...y, crowd: { level: 'custom', arrivalsPerHour: rate, source: 'observed' }, from: { ...y.from, crowd: src(c, `footfall.${day}_per_day`, `worked out from ${perDay.toLocaleString('en-GB')} a day`) } };
    }
  }
  if (row.notes && ok('notes')) y = { ...y, notes: row.notes, from: { ...y.from, notes: src(c, f('notes')) } };
  return y;
}

/** Keeps the form's figure for the other day type too, so switching Weekday / Weekend can use it (`dayTypePatch`). */
function withOtherDay(s: Scenario, c: Ctx, r: ClientFormReading, day: DayKind): Scenario {
  const other: DayKind = day === 'weekend' ? 'weekday' : 'weekend';
  const n = r.footfall[`${other}_per_day`];
  // A figure given once for both (a sheet's "per day" with no weekday / weekend) is the same day: nothing to switch to.
  if (n === undefined || n === r.footfall[`${day}_per_day`]) return s;
  return { ...s, from: { ...s.from, perDayOther: src(c, `footfall.${other}_per_day`, n.toLocaleString('en-GB'), undefined, false) } };
}

/**
 * Switching a scenario between weekday and weekend: when its crowd came from the form's visitors a day and the form
 * gave a figure for the new day type too, the crowd follows it (and the two figures swap places); otherwise only the
 * day type changes.
 */
export function dayTypePatch(sc: Scenario, dayType: Scenario['dayType'], opening: { open: number; close: number }): Partial<Scenario> {
  const now = sc.from?.perDay;
  const next = sc.from?.perDayOther;
  const day: DayKind = dayType === 'weekend' ? 'weekend' : 'weekday';
  const fromDay = isForm(sc.from?.crowd) && sc.from?.crowd?.field === now?.field;
  if (!fromDay || !isForm(next) || !next?.field?.includes(day) || !next.raw) return { dayType };
  const n = Number(next.raw.replace(/[^0-9.]/g, ''));
  return {
    dayType,
    crowd: { level: 'custom', arrivalsPerHour: dayAverage(n, opening), source: 'observed' },
    from: { ...sc.from, perDay: next, perDayOther: now, crowd: { ...next, raw: `worked out from ${n.toLocaleString('en-GB')} a day` } },
  };
}

/**
 * A scenario no form row describes: the form's visitors a day for its day type sets its crowd (spread over its hours,
 * as for a row without visitors per hour); "Adjust for location and time" stays as it is, so (on) the day totals the
 * form's figure, shaped over the day. A crowd the designer typed is kept.
 */
function applyDayFigure(s: Scenario, c: Ctx, r: ClientFormReading, opening: { open: number; close: number }): Scenario {
  const day: DayKind = s.dayType === 'weekend' ? 'weekend' : 'weekday';
  const perDay = r.footfall[`${day}_per_day`];
  if (perDay === undefined) return s;
  const y: Scenario = withOtherDay({ ...s, from: { ...s.from, perDay: src(c, `footfall.${day}_per_day`, perDay.toLocaleString('en-GB'), undefined, false) } }, c, r, day);
  const crowd = formCrowd(y, opening);
  if (!crowd || !fillable(s.from?.crowd, s.crowd.level !== 'custom')) return y;
  return { ...y, crowd: crowd.crowd, from: { ...y.from, crowd: src(c, `footfall.${day}_per_day`, crowd.from.raw) } };
}

function applyScenarios(p: Project, c: Ctx, r: ClientFormReading): Project {
  const opening = openingOf(p.context);
  const rows = r.scenarios.filter((s) => {
    if (s.window && s.window[1] <= s.window[0]) {
      c.warnings.push(`Scenario ${s.row} runs from ${s.window[0]}:00 to ${s.window[1]}:00: not created.`);
      return false;
    }
    return true;
  });
  let scenarios = p.scenarios;
  let active = p.activeScenarioId;
  if (rows.length) {
    let made = rows.map((row) => {
      // Row 1 fills the active scenario when no form filled it yet (the project's default), rather than adding beside it.
      const old = scenarios.find((s) => s.formRow === row.row);
      const dflt = !old && row === rows[0] ? scenarios.find((s) => s.id === active && !s.formRow) : undefined;
      const base = old ?? dflt ?? createScenario(row.preset ?? 'normal', p.floorPlan.layoutVersion);
      return applyCommon(applyScenarioRow(base, c, row, r, opening), c, r, p);
    });
    // Names that collide (two "Normal day" rows) get the day type and hours, then the row, so each is told apart.
    const others = scenarios.filter((s) => !made.some((m) => m.id === s.id)).map((s) => s.name);
    const named = made.map((s, i) => {
      const all = [...others, ...made.filter((_, j) => j !== i).map((m) => m.name)];
      if (!all.includes(s.name)) return s;
      const day = s.dayType === 'weekend' ? 'Weekend' : 'Weekday';
      const win = s.startHour !== undefined ? ` ${hhmm(s.startHour)}–${hhmm(s.startHour + Math.round(s.duration.hours))}` : '';
      return { ...s, name: `${s.name} · ${day}${win}` };
    });
    const seen = new Set(others);
    made = named.map((s) => {
      const name = seen.has(s.name) ? `${s.name} (row ${s.formRow})` : s.name;
      seen.add(name);
      return name === s.name ? s : { ...s, name };
    });
    const byId = new Map(made.map((s) => [s.id, s]));
    scenarios = [...scenarios.map((s) => byId.get(s.id) ?? s), ...made.filter((s) => !scenarios.some((x) => x.id === s.id))];
    active = made[0].id;
  } else {
    // No scenario rows: the form's footfall, mix and groups still fill the scenario being set up.
    scenarios = scenarios.map((s) => (s.id === active ? applyCommon(applyDayFigure(s, c, r, opening), c, r, p) : s));
  }
  if (!scenarios.length) scenarios = [createScenario('normal', p.floorPlan.layoutVersion)];
  if (!scenarios.some((s) => s.id === active)) active = scenarios[0].id;
  return { ...p, scenarios, activeScenarioId: active };
}

/**
 * Apply a read client form to a project (pure). Returns the new project, the zone rows matched to the plan's zones,
 * what matched nothing (listed for the user), and warnings (the reader's plus the apply step's).
 */
export function applyClientForm(project: Project, form: ClientFormRead, file: string): ApplyFormResult {
  const r = form.reading;
  if (!r) return { project, matched: [], unmatched: [], warnings: form.error ? [form.error] : [] };
  const c: Ctx = { form, file, filled: 0, warnings: [...form.warnings] };
  const matched: FormMatch[] = [];
  const unmatched: FormUnmatched[] = [];
  const layoutBefore = JSON.stringify([project.floorPlan.objects.map((o) => o.kind), project.floorPlan.zones.map((z) => !!z.staffOnly)]);

  let p = clearPreviousForm(project);
  // The store name names the project, unless the designer typed their own (a sample or untitled name is not theirs).
  const ownName = p.nameFrom ? p.nameFrom.kind === 'user' : !DEFAULT_NAMES.includes(p.name);
  if (isForm(p.nameFrom)) p = { ...p, name: 'Untitled project', nameFrom: undefined };
  if (r.context.name?.trim() && !ownName) p = { ...p, name: r.context.name.trim(), nameFrom: src(c, 'store.name') };
  p = applyContext(p, c, r, unmatched);
  p = applyEntrances(p, c, r, unmatched);

  // Zones: shares that do not total 100 are scaled for the run (pulls use the ratios, so only the warning shows it).
  const shares = r.zones.map((z) => z.weight_pct).filter((w): w is number => w !== null);
  const total = shares.reduce((t, w) => t + w, 0);
  if (shares.length && Math.abs(total - 100) > 0.5) c.warnings.push(`Shares of sales add up to ${+total.toFixed(1)}%: scaled to 100 for the run; the client's numbers stay visible.`);
  const maxShare = largestShare(r);
  const claimed = new Set<string>();
  for (const row of r.zones) {
    const m = matchName(row.name, [...new Set(p.floorPlan.zones.map((z) => z.name).filter((n) => n.trim() && !claimed.has(exact(n))))]);
    if (!m) {
      unmatched.push({ kind: 'zone', row: row.row, name: row.name, note: row.weight_pct !== null ? `${row.weight_pct}% of sales; not on the plan` : 'not on the plan' });
      continue;
    }
    claimed.add(exact(m.name));
    matched.push({ row: row.row, formName: row.name, zoneName: m.name, close: m.close });
    p = applyZoneRow(p, c, row, m.name, maxShare);
  }
  if (r.zones.some((z) => z.weight_pct !== null) && p.context.categories.some((cat) => isForm(cat.from?.weight))) {
    p = { ...p, context: { ...p.context, weightSource: 'uploaded', weightBasis: 'popularity', weightNote: `Popularity from the client form (${file}): each zone's share of sales ÷ the largest share × 10.` } };
  }
  // Only a full mix (all four kinds) is checked against 100; a partial one is filled in per scenario (see applyCommon).
  const fullMix = r.missionMix && MISSION_ORDER.every((m) => r.missionMix![m] != null);
  const mixTotal = fullMix ? MISSION_ORDER.reduce((t, m) => t + (r.missionMix![m] ?? 0), 0) : 100;
  if (Math.abs(mixTotal - 100) > 0.5) c.warnings.push(`Visit mix adds up to ${+mixTotal.toFixed(1)}%: scaled to 100 for the run.`);
  p = applyScenarios(p, c, r);

  // Door kinds and staff-only zones change where shoppers can go: the layout's results are out of date.
  const layoutAfter = JSON.stringify([p.floorPlan.objects.map((o) => o.kind), p.floorPlan.zones.map((z) => !!z.staffOnly)]);
  const floorPlan = layoutAfter === layoutBefore ? p.floorPlan : { ...p.floorPlan, layoutVersion: p.floorPlan.layoutVersion + 1 };
  const { fp, ctx } = withZoneCategories(floorPlan, { ...p.context, clientForm: { file, readAt: new Date().toISOString(), filled: c.filled } });
  return { project: { ...p, floorPlan: fp, context: keepConfirmedEstimate(project.context, ctx) }, matched, unmatched, warnings: c.warnings };
}

/**
 * Form values are confirmed data, so a form does not undo confirmed zone demand: when the demand was confirmed before
 * the form and every zone still to estimate was in that estimate (the form only added descriptions, brands or notes, or
 * a newer form handed zones back to their estimated values), the confirmed estimate stays current. A zone the estimate
 * never saw still needs one.
 */
function keepConfirmedEstimate(before: StoreContext, ctx: StoreContext): StoreContext {
  const est = ctx.categoryEstimate;
  if (!est?.checked || !estimateChecked(before) || !needsEstimate(ctx)) return ctx;
  const req = categoriesRequest(ctx);
  let seen: Set<string>;
  try {
    seen = new Set((JSON.parse(est.signature) as { categories?: { name: string }[] }).categories?.map((x) => x.name) ?? []);
  } catch {
    return ctx;
  }
  return req.categories.every((x) => seen.has(x.name)) ? { ...ctx, categoryEstimate: { ...est, signature: estimateSignature(req) } } : ctx;
}

/** The form zone row that filled a zone or its category (its client-form fields are `zone.<row>.…`), or null. */
function filledByRow(p: Project, z: Zone): number | null {
  const cat = p.context.categories.find((c) => c.id === z.categoryId);
  for (const f of [...Object.values(z.from ?? {}), ...Object.values(cat?.from ?? {})]) {
    const m = isForm(f) ? /^zone\.(\d+)\./.exec(f!.field ?? '') : null;
    if (m) return Number(m[1]);
  }
  return null;
}

/** The plan zones a leftover form row may be matched to: those no other row of the form filled (or matched by name). */
export function matchableZones(p: Project, formRow: number, matched: FormMatch[] = []): Zone[] {
  const taken = new Set(matched.filter((m) => m.row !== formRow).map((m) => exact(m.zoneName)));
  return p.floorPlan.zones.filter((z) => z.name.trim() && !taken.has(exact(z.name)) && [null, formRow].includes(filledByRow(p, z)));
}

/**
 * The plan zones another row of the form already filled (or matched by name), each with that row: offered after the
 * free ones, and matching onto one replaces that row's values once the user confirms.
 */
export function claimedZones(p: Project, formRow: number, matched: FormMatch[] = []): { zone: Zone; row: number; rowName: string }[] {
  const free = new Set(matchableZones(p, formRow, matched).map((z) => z.id));
  return p.floorPlan.zones.flatMap((z) => {
    if (!z.name.trim() || free.has(z.id)) return [];
    const row = filledByRow(p, z) ?? matched.find((m) => m.row !== formRow && exact(m.zoneName) === exact(z.name))?.row;
    if (row == null) return [];
    return [{ zone: z, row, rowName: matched.find((m) => m.row === row)?.formName ?? `row ${row}` }];
  });
}

/**
 * The user matched a form zone row that matched nothing to a plan zone: apply that row to it (pure). A zone another
 * row filled is refused unless `replace` (the user confirmed): then that row's values on the zone go first.
 * `replaced`: the row whose values were replaced.
 */
export function matchFormZone(project: Project, form: ClientFormRead, formRow: number, zoneId: string, replace = false): { project: Project; warnings: string[]; replaced?: number } {
  const r = form.reading;
  const row = r?.zones.find((z) => z.row === formRow);
  const zone = project.floorPlan.zones.find((z) => z.id === zoneId);
  if (!r || !row || !zone) return { project, warnings: [] };
  // Never silently replace another row's values.
  const other = filledByRow(project, zone);
  if (other !== null && other !== formRow && !replace) return { project, warnings: [`Zone '${zone.name}' already has the form's row ${other}: not replaced.`] };
  let base = project;
  if (other !== null && other !== formRow) {
    const ofRow: IsForm = (f) => isForm(f) && !!f!.field?.startsWith(`zone.${other}.`);
    const zones = project.floorPlan.zones.map((z) => (exact(z.name) === exact(zone.name) ? clearZoneForm(z, ofRow) : z));
    const categories = project.context.categories.map((c) => (c.id === zone.categoryId ? clearCategoryForm(c, project.floorPlan.zones, ofRow) : c));
    base = { ...project, floorPlan: { ...project.floorPlan, zones }, context: { ...project.context, categories } };
  }
  const cf = base.context.clientForm;
  const c: Ctx = { form, file: cf?.file ?? 'client form', filled: 0, warnings: [] };
  const p = applyZoneRow(base, c, row, zone.name, largestShare(r));
  return { project: { ...p, context: { ...p.context, clientForm: cf ? { ...cf, filled: cf.filled + c.filled } : cf } }, warnings: c.warnings, ...(base !== project && { replaced: other! }) };
}
