/**
 * Singapore MRT stations in service (names only), for the searchable selector. Lines as of November 2026:
 * North–South, East–West (with the Changi Airport branch), North East (to Punggol Coast), Circle (including Stage 6:
 * Keppel, Cantonment and Prince Edward Road, opened 12 July 2026), Downtown (including Hume) and Thomson–East Coast
 * (Stages 1–4). Stations opening on 26 December 2026 (TEL Stage 5 and the DTL Stage 3 extension) are listed with
 * `opens`. LRT stations and lines still under construction (Jurong Region, Cross Island) are not listed.
 *
 * No demographic or footfall data is attached to any station: the district a station maps to (demand.ts) is a
 * labelled modelling assumption.
 */

const LINES: Record<string, string[]> = {
  NS: [
    'Jurong East', 'Bukit Batok', 'Bukit Gombak', 'Choa Chu Kang', 'Yew Tee', 'Kranji', 'Marsiling', 'Woodlands', 'Admiralty', 'Sembawang',
    'Canberra', 'Yishun', 'Khatib', 'Yio Chu Kang', 'Ang Mo Kio', 'Bishan', 'Braddell', 'Toa Payoh', 'Novena', 'Newton', 'Orchard', 'Somerset',
    'Dhoby Ghaut', 'City Hall', 'Raffles Place', 'Marina Bay', 'Marina South Pier',
  ],
  EW: [
    'Pasir Ris', 'Tampines', 'Simei', 'Tanah Merah', 'Bedok', 'Kembangan', 'Eunos', 'Paya Lebar', 'Aljunied', 'Kallang', 'Lavender', 'Bugis',
    'City Hall', 'Raffles Place', 'Tanjong Pagar', 'Outram Park', 'Tiong Bahru', 'Redhill', 'Queenstown', 'Commonwealth', 'Buona Vista', 'Dover',
    'Clementi', 'Jurong East', 'Chinese Garden', 'Lakeside', 'Boon Lay', 'Pioneer', 'Joo Koon', 'Gul Circle', 'Tuas Crescent', 'Tuas West Road',
    'Tuas Link', 'Expo', 'Changi Airport',
  ],
  NE: [
    'HarbourFront', 'Outram Park', 'Chinatown', 'Clarke Quay', 'Dhoby Ghaut', 'Little India', 'Farrer Park', 'Boon Keng', 'Potong Pasir',
    'Woodleigh', 'Serangoon', 'Kovan', 'Hougang', 'Buangkok', 'Sengkang', 'Punggol', 'Punggol Coast',
  ],
  CC: [
    'Dhoby Ghaut', 'Bras Basah', 'Esplanade', 'Promenade', 'Nicoll Highway', 'Stadium', 'Mountbatten', 'Dakota', 'Paya Lebar', 'MacPherson',
    'Tai Seng', 'Bartley', 'Serangoon', 'Lorong Chuan', 'Bishan', 'Marymount', 'Caldecott', 'Botanic Gardens', 'Farrer Road', 'Holland Village',
    'Buona Vista', 'one-north', 'Kent Ridge', 'Haw Par Villa', 'Pasir Panjang', 'Labrador Park', 'Telok Blangah', 'HarbourFront', 'Keppel',
    'Cantonment', 'Prince Edward Road', 'Marina Bay', 'Bayfront',
  ],
  DT: [
    'Bukit Panjang', 'Cashew', 'Hillview', 'Hume', 'Beauty World', 'King Albert Park', 'Sixth Avenue', 'Tan Kah Kee', 'Botanic Gardens', 'Stevens',
    'Newton', 'Little India', 'Rochor', 'Bugis', 'Promenade', 'Bayfront', 'Downtown', 'Telok Ayer', 'Chinatown', 'Fort Canning', 'Bencoolen',
    'Jalan Besar', 'Bendemeer', 'Geylang Bahru', 'Mattar', 'MacPherson', 'Ubi', 'Kaki Bukit', 'Bedok North', 'Bedok Reservoir', 'Tampines West',
    'Tampines', 'Tampines East', 'Upper Changi', 'Expo', 'Xilin', 'Sungei Bedok',
  ],
  TE: [
    'Woodlands North', 'Woodlands', 'Woodlands South', 'Springleaf', 'Lentor', 'Mayflower', 'Bright Hill', 'Upper Thomson', 'Caldecott', 'Stevens',
    'Napier', 'Orchard Boulevard', 'Orchard', 'Great World', 'Havelock', 'Outram Park', 'Maxwell', 'Shenton Way', 'Marina Bay', 'Gardens by the Bay',
    'Tanjong Rhu', 'Katong Park', 'Tanjong Katong', 'Marine Parade', 'Marine Terrace', 'Siglap', 'Bayshore', 'Bedok South', 'Sungei Bedok',
  ],
};

