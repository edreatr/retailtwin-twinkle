import { describe, expect, it } from 'vitest';
import type { Material, MeshStandardMaterial } from 'three';
import { GONDOLA_FINISH, GONDOLA_RAIL, GONDOLA_TINT, tintToward, type GondolaFinish } from '../domain/gondola';
import { GondolaModel, gondolaMaterials } from '../editor/GondolaModel';

const hex = (m: Material) => '#' + (m as MeshStandardMaterial).color.getHexString();
const FINISHES: GondolaFinish[] = ['light', 'mid', 'graphite'];
const L = { width: 2.4, depth: 0.9, height: 1.5 };

/** The four meshes' materials, in render order: body, shelf, rail, product. */
function meshMats(props: Parameters<typeof GondolaModel>[0]) {
  type El = { props: { children: { props: { material: Material } }[] } };
  return (GondolaModel(props) as unknown as El).props.children.map((c) => c.props.material);
}

describe('zone-tinted gondola (T9, R8 G1–G4)', () => {
  it('G1: in a #c0392b zone, body, shelves and base take the finish ratio toward white; products keep the full colour', () => {
    for (const f of FINISHES) {
      const want = tintToward('#c0392b', '#ffffff', GONDOLA_TINT[f]);
      const [body, shelf, rail, product] = meshMats({ o: { ...L, finish: f }, productColor: '#c0392b', tint: '#c0392b' });
      expect(hex(body)).toBe(want);
      expect(hex(shelf)).toBe(want);
      expect(hex(rail)).toBe(GONDOLA_RAIL);
      expect(hex(product)).toBe('#c0392b');
    }
  });
  it('G2: without a tint the round-7 finish greys are used, unchanged', () => {
    for (const f of FINISHES) {
      const [body, shelf] = meshMats({ o: { ...L, finish: f }, productColor: '#c4c9d1' });
      expect(hex(body)).toBe(GONDOLA_FINISH[f].body);
      expect(hex(shelf)).toBe(GONDOLA_FINISH[f].shelf);
      expect(gondolaMaterials(f)).toBe(gondolaMaterials(f, undefined));
    }
  });
  it('G4: materials are cached per (finish, tint), still 4 meshes, and the shared greys are never mutated', () => {
    const grey = hex(gondolaMaterials('light').body);
    const a = gondolaMaterials('light', '#2e86c1');
    expect(gondolaMaterials('light', '#2e86c1')).toBe(a);
    expect(gondolaMaterials('mid', '#2e86c1')).not.toBe(a);
    expect(gondolaMaterials('light', '#27ae60')).not.toBe(a);
    expect(a.rail).toBe(gondolaMaterials('light').rail);
    expect(hex(gondolaMaterials('light').body)).toBe(grey);
    expect(meshMats({ o: { ...L, finish: 'light' }, productColor: '#2e86c1', tint: '#2e86c1' })).toHaveLength(4);
  });
  it('G3: a new zone colour gives the new tint on the next render (no stored state)', () => {
    const o = { ...L, finish: 'mid' as const };
    expect(hex(meshMats({ o, productColor: '#c0392b', tint: '#c0392b' })[0])).toBe(tintToward('#c0392b', '#ffffff', 0.45));
    expect(hex(meshMats({ o, productColor: '#27ae60', tint: '#27ae60' })[0])).toBe(tintToward('#27ae60', '#ffffff', 0.45));
  });
});
