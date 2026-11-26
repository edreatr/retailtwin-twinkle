import { describe, expect, it } from 'vitest';
import { areaForStation } from '../domain/demand';
import { MRT_STATIONS, searchStations } from '../domain/mrt';

describe('MRT station list', () => {
  it('finds stations by the start of each word', () => {
    expect(searchStations('tamp west')[0].name).toBe('Tampines West');
    expect(searchStations('ang mo')[0].name).toBe('Ang Mo Kio');
    expect(searchStations('orch').map((s) => s.name)).toEqual(['Orchard', 'Orchard Boulevard']);
  });

  it('lists each station once, with every line it is on', () => {
    expect(new Set(MRT_STATIONS.map((s) => s.name)).size).toBe(MRT_STATIONS.length);
    expect(MRT_STATIONS.find((s) => s.name === 'Dhoby Ghaut')!.lines).toBe('NS/NE/CC');
    expect(MRT_STATIONS.find((s) => s.name === 'Keppel')).toBeTruthy(); // Circle Line Stage 6
    expect(MRT_STATIONS.find((s) => s.name === 'Bedok South')!.opens).toBe('26 Dec 2026');
  });

  it('maps new HDB-town stations to a neighbourhood centre', () => {
    expect(areaForStation('Tampines West')).toBe('heartland');
    expect(areaForStation('Novena')).toBe('general');
  });
});
