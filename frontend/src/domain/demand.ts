/**
 * Demand: how many shoppers arrive, when, and with which mission mix, given the store's location (area type),
 * opening hours, the scenario's day type and time window. See docs/MODEL.md § "Location, day type and time of day".
 *
 * Every number here is an ILLUSTRATIVE ASSUMPTION, not measured data. Each area and day type carries a written
 * justification; public sources are cited where a fact supports the reasoning, and the rest is labelled as reasoned.
 * `adjustForContext` is OFF by default (no source for these numbers): a flat arrival rate and the scenario's mix as set.
 * The designer can turn it on to explore location, day and time-of-day effects.
 */
import { SITE_PROFILES, type SiteType } from './site';
import { effectiveMix } from '../sim/inputs';
import { DURATION_HOURS, MISSION_ORDER, normaliseMix } from './missions';
import type { AreaType, DemandMeta, MissionType, Scenario, StoreContext } from './types';

export type { AreaType };
export type DayKind = 'weekday' | 'weekend';
type Mix = Record<MissionType, number>;
type Tilt = Record<MissionType, number>;

export interface Source {
  label: string;
  url: string;
}

export interface AreaProfile {
  id: AreaType;
  label: string;
  /** One line shown in pickers. */
  short: string;
  /** Arrivals multiplier on the scenario's baseline crowd level, by day kind. */
  volume: Record<DayKind, number>;
  /** Mission-mix multipliers (renormalised after applying). */
  tilt: Tilt;
  /** Hourly arrival shape by day kind (24 values, hour 0–23, relative). */
  shape: Record<DayKind, number[]>;
  /** Why these numbers, in plain words. */
  justification: string;
  /** Public facts the justification leans on (empty = reasoned assumption only). */
  sources: Source[];
}

/* ------------------------------------------------------------------ */
/* Hourly shapes (relative; normalised over the open hours when used)  */
/* ------------------------------------------------------------------ */

//                         0    1    2    3    4    5    6    7    8    9   10   11   12   13   14   15   16   17   18   19   20   21   22   23
const RETAIL_WEEKDAY = [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.2, 0.3, 0.4, 0.45, 0.6, 0.95, 1.0, 0.8, 0.8, 0.9, 1.15, 1.45, 1.45, 1.15, 0.8, 0.5, 0.25];
const RETAIL_WEEKEND = [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.2, 0.3, 0.4, 0.55, 0.85, 1.1, 1.2, 1.25, 1.25, 1.2, 1.1, 1.05, 1.0, 0.85, 0.6, 0.4, 0.2];
const OFFICE_WEEKDAY = [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.3, 0.45, 0.35, 0.35, 0.5, 1.9, 1.9, 0.6, 0.5, 0.6, 1.3, 1.6, 1.0, 0.5, 0.3, 0.2, 0.1];
const LEISURE = [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.75, 1.0, 1.1, 1.15, 1.15, 1.1, 1.1, 1.15, 1.15, 1.0, 0.8, 0.6, 0.3];

const NO_TILT: Tilt = { quick: 1, considered: 1, exploratory: 1, social: 1 };

const STB_ORCHARD: Source = { label: 'STB: plans to enhance Orchard Road as a lifestyle destination', url: 'https://www.stb.gov.sg/content/stb/en/media-centre/media-releases/plans-to-enhance-orchard-road-as-a-lifestyle-destination-unveiled.html' };
const VISIT_ORCHARD: Source = { label: 'Visit Singapore: Orchard', url: 'https://www.visitsingapore.com/see-do-singapore/places-to-see/orchard' };
const URA_DECENTRAL: Source = { label: 'URA: Decentralisation (regional centres)', url: 'https://www.ura.gov.sg/land-planning/planning-strategies/decentralisation/' };
const URA_MP2025: Source = { label: 'URA: Draft Master Plan 2025 (Tampines, Bishan renewal)', url: 'https://ura.gov.sg/Corporate/Media-Room/Media-Releases/pr25-32' };

