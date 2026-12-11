/** The Stopping map: stops drawn where shoppers stood, but wide, so stops spread along a fixture add up. */
import { describe, expect, it } from 'vitest';
import { createSimulation } from '../sim/engine';
import { gaussian, legendWords, STOP_HEAT } from '../analysis/ShopperMap';
import { room, roomGondolas, roomScenario, ROOM_CATS } from './simFixtures';

describe('stopping map: wide footsteps', () => {
  const gs = roomGondolas();
  const s = createSimulation({ floorPlan: room(gs), categories: ROOM_CATS, scenario: roomScenario(2, 150, 5), checkoutRate: 0 });
  s.runToEnd();
  const r = s.result();
  const { cols, rows, cell } = r.grids;
  const evenness = (sigma: number) => {
    const f = gaussian(r.grids.dwell, cols, rows, sigma);
    const at = (x: number, y: number) => f[Math.floor(y / cell) * cols + Math.floor(x / cell)];
    // Along the gondolas' south faces, from end to end: the weakest point as a share of the strongest.
    const ratios = gs.map((o) => {
      const vs = [-0.4, -0.2, 0, 0.2, 0.4].map((k) => at(o.x + k * o.width, o.y + o.depth / 2 + 0.4));
      return Math.min(...vs) / Math.max(...vs);
    });
    return ratios.reduce((a, b) => a + b, 0) / ratios.length;
  };

  it('stops spread along a gondola merge into one even area, more than with the narrow walking blur', () => {
    expect(STOP_HEAT.sigma).toBeGreaterThan(2);
    expect(evenness(STOP_HEAT.sigma)).toBeGreaterThan(evenness(1.6));
    expect(evenness(STOP_HEAT.sigma)).toBeGreaterThan(0.5);
  });

  it('the legend says stops are drawn wide and checkout queues are left out', () => {
    expect(legendWords('dwell', 0, 120, false, 0.5).darkest).toMatch(/drawn wide.*checkout queues are not included/);
  });
});
