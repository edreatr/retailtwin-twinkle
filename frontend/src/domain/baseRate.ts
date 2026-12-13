/**
 * How many shoppers come into an average store an hour on a normal day, by store setting: the starting figure that
 * the area (LTA station data, demand.ts) and the hour of day then scale.
 *
 * The REFERENCE is measured: Singapore mall traffic per store (Frasers Centrepoint Trust's per-mall shopper visits ÷
 * leases) × how many stores a shopper enters per mall trip (published surveys: 1.3 to 5; the midpoint is used). Each
 * other setting starts from that reference and moves a little up or down, for reasons with public sources where they
 * exist (the size of the step is a judgement). Where data gives a minimum for a setting, it is shown as a check.
 * The client's own door counts replace all of this.
 *
 * A busy day (sale, launch, festive) is the normal figure × 1.6: ShopperTrak expected the year's busiest Saturday to be
 * 63% above an average Saturday, so 1.6 is a ceiling (UK pre-Christmas weeks rose only 4–11%). A quiet day is × ⅓, a
 * judgement (no built-in occasion uses it).
 */
import type { CrowdLevel } from './types';
import type { SiteType } from './site';
import type { RefKey } from './sources';

/** A mall's opening day, used to turn yearly visits into visits an hour (10:00–22:00). */
const MALL_HOURS_PER_DAY = 12;

/**
 * Measured mall traffic: shopper visits a year, leases (stores), net lettable area (m², Frasers Centrepoint Trust mall
 * profiles: Causeway Point 38,999 m², Hougang Mall 15,395 m²) and the MRT station each mall sits on.
 */
export const MALL_TRAFFIC = [
  { mall: 'Causeway Point', visitsPerYear: 27_300_000, stores: 225, nlaM2: 38_999, station: 'Woodlands', ref: 'fctCausewayPoint' as const },
  { mall: 'Hougang Mall', visitsPerYear: 10_900_000, stores: 92, nlaM2: 15_395, station: 'Hougang', ref: 'fctHougang' as const },
];
/** The stations of the reference malls: area volumes are measured against these, as the reference already includes them. */
export const REFERENCE_STATIONS = MALL_TRAFFIC.map((m) => m.station);
/** The average store in the reference malls: lettable area ÷ leases (about 170 m²). */
export const AVERAGE_UNIT_M2 = Math.round(MALL_TRAFFIC.reduce((s, m) => s + m.nlaM2 / m.stores, 0) / MALL_TRAFFIC.length);
/**
 * Store size: bigger stores draw more shoppers, but not in proportion (a store twice the size does not get twice the
 * people). Shoppers scale with (floor area ÷ the average unit)^0.5, kept within ×0.5 to ×3. The exponent and the
 * limits are judgements (assumptions).
 */
export const SIZE_ELASTICITY = 0.5;
export const SIZE_LIMITS = { min: 0.5, max: 3 } as const;
export function sizeFactor(floorAreaM2: number | null | undefined): number {
  if (!floorAreaM2 || !Number.isFinite(floorAreaM2) || floorAreaM2 <= 0) return 1;
  return Math.min(SIZE_LIMITS.max, Math.max(SIZE_LIMITS.min, (floorAreaM2 / AVERAGE_UNIT_M2) ** SIZE_ELASTICITY));
}
/** Stores entered per mall trip: ICSC (1.3) and the Wharton / Verde survey (5). */
export const STORES_PER_TRIP = { low: 1.3, high: 5, used: (1.3 + 5) / 2 };

const perStoreHour = (m: (typeof MALL_TRAFFIC)[number]) => m.visitsPerYear / 365 / MALL_HOURS_PER_DAY / m.stores;
/** Mall visitors per store per hour, averaged over the malls (about 27). */
export const MALL_VISITS_PER_STORE_HOUR = MALL_TRAFFIC.reduce((s, m) => s + perStoreHour(m), 0) / MALL_TRAFFIC.length;
const round5 = (x: number) => Math.max(5, Math.round(x / 5) * 5);
/** The reference: shoppers into an average mall store an hour on a normal day (about 85). */
export const MALL_REFERENCE = round5(MALL_VISITS_PER_STORE_HOUR * STORES_PER_TRIP.used);