export const AREA_PROFILES: Record<AreaType, AreaProfile> = {
  shopping: {
    id: 'shopping',
    label: 'Shopping belt',
    short: 'Orchard / Somerset / Dhoby Ghaut / Bugis / City Hall',
    volume: { weekday: 1.5, weekend: 1.9 },
    tilt: { quick: 0.75, considered: 1.15, exploratory: 1.35, social: 1.25 },
    shape: { weekday: RETAIL_WEEKDAY, weekend: RETAIL_WEEKEND },
    justification:
      'The Orchard–Somerset belt is Singapore’s main shopping district, described by the Singapore Tourism Board as the retail heart of Singapore and a destination for both tourists and locals. People travel there to shop rather than passing by on errands, compare across flagship and luxury stores, and make leisure outings of it. Assumed: well above-average volume (busiest at weekends), more exploratory, social and considered (comparison) trips, and fewer quick errands. Higher spending power is represented as more considered trips, since the model has no income dimension.',
    sources: [STB_ORCHARD, VISIT_ORCHARD],
  },
  regional: {
    id: 'regional',
    label: 'Regional centre',
    short: 'Tampines / Jurong East / Woodlands / Bishan',
    volume: { weekday: 1.3, weekend: 1.6 },
    tilt: { quick: 0.95, considered: 1.15, exploratory: 1.0, social: 1.15 },
    shape: { weekday: RETAIL_WEEKDAY, weekend: RETAIL_WEEKEND },
    justification:
      'URA designates Tampines, Jurong Lake District and Woodlands as regional centres (and Bishan as a sub-regional centre): large commercial hubs on major MRT and bus interchanges serving the surrounding towns. Assumed: higher volume than a neighbourhood centre with strong weekends, and more considered and social (family) trips.',
    sources: [URA_DECENTRAL, URA_MP2025],
  },
  cbd: {
    id: 'cbd',
    label: 'Central Business District',
    short: 'Raffles Place / Tanjong Pagar / Downtown / Telok Ayer / Marina Bay',
    volume: { weekday: 1.2, weekend: 0.5 },
    tilt: { quick: 1.5, considered: 0.9, exploratory: 0.75, social: 0.7 },
    shape: { weekday: OFFICE_WEEKDAY, weekend: RETAIL_WEEKEND },
    justification:
      'These stations serve the office workforce of the Central Business District. Reasoned assumption (no public footfall source): busy weekdays with sharp lunch and after-work peaks, quiet weekends, and short, purposeful trips, so more quick trips and fewer leisure missions.',
    sources: [],
  },
  tourist: {
    id: 'tourist',
    label: 'Tourist / leisure',
    short: 'HarbourFront / Bayfront / Chinatown / Clarke Quay / Little India / Changi Airport',
    volume: { weekday: 1.3, weekend: 1.6 },
    tilt: { quick: 0.6, considered: 0.9, exploratory: 1.5, social: 1.4 },
    shape: { weekday: LEISURE, weekend: LEISURE },
    justification:
      'Attractions and leisure districts (VivoCity and the Sentosa gateway, Marina Bay Sands, Chinatown, Clarke Quay, Little India, the airport) draw visitors on leisure trips. Reasoned assumption: steady traffic through the afternoon and evening on every day, and more exploratory and social shopping, with fewer quick errands.',
    sources: [],
  },
  heartland: {
    id: 'heartland',
    label: 'Heartland town centre',
    short: 'Neighbourhood centres such as Ang Mo Kio, Toa Payoh, Bedok, Sengkang',
    volume: { weekday: 0.9, weekend: 1.15 },
    tilt: { quick: 1.3, considered: 1.0, exploratory: 0.8, social: 0.9 },
    shape: { weekday: RETAIL_WEEKDAY, weekend: RETAIL_WEEKEND },
    justification:
      'Town centres in residential estates serve nearby residents. Reasoned assumption: everyday, convenience-led shopping with evening and weekend peaks, so more quick trips and somewhat less exploratory browsing, at slightly below-average volume on weekdays.',
    sources: [],
  },
  general: {
    id: 'general',
    label: 'General (no location adjustment)',
    short: 'Use the scenario’s crowd level and mix as they are',
    volume: { weekday: 1.0, weekend: 1.2 },
    tilt: NO_TILT,
    shape: { weekday: RETAIL_WEEKDAY, weekend: RETAIL_WEEKEND },
    justification: 'No location effect is assumed. Only day type and time of day adjust arrivals.',
    sources: [],
  },
};

export const AREA_ORDER: AreaType[] = ['shopping', 'regional', 'cbd', 'tourist', 'heartland', 'general'];

