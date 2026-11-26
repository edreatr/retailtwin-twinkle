import { Check } from 'lucide-react';
import { MISSIONS } from '../domain/missions';
import type { Category, MissionType } from '../domain/types';
import type { AgentSnapshot } from '../sim/engine';

/** How each kind of shopper behaves, in plain words (the engine's mission logic, without numbers). */
const HOW: Record<MissionType, string> = {
  quick: 'Here for one thing: walks briskly, rarely stops on the way and is quick at the shelf.',
  considered: 'Here to choose carefully: heads for what they came for and takes time comparing.',
  exploratory: 'Browsing with no fixed plan: wanders and stops when something catches the eye.',
  social: 'Out for the experience: unhurried, stops often and lingers.',
};

const minutes = (sec: number) => (sec < 60 ? 'under a minute' : `${Math.round(sec / 60)} min`);

/** Who the followed shopper is and what they are doing, from the engine's snapshot. */
export function FollowCard({ a, cats }: { a: AgentSnapshot; cats: readonly Category[] }) {
  const name = (ci: number) => cats[ci]?.name ?? 'a zone';
  const others = (a.partySize ?? 1) - 1;
  const company = others <= 0 ? 'alone' : others === 1 ? 'with 1 other' : `with ${others} others`;
  const plan = a.plan ?? [];
  const left = new Set(a.planLeft ?? []);
  const now =
    a.status === 'exiting' ? 'on the way out'
      : a.status === 'browsing' ? `${a.impulse ? 'stopped on impulse at' : 'browsing'} ${name(a.at ?? -1)}`
        : a.target >= 0 ? `heading to ${name(a.target)}`
          : 'walking around';
  return (
    <span className="block min-w-0 text-ink-2">
      <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[a.mission].color }} />
        Shopper #{a.id} · {MISSIONS[a.mission].label} · {company}
      </span>
      <span className="mt-0.5 block text-[11.5px] text-mute">{HOW[a.mission]}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px]">
        <span className="text-mute">Came for:</span>
        {plan.length ? plan.map((ci, i) => (
          <span key={ci} className="inline-flex items-center gap-0.5">
            {!left.has(ci) && <Check size={11} className="text-ok" aria-label="visited" />}
            {name(ci)}{i < plan.length - 1 ? ',' : ''}
          </span>
        )) : <span>just browsing</span>}
      </span>
      <span className="mt-0.5 block text-[11.5px]">
        <span className="text-mute">Now:</span> {now}
        <span className="text-mute"> · {a.stops ?? 0} stop{a.stops === 1 ? '' : 's'}{a.unplannedStops ? ` (${a.unplannedStops} unplanned)` : ''} · {minutes(a.inStoreSec ?? 0)} in store</span>
      </span>
    </span>
  );
}