/** Minimums from data for some settings (shown as a check, not used). */
const CHANGI = { passengersPerYear: 69_980_000, outlets: 700, hoursPerDay: 18 };
const changiFloor = (CHANGI.passengersPerYear / 365 / CHANGI.hoursPerDay / CHANGI.outlets) * STORES_PER_TRIP.used;
// SMRT network (NS, EW, CC lines): weekday exits 10:00–22:00 from LTA station data (Aug–Oct 2026), × 2 for entries.
const SMRT = { passagesPerHour: 2 * 120_000, units: 860, buyShare: 0.4, passagesPerFortnight: 20 };
const mrtFloor = (SMRT.passagesPerHour / SMRT.units) * (SMRT.buyShare / SMRT.passagesPerFortnight);
const HDB = { residents: 4_180_000 * 0.76, weeklyShare: 0.7, shops: 15_200 };
const hdbFloor = ((HDB.residents * HDB.weeklyShare) / 7 / 12 / HDB.shops) * STORES_PER_TRIP.used;

export interface SiteBase {
  /** Shoppers an hour on a normal day, before the area and the hour of day. */
  normal: number;
  /** How it was arrived at, in plain words (shown in the info tip). */
  why: string;
  /** Sources for the reference and for the direction of this setting's step. */
  sources: RefKey[];
  /** A minimum from data, as a check, when there is one. */
  floor?: string;
}

const reference = `Mall traffic is about ${Math.round(MALL_VISITS_PER_STORE_HOUR)} visitors per store an hour (Causeway Point and Hougang Mall: yearly visits ÷ stores ÷ 12 opening hours a day), and a shopper enters ${STORES_PER_TRIP.low} to ${STORES_PER_TRIP.high} stores a trip (midpoint ${STORES_PER_TRIP.used.toFixed(2)}): about ${MALL_REFERENCE} an hour for an average mall store.`;
const MALL_REFS: RefKey[] = ['fctCausewayPoint', 'fctHougang', 'icscStores', 'verdeStores'];

export const SITE_BASE: Record<SiteType, SiteBase> = {
  mall: { normal: MALL_REFERENCE, why: reference, sources: MALL_REFS },
  attraction: {
    normal: MALL_REFERENCE + 5,
    why: `${reference} Slightly more at a tourist attraction or airport: visitors have time to spare and buy on impulse.`,
    sources: [...MALL_REFS, 'crawford2003', 'omar2001', 'changi2025'],
    floor: `Changi alone: about 70 million passengers a year across about 700 outlets gives at least ${Math.round(changiFloor)} an hour per outlet, before counting Jewel's visitors who are not flying.`,
  },
  mrt: {
    normal: MALL_REFERENCE - 5,
    why: `${reference} Slightly fewer in an MRT station: far more people pass, but commuters are in a hurry and stop less.`,
    sources: [...MALL_REFS, 'iyer1989', 'networkRail', 'smrt2017'],
    floor: `Data gives at least ${Math.round(mrtFloor)} an hour: about ${(SMRT.passagesPerHour / 1000).toFixed(0)},000 people pass through SMRT's stations an hour (LTA) across ${SMRT.units} shop units, and 40% of rail passengers buy something in a station at least once a fortnight (Network Rail, UK).`,
  },
  neighbourhood: {
    normal: MALL_REFERENCE - 5,
    why: `${reference} Slightly fewer in a neighbourhood centre: it serves the homes within about 400 m, a much smaller catchment than a mall, for quick everyday errands.`,
    sources: [...MALL_REFS, 'nusNC', 'hdbShops2022', 'hdbKeyStats'],
    floor: `Data gives at least ${Math.round(hdbFloor)} an hour: about ${(HDB.residents / 1e6).toFixed(1)} million HDB residents, 7 in 10 visiting heartland shops at least weekly, across about 15,200 shops.`,
  },
  office: {
    normal: MALL_REFERENCE - 10,
    why: `${reference} Fewer in an office building: trade comes from the people working there, mostly on weekdays and in short breaks (only a third of office workers take a full lunch hour).`,
    sources: [...MALL_REFS, 'iyer1989', 'deliverooLunch'],
  },
  street: {
    normal: MALL_REFERENCE,
    why: `${reference} The same for a street front or shophouse: shoppers judge shopping streets and malls alike (Teller 2008, almost 1,000 shoppers).`,
    sources: [...MALL_REFS, 'teller2008'],
  },
  other: { normal: MALL_REFERENCE, why: reference, sources: MALL_REFS },
};

/** Busy and quiet days relative to a normal day (see above). */
export const CROWD_RATIO: Record<'low' | 'moderate' | 'high', number> = { low: 1 / 3, moderate: 1, high: 1.6 };
/** Sources for the busy-day ratio. */
export const BUSY_SOURCES: RefKey[] = ['shopperTrak'];

/** The starting shoppers an hour for a crowd level in this setting. Custom has none (its number is the designer's). */
export function crowdArrivals(level: Exclude<CrowdLevel, 'custom'>, site: SiteType | null | undefined): number {
  return round5(SITE_BASE[site ?? 'other'].normal * CROWD_RATIO[level]);
}