/** Station → area type. Stations not listed are 'general'. */
const STATION_AREA: Record<string, AreaType> = {
  Orchard: 'shopping', Somerset: 'shopping', 'Dhoby Ghaut': 'shopping', Bugis: 'shopping', 'City Hall': 'shopping', Promenade: 'shopping',
  'Raffles Place': 'cbd', 'Tanjong Pagar': 'cbd', Downtown: 'cbd', 'Telok Ayer': 'cbd', 'Marina Bay': 'cbd',
  Tampines: 'regional', 'Jurong East': 'regional', Woodlands: 'regional', Bishan: 'regional',
  HarbourFront: 'tourist', Bayfront: 'tourist', Chinatown: 'tourist', 'Clarke Quay': 'tourist', 'Little India': 'tourist', 'Changi Airport': 'tourist',
  'Ang Mo Kio': 'heartland', 'Toa Payoh': 'heartland', Yishun: 'heartland', Clementi: 'heartland', Bedok: 'heartland', 'Pasir Ris': 'heartland',
  Hougang: 'heartland', Sengkang: 'heartland', Punggol: 'heartland', Serangoon: 'heartland', 'Bukit Panjang': 'heartland', 'Boon Lay': 'heartland',
  Queenstown: 'heartland', Eunos: 'heartland', Kembangan: 'heartland', 'Bukit Gombak': 'heartland', Marsiling: 'heartland', 'Beauty World': 'heartland',
  'Lorong Chuan': 'heartland',
  // Added with the full station list (Nov 2026). Same reasoning: HDB town stations are neighbourhood centres; the
  // Orchard and Marina belts, the CBD core and the main attractions as above. Anything else stays an average district.
  'Orchard Boulevard': 'shopping', 'Bras Basah': 'shopping', Esplanade: 'shopping',
  'Shenton Way': 'cbd', Maxwell: 'cbd',
  'Gardens by the Bay': 'tourist', 'Marina South Pier': 'tourist',
  'Bukit Batok': 'heartland', 'Choa Chu Kang': 'heartland', 'Yew Tee': 'heartland', Admiralty: 'heartland', Sembawang: 'heartland',
  Canberra: 'heartland', Khatib: 'heartland', 'Yio Chu Kang': 'heartland', Braddell: 'heartland', Simei: 'heartland', 'Tanah Merah': 'heartland',
  Aljunied: 'heartland', Commonwealth: 'heartland', Lakeside: 'heartland', Pioneer: 'heartland', 'Boon Keng': 'heartland',
  'Potong Pasir': 'heartland', Woodleigh: 'heartland', Kovan: 'heartland', Buangkok: 'heartland', 'Punggol Coast': 'heartland',
  MacPherson: 'heartland', Bartley: 'heartland', Bendemeer: 'heartland', 'Geylang Bahru': 'heartland', Mattar: 'heartland', Ubi: 'heartland',
  'Kaki Bukit': 'heartland', 'Bedok North': 'heartland', 'Bedok Reservoir': 'heartland', 'Tampines West': 'heartland', 'Tampines East': 'heartland',
  'Woodlands North': 'heartland', 'Woodlands South': 'heartland', Mayflower: 'heartland', 'Bright Hill': 'heartland', 'Marine Parade': 'heartland',
  'Marine Terrace': 'heartland', 'Bedok South': 'heartland',
};

export const areaForStation = (station: string | null | undefined): AreaType => (station && STATION_AREA[station]) || 'general';

/** The area in effect: the user's override if set, otherwise detected from the MRT station. */
export const areaOf = (ctx: Pick<StoreContext, 'mrtStation' | 'areaType'>): AreaType => ctx.areaType ?? areaForStation(ctx.mrtStation);

export interface DayProfile {
  label: string;
  tilt: Tilt;
  justification: string;
}

export const DAY_PROFILES: Record<DayKind, DayProfile> = {
  weekday: {
    label: 'Weekday',
    tilt: { quick: 1.1, considered: 1.0, exploratory: 0.95, social: 0.85 },
    justification: 'Reasoned assumption: weekday visits fit around work and errands, so slightly more quick trips and fewer social outings.',
  },
  weekend: {
    label: 'Weekend',
    tilt: { quick: 0.85, considered: 1.0, exploratory: 1.15, social: 1.3 },
    justification: 'Reasoned assumption: weekend visits are more often leisure and family outings, so more social and exploratory trips and fewer quick errands.',
  },
};

