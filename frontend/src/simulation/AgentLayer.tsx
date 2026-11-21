import { MISSIONS } from '../domain/missions';
import type { AgentSnapshot } from '../sim/engine';

/**
 * Shoppers drawn as mission-coloured dots, in plan metres (a child of FloorPlanPreview's SVG). Browsing shoppers get
 * a dark ring; shoppers on an unplanned stop (heading to it or browsing) get an amber ring.
 */
export function AgentLayer({ agents }: { agents: AgentSnapshot[] }) {
  return (
    <g aria-label={`${agents.length} shoppers`}>
      {agents.map((a) => (
        <circle
          key={a.id}
          cx={a.x}
          cy={a.y}
          r={0.24}
          fill={MISSIONS[a.mission].color}
          stroke={a.impulse ? '#e0a23a' : a.status === 'browsing' ? '#1d2129' : '#ffffff'}
          strokeWidth={a.impulse || a.status === 'browsing' ? 0.07 : 0.05}
          opacity={a.status === 'exiting' ? 0.6 : 0.95}
        />
      ))}
    </g>
  );
}
