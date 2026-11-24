import { describe, expect, it } from 'vitest';
import { buildSampleProject } from '../domain/sample';
import { buildDemand } from '../domain/demand';

describe('custom scenario AI estimate', () => {
  it('an AI mix is used as is: location, setting and day do not tilt it again', () => {
    const p = buildSampleProject();
    const ctx = { ...p.context, mrtStation: 'Orchard', siteType: 'mall' as const };
    const sc = { ...p.scenarios[0], adjustForContext: true, missionMix: { quick: 10, considered: 20, exploratory: 30, social: 40 } };
    const ai = buildDemand({ ...sc, missionMixSource: 'ai-suggested' }, ctx);
    for (const mix of Object.values(ai.mixByDay)) expect(mix).toEqual(sc.missionMix);
    const preset = buildDemand({ ...sc, missionMixSource: 'illustrative-preset' }, ctx);
    expect(Object.values(preset.mixByDay).some((m) => JSON.stringify(m) !== JSON.stringify(sc.missionMix))).toBe(true);
  });
});