/** Typical Singapore mall hours; check the store’s actual hours. */
export const DEFAULT_OPENING = { open: 10, close: 22 } as const;

export const openingOf = (ctx: Pick<StoreContext, 'openingHours'>) => {
  const o = ctx.openingHours ?? DEFAULT_OPENING;
  const open = Math.min(23, Math.max(0, Math.round(o.open)));
  const close = Math.min(24, Math.max(open + 1, Math.round(o.close)));
  return { open, close };
};

const WEEK: { name: string; kind: DayKind }[] = [
  { name: 'Mon', kind: 'weekday' }, { name: 'Tue', kind: 'weekday' }, { name: 'Wed', kind: 'weekday' }, { name: 'Thu', kind: 'weekday' },
  { name: 'Fri', kind: 'weekday' }, { name: 'Sat', kind: 'weekend' }, { name: 'Sun', kind: 'weekend' },
];

/* ------------------------------------------------------------------ */
/* Building the demand for a run                                       */
/* ------------------------------------------------------------------ */

export interface DemandHour {
  /** Day index in the run (0 = first day). */
  day: number;
  dayName: string;
  dayKind: DayKind;
  /** Clock hour this simulated hour starts at (0–23). */
  hour: number;
  /** Expected arrivals in this hour. */
  rate: number;
  /** Mission mix (%, sums to 100) for arrivals in this hour. */
  mix: Mix;
}

export interface Demand {
  /** One entry per simulated hour, in order; the run is these hours back to back (closed hours are skipped). */
  hours: DemandHour[];
  expectedVisitors: number;
  adjusted: boolean;
  area: AreaType;
  opening: { open: number; close: number };
  /** Volume multiplier by day kind (1 when not adjusted). */
  volume: Record<DayKind, number>;
  /** Effective mix by day kind present in the run. */
  mixByDay: Partial<Record<DayKind, Mix>>;
  /** Short human description of the window, e.g. "Sat 10:00–22:00" or "Mon–Sun, 10:00–22:00". */
  window: string;
  /** Changes when the area, opening hours, day type or time window change; stored in results to flag them out of date. */
  signature: string;
  /** Store setting whose mix tilt was applied (only when adjustments are on). */
  site?: SiteType;
}

export const dayKindOf = (s: Pick<Scenario, 'dayType'>): DayKind => (s.dayType === 'weekend' ? 'weekend' : 'weekday');
const hh = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;

function applyTilts(base: Mix, ...tilts: Tilt[]): Mix {
  const raw = {} as Mix;
  for (const m of MISSION_ORDER) raw[m] = Math.max(0, base[m] || 0) * tilts.reduce((p, t) => p * t[m], 1);
  return normaliseMix(raw);
}

/** Hourly shape normalised so its mean over the open hours is 1 (the baseline means "average arrivals per open hour"). */
export function shapeFor(area: AreaType, kind: DayKind, opening: { open: number; close: number }): number[] {
  const s = AREA_PROFILES[area].shape[kind];
  let sum = 0;
  for (let h = opening.open; h < opening.close; h++) sum += s[h];
  const mean = sum / (opening.close - opening.open) || 1;
  return s.map((v) => v / mean);
}

/** Simulated hours of a run, before rates: day, day kind and clock hour for each. */
function runHours(s: Scenario, opening: { open: number; close: number }): { day: number; dayName: string; dayKind: DayKind; hour: number }[] {
  const perDay = opening.close - opening.open;
  const kind = s.duration.kind;
  if (kind === 'week') {
    return WEEK.flatMap((d, day) => Array.from({ length: perDay }, (_, i) => ({ day, dayName: d.name, dayKind: d.kind, hour: opening.open + i })));
  }
  const dk = dayKindOf(s);
  const dayName = DAY_PROFILES[dk].label;
  const total = kind === 'day' ? perDay : kind === 'hour' ? 1 : Math.max(1, Math.round(s.duration.hours));
  const start = kind === 'day' ? opening.open : Math.min(opening.close - 1, Math.max(opening.open, Math.round(s.startHour ?? opening.open)));
  const out: { day: number; dayName: string; dayKind: DayKind; hour: number }[] = [];
  let day = 0;
  let hour = start;
  while (out.length < total) {
    out.push({ day, dayName, dayKind: dk, hour });
    hour++;
    if (hour >= opening.close) {
      day++;
      hour = opening.open;
    }
  }
  return out;
}

