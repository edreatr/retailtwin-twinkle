import { describe, expect, it } from 'vitest';
import { buildSampleProject } from '../domain/sample';
import { StepClock } from '../sim/clock';
import { createSimulation, DT, type AgentSnapshot } from '../sim/engine';
import { byId, formatSimClock, interpolateAgents } from '../simulation/interpolate';

const agent = (id: number, x: number, y: number): AgentSnapshot => ({ id, mission: 'quick', x, y, status: 'moving', target: 0, impulse: false, timedOut: false });

describe('smooth playback', () => {
  it('draws shoppers part-way between the last two engine steps', () => {
    const prev = byId([agent(1, 0, 0), agent(2, 5, 5)]);
    const curr = [agent(1, 1, 2), agent(3, 9, 9)]; // 2 left, 3 just arrived
    const mid = interpolateAgents(prev, curr, 0.25);
    expect(mid.map((a) => [a.id, a.x, a.y])).toEqual([[1, 0.25, 0.5], [3, 9, 9]]);
    expect(interpolateAgents(prev, curr, 1)).toBe(curr);
    expect(interpolateAgents(prev, curr, 0)[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('the clock reports how far it is into the next step, so 1× gets ~30 distinct positions per second at 60 fps', () => {
    const c = new StepClock();
    const fractions: number[] = [];
    let steps = 0;
    for (let i = 0; i < 60; i++) {
      steps += c.advance(1000 / 60, 1);
      fractions.push(c.fraction());
    }
    expect(steps).toBe(1 / DT); // 2 engine steps per real second at 1×
    expect(new Set(fractions.map((f) => f.toFixed(3))).size).toBeGreaterThanOrEqual(25);
    expect(fractions.every((f) => f >= 0 && f <= 1)).toBe(true);
  });

  it('interpolated motion between steps never jumps further than one step of walking', () => {
    const p = buildSampleProject();
    const sim = createSimulation({ floorPlan: p.floorPlan, categories: p.context.categories, scenario: { ...p.scenarios[0], duration: { kind: 'custom', hours: 0.25 } } });
    const c = new StepClock();
    let prev = byId(sim.snapshot());
    let curr = sim.snapshot();
    let last = new Map<number, AgentSnapshot>();
    let maxJump = 0;
    for (let f = 0; f < 60 * 120 && !sim.done; f++) {
      const steps = c.advance(1000 / 60, 10);
      if (steps) {
        if (steps > 1) sim.step(steps - 1);
        prev = byId(sim.snapshot());
        sim.step(1);
        curr = sim.snapshot();
      }
      const drawn = interpolateAgents(prev, curr, c.fraction());
      for (const a of drawn) {
        const q = last.get(a.id);
        if (q) maxJump = Math.max(maxJump, Math.hypot(a.x - q.x, a.y - q.y));
      }
      last = byId(drawn);
    }
    // At 10× and 60 fps a frame is 1/6 s of simulated time: well under one 0.5 s step of walking (~1 m at most).
    expect(maxJump).toBeLessThan(1);
  });

  it('formats the simulated clock as h:mm:ss', () => {
    expect(formatSimClock(0)).toBe('0:00:00');
    expect(formatSimClock(3725.9)).toBe('1:02:05');
    expect(formatSimClock(12 * 3600)).toBe('12:00:00');
  });
});
