import { describe, expect, it } from 'vitest';
import { createScenario, withBuiltInMix, withBuiltInTrips } from '../domain/missions';
import { deriveMission, GROCERY_TARGETS } from '../domain/model';
import type { Scenario } from '../domain/types';

const targets = (s: Scenario) => ({
  quick: deriveMission(s.model, 'quick').targets,
  considered: deriveMission(s.model, 'considered').targets,
  exploratory: deriveMission(s.model, 'exploratory').targets,
  social: deriveMission(s.model, 'social').targets,
});

describe('planned categories follow the kind of store', () => {
  it('a grocery stock-up plans more categories than a fill-in trip, and more than a considered purchase elsewhere', () => {
    const general = createScenario('normal', 1);
    const grocery = withBuiltInTrips(general, 'grocery');
    expect(targets(general)).toEqual({ quick: 1, considered: 2, exploratory: 1, social: 1 });
    expect(targets(grocery)).toEqual(GROCERY_TARGETS);
    expect(targets(grocery).considered).toBeGreaterThan(targets(grocery).quick);
    expect(grocery.model.missions.considered.targets.cite).toBe('unilever2005');
  });

  it('switching back to another store type restores the general values; the store-type sync does it with the mix', () => {
    const grocery = withBuiltInMix(createScenario('normal', 1), 'grocery');
    expect(targets(grocery)).toEqual(GROCERY_TARGETS);
    expect(targets(withBuiltInMix(grocery, 'fashion'))).toEqual({ quick: 1, considered: 2, exploratory: 1, social: 1 });
  });

  it('a value the designer set is kept', () => {
    const s = createScenario('normal', 1);
    const edited: Scenario = { ...s, model: { ...s.model, missions: { ...s.model.missions, considered: { ...s.model.missions.considered, targets: { ...s.model.missions.considered.targets, value: 3 } } } } };
    expect(withBuiltInTrips(edited, 'grocery').model.missions.considered.targets.value).toBe(3);
    // Unchanged scenarios are returned as they are.
    expect(withBuiltInTrips(s, 'fashion')).toBe(s);
  });
});
