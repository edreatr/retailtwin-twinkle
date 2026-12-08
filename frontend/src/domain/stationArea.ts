/**
 * Which area type each MRT station is in. A labelled modelling assumption: HDB town stations are neighbourhood centres,
 * the Orchard and Marina belts are the shopping belt, the CBD core and the main attractions as named. Kept apart from
 * demand.ts so the LTA station data (ltaDerive.ts) can use it without a circular import.
 */
import type { AreaType } from './types';

/** Station → area type. Stations not listed are 'general'. */
export const STATION_AREA: Record<string, AreaType> = {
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