/** Demand for a scenario in a store context. Deterministic and pure. */
export function buildDemand(s: Scenario, ctx: Pick<StoreContext, 'mrtStation' | 'areaType' | 'openingHours' | 'siteType'>): Demand {
  // Off unless the designer turns it on: the area, setting and day tilts and hourly curves have no source (spec C).
  const adjusted = s.adjustForContext === true;
  const opening = openingOf(ctx);
  const area = adjusted ? areaOf(ctx) : 'general';
  const profile = AREA_PROFILES[area];
  const base = s.crowd.arrivalsPerHour;

  if (!adjusted) {
    // Original behaviour: flat rate, preset mix, duration as configured.
    const hoursN = s.duration.kind === 'custom' || s.duration.kind === 'several' ? s.duration.hours : DURATION_HOURS[s.duration.kind];
    const n = Math.max(1, Math.ceil(hoursN));
    const mix = effectiveMix(s);
    const hours = Array.from({ length: n }, (_, i) => ({ day: 0, dayName: '', dayKind: dayKindOf(s), hour: i, rate: base * Math.min(1, hoursN - i), mix }));
    const expectedVisitors = hours.reduce((t, h) => t + h.rate, 0);
    return {
      hours, expectedVisitors, adjusted, area, opening, volume: { weekday: 1, weekend: 1 }, mixByDay: { [dayKindOf(s)]: mix },
      window: `${hoursN} h, flat arrivals`, signature: JSON.stringify(['flat', base, hoursN, mix]),
    };
  }

  const shapes = { weekday: shapeFor(area, 'weekday', opening), weekend: shapeFor(area, 'weekend', opening) };
  // A count the client measured at this store ("observed": from the client form or sheet) already includes where the
  // store is and the day it was taken on: its day total is kept (×1 for its own day type) and only spread over the day
  // by the area's hourly pattern. In a week run the other day type follows the area's weekday : weekend ratio.
  const own = dayKindOf(s);
  const volume = s.crowd.source === 'observed'
    ? { weekday: profile.volume.weekday / profile.volume[own], weekend: profile.volume.weekend / profile.volume[own] }
    : profile.volume;
  const site = ctx.siteType ?? 'other';
  // A mix set by hand, estimated by the AI (which already weighed the location, setting and day) or the client's own
  // (uploaded) is used as is: location, setting and day only shape the lookup-table mixes of the built-in scenarios.
  const manual = s.missionMixSource === 'manual' || s.missionMixSource === 'ai-suggested' || s.missionMixSource === 'uploaded';
  const mixFor = (k: DayKind) => (manual ? effectiveMix(s) : applyTilts(effectiveMix(s), profile.tilt, SITE_PROFILES[site].tilt, DAY_PROFILES[k].tilt));
  const mixByDay: Partial<Record<DayKind, Mix>> = {};
  const hours: DemandHour[] = runHours(s, opening).map((h) => {
    const mix = (mixByDay[h.dayKind] ??= mixFor(h.dayKind));
    return { ...h, rate: base * volume[h.dayKind] * shapes[h.dayKind][h.hour], mix };
  });
  const expectedVisitors = hours.reduce((t, h) => t + h.rate, 0);
  const first = hours[0];
  const last = hours[hours.length - 1];
  const window =
    s.duration.kind === 'week'
      ? `Mon–Sun, ${hh(opening.open)}–${hh(opening.close)} daily`
      : first.day === last.day
        ? `${first.dayName} ${hh(first.hour)}–${hh(last.hour + 1)}`
        : `${first.dayName} ${hh(first.hour)} for ${hours.length} open hours (${last.day + 1} days)`;
  // Only what "location, opening hours, day type or time window" covers; the base rate and mix are scenario settings.
  const signature = JSON.stringify(['ctx', area, site, opening, hours.map((h) => [h.day, h.hour, h.dayKind])]);
  return { hours, expectedVisitors, adjusted, area, site, opening, volume, mixByDay, window, signature };
}

