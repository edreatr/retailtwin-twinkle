import { MISSIONS } from '../domain/missions';
import type { AgentSnapshot } from '../sim/engine';

/**
 * Shoppers drawn as mission-coloured dots, in plan metres (a child of FloorPlanPreview's SVG). Browsing shoppers get
 * a dark ring; shoppers on an unplanned stop (heading to it or browsing) get an amber ring.
 */
export function AgentLayer({ agents }: { agents: AgentSnapshot[] }) {
  // A faint line ties each companion to the person leading their group, so groups read as groups.
  const byId = new Map(agents.map((a) => [a.id, a]));
  const links = agents.filter((a) => a.party !== undefined && a.party >= 0 && a.party !== a.id && byId.has(a.party));
  return (
    <g aria-label={`${agents.length} shoppers`}>
      {links.map((a) => {
        const l = byId.get(a.party!)!;
        return <line key={`l${a.id}`} x1={l.x} y1={l.y} x2={a.x} y2={a.y} stroke={MISSIONS[a.mission].color} strokeWidth={0.06} opacity={0.55} strokeLinecap="round" />;
      })}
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