/** Station numbers skipped on each line (stations reserved but not built or not yet open), e.g. no NS6 or CC18. */
const NUMBER_GAPS: Record<string, number[]> = { NS: [6], NE: [2], CC: [18], TE: [10, 21] };

/**
 * Station code → name, e.g. NS22 → Orchard, CG2 → Changi Airport. Numbered in line order above, skipping NUMBER_GAPS;
 * the Changi Airport branch (Expo, Changi Airport) is CG1–CG2. Used to read LTA station data, whose codes look like
 * "NS24/NE6/CC1" for an interchange.
 */
export const STATION_CODES: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [line, names] of Object.entries(LINES)) {
    let n = 0;
    for (const name of names) {
      if (line === 'EW' && name === 'Expo') { out.CG1 = name; continue; }
      if (line === 'EW' && name === 'Changi Airport') { out.CG2 = name; continue; }
      do n++; while (NUMBER_GAPS[line]?.includes(n));
      out[`${line}${n}`] = name;
    }
  }
  return out;
})();

/** Stations not yet in passenger service, with their announced opening date. */
const OPENS: Record<string, string> = { Xilin: '26 Dec 2026', 'Sungei Bedok': '26 Dec 2026', 'Bedok South': '26 Dec 2026' };

/**
 * Line colours as used on Singapore MRT signage and maps. The Changi Airport branch (CG) is signed in East–West green.
 */
export const LINE_COLORS: Record<string, { bg: string; fg: string; name: string }> = {
  NS: { bg: '#D42E12', fg: '#ffffff', name: 'North–South Line' },
  EW: { bg: '#009645', fg: '#ffffff', name: 'East–West Line' },
  CG: { bg: '#009645', fg: '#ffffff', name: 'East–West Line (Changi Airport branch)' },
  NE: { bg: '#9900AA', fg: '#ffffff', name: 'North East Line' },
  CC: { bg: '#FA9E0D', fg: '#ffffff', name: 'Circle Line' },
  DT: { bg: '#005EC4', fg: '#ffffff', name: 'Downtown Line' },
  TE: { bg: '#9D5B25', fg: '#ffffff', name: 'Thomson–East Coast Line' },
};

/** The line prefix of a station code: NS22 → NS. */
export const lineOf = (code: string) => code.replace(/\d+$/, '');

const CODES_BY_NAME: Map<string, string[]> = (() => {
  const out = new Map<string, string[]>();
  for (const [code, name] of Object.entries(STATION_CODES)) out.set(name, [...(out.get(name) ?? []), code]);
  return out;
})();

export interface MrtStation {
  name: string;
  /** Line codes, e.g. "NS/EW". */
  lines: string;
  /** Station codes in line order, e.g. ["NS22", "TE14"]. */
  codes: string[];
  /** Opening date for a station not yet in service. */
  opens?: string;
}

export const MRT_STATIONS: MrtStation[] = (() => {
  const lines = new Map<string, string[]>();
  for (const [code, names] of Object.entries(LINES)) for (const n of names) lines.set(n, [...(lines.get(n) ?? []), code]);
  return [...lines.entries()]
    .map(([name, codes]) => ({ name, lines: codes.join('/'), codes: CODES_BY_NAME.get(name) ?? [], ...(OPENS[name] && { opens: OPENS[name] }) }))
    .sort((a, b) => a.name.localeCompare(b.name));
})();

/**
 * Stations matching a search, best first. Each word typed must start a word of the name, so "tamp west" finds
 * Tampines West and "ang mo" finds Ang Mo Kio; names starting with the query come first.
 */
export function searchStations(query: string): MrtStation[] {
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (!words.length) return MRT_STATIONS;
  const q = query.trim().toLowerCase();
  return MRT_STATIONS.filter((s) => {
    const parts = s.name.toLowerCase().split(/[\s-]+/);
    return words.every((w) => parts.some((p) => p.startsWith(w))) || s.name.toLowerCase().includes(q);
  }).sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)));
}
