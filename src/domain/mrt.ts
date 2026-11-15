/**
 * Partial list of Singapore MRT stations (names only, grouped by line/area) for the searchable selector.
 * No demographic or footfall data is attached to any station: shopper-profile influence from location must be
 * supplied by the user's own data or labelled as a modelling assumption.
 */
export const MRT_STATIONS: { name: string; lines: string }[] = [
  { name: 'Orchard', lines: 'NS' }, { name: 'Somerset', lines: 'NS' }, { name: 'Dhoby Ghaut', lines: 'NS/NE/CC' },
  { name: 'City Hall', lines: 'NS/EW' }, { name: 'Raffles Place', lines: 'NS/EW' }, { name: 'Marina Bay', lines: 'NS/CC/TE' },
  { name: 'Bishan', lines: 'NS/CC' }, { name: 'Ang Mo Kio', lines: 'NS' }, { name: 'Toa Payoh', lines: 'NS' },
  { name: 'Novena', lines: 'NS' }, { name: 'Newton', lines: 'NS/DT' }, { name: 'Woodlands', lines: 'NS/TE' },
  { name: 'Yishun', lines: 'NS' }, { name: 'Jurong East', lines: 'NS/EW' }, { name: 'Clementi', lines: 'EW' },
  { name: 'Buona Vista', lines: 'EW/CC' }, { name: 'Queenstown', lines: 'EW' }, { name: 'Tiong Bahru', lines: 'EW' },
  { name: 'Outram Park', lines: 'EW/NE/TE' }, { name: 'Tanjong Pagar', lines: 'EW' }, { name: 'Bugis', lines: 'EW/DT' },
  { name: 'Lavender', lines: 'EW' }, { name: 'Kallang', lines: 'EW' }, { name: 'Paya Lebar', lines: 'EW/CC' },
  { name: 'Eunos', lines: 'EW' }, { name: 'Bedok', lines: 'EW' }, { name: 'Tampines', lines: 'EW/DT' },
  { name: 'Pasir Ris', lines: 'EW' }, { name: 'Changi Airport', lines: 'EW' }, { name: 'Boon Lay', lines: 'EW' },
  { name: 'HarbourFront', lines: 'NE/CC' }, { name: 'Chinatown', lines: 'NE/DT' }, { name: 'Clarke Quay', lines: 'NE' },
  { name: 'Little India', lines: 'NE/DT' }, { name: 'Serangoon', lines: 'NE/CC' }, { name: 'Hougang', lines: 'NE' },
  { name: 'Sengkang', lines: 'NE' }, { name: 'Punggol', lines: 'NE' }, { name: 'Botanic Gardens', lines: 'CC/DT' },
  { name: 'Stevens', lines: 'DT/TE' }, { name: 'Promenade', lines: 'CC/DT' }, { name: 'Bayfront', lines: 'CC/DT' },
  { name: 'Downtown', lines: 'DT' }, { name: 'Telok Ayer', lines: 'DT' }, { name: 'Jalan Besar', lines: 'DT' },
  { name: 'Bukit Panjang', lines: 'DT' }, { name: 'Beauty World', lines: 'DT' }, { name: 'Holland Village', lines: 'CC' },
  { name: 'one-north', lines: 'CC' }, { name: 'Lorong Chuan', lines: 'CC' },
  { name: 'Kembangan', lines: 'EW' }, { name: 'Bukit Gombak', lines: 'NS' }, { name: 'Marsiling', lines: 'NS' },
];