/** What a result keeps about the demand it used. */
export function demandMeta(d: Demand): DemandMeta {
  return {
    area: d.area,
    window: d.window,
    opening: d.opening,
    expectedVisitors: d.expectedVisitors,
    hourly: d.hours.map((h) => ({ day: h.day, dayName: h.dayName, hour: h.hour, rate: h.rate })),
    mixByDay: d.mixByDay,
    ...(d.site && { site: d.site }),
    signature: d.signature,
  };
}

/** Clock label for simulated time `sec` into the run, e.g. "Sat 14:35" (or elapsed time for flat runs). */
export function clockLabel(d: Pick<Demand, 'hours' | 'adjusted'>, sec: number): string {
  const idx = Math.min(d.hours.length - 1, Math.max(0, Math.floor(sec / 3600)));
  const h = d.hours[idx];
  if (!d.adjusted || !h) return '';
  const extra = Math.max(0, sec - idx * 3600);
  const mins = Math.floor(extra / 60);
  // Past the last hour (store emptying), keep counting minutes past closing.
  const hour = h.hour + Math.floor(mins / 60);
  return `${h.dayName} ${String(hour % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* What the Scenario page's arrivals chart draws                       */
/* ------------------------------------------------------------------ */

export interface ChartBar {
  /** Clock hour (0–23). */
  hour: number;
  /** Expected arrivals in this hour. */
  rate: number;
  /** Whether the run covers this hour. */
  inRun: boolean;
}

export interface ArrivalChart {
  /** One day for every duration except a week, which has seven (Mon–Sun). */
  days: { name: string; dayKind: DayKind; bars: ChartBar[] }[];
  /** Tallest bar, for scaling. */
  max: number;
  /** Clicking a bar picks the start hour (1 hour, several hours, custom). */
  pickStart: boolean;
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);

/**
 * Bars for the arrivals chart, always labelled with clock hours. Every hour the run covers is marked `inRun`, so
 * "Full day" marks the whole day and "One week" shows seven days. With adjustments off arrivals are flat and the run
 * starts at opening (day, week) or at the picked start hour.
 */
export function arrivalChart(s: Scenario, ctx: Pick<StoreContext, 'mrtStation' | 'areaType' | 'openingHours' | 'siteType'>): ArrivalChart {
  const d = buildDemand(s, ctx);
  const { open, close } = d.opening;
  const kind = s.duration.kind;
  const pickStart = kind === 'hour' || kind === 'several' || kind === 'custom'; // 'several' only in older scenarios (shown as Custom)
  const start = pickStart ? Math.min(close - 1, Math.max(open, Math.round(s.startHour ?? open))) : open;
  let days: ArrivalChart['days'];

  if (d.adjusted) {
    if (kind === 'week') {
      days = WEEK.map((w, i) => ({ name: w.name, dayKind: w.kind, bars: d.hours.filter((h) => h.day === i).map((h) => ({ hour: h.hour, rate: h.rate, inRun: true })) }));
    } else {
      // The whole open day for context; the run's hours (on its first day) are marked.
      const day = buildDemand({ ...s, duration: { kind: 'day', hours: close - open } }, ctx);
      const covered = new Set(d.hours.filter((h) => h.day === 0).map((h) => h.hour));
      days = [{ name: day.hours[0]?.dayName ?? '', dayKind: dayKindOf(s), bars: day.hours.map((h) => ({ hour: h.hour, rate: h.rate, inRun: covered.has(h.hour) })) }];
    }
  } else {
    const rate = s.crowd.arrivalsPerHour;
    if (kind === 'week') {
      const perDay = Math.round(d.hours.length / 7); // a flat week is 7 × 12 h
      days = WEEK.map((w) => ({ name: w.name, dayKind: w.kind, bars: range(open, Math.min(24, Math.max(close, open + perDay))).map((hour) => ({ hour, rate, inRun: hour < open + perDay })) }));
    } else {
      const n = d.hours.length;
      const end = Math.min(24, start + n);
      days = [{ name: '', dayKind: dayKindOf(s), bars: range(Math.min(open, start), Math.min(24, Math.max(close, end))).map((hour) => ({ hour, rate, inRun: hour >= start && hour < end })) }];
    }
  }
  const max = Math.max(1, ...days.flatMap((x) => x.bars.map((b) => b.rate)));
  return { days, max, pickStart };
}
