import { MISSIONS } from '../domain/missions';
import { isEdited, missionProfile, roughTripMin } from '../domain/missionProfile';
import { CITATIONS, type CitationKey, type ModelParams, type ParamValue } from '../domain/model';
import type { MissionType } from '../domain/types';

/**
 * What a shopper mission means, in plain language: its description, then three groups of traits as a meter list
 * (a name, a bar on the parameter's full range, and the value), so missions can be compared by hovering each.
 */
/** The model values behind each row of the profile, so the row can show which studies it rests on. */
function rowParams(key: string, mission: MissionType, model: ModelParams): ParamValue[] {
  const mp = model.missions[mission];
  const g = model.global;
  switch (key) {
    case 'goal': return [mp.goal];
    case 'engagement': return [mp.engagement];
    case 'speed': return [g.baseSpeed, g.speedSpread, g.groupSlowdown];
    case 'targets': return [mp.targets];
    case 'dwell': return [g.dwellMultBase, g.dwellMultSlope];
    case 'decay': return [mp.decay];
    case 'tolerance': return [mp.tolerance];
    case 'stop': return [g.stopBase, g.stopGoalSlope];
    case 'legs': return [g.browsingLegsMax];
    default: return [];
  }
}

const STRENGTH = { strong: 'strong evidence', moderate: 'moderate evidence', weak: 'weak evidence' } as const;

export function MissionInfo({ mission, model, baselineSec }: { mission: MissionType; model: ModelParams; baselineSec?: number }) {
  const m = MISSIONS[mission];
  const sections = missionProfile(mission, model, baselineSec);
  // Number the studies in the order the rows first cite them; rows show [1], [2]… next to their value.
  const order: CitationKey[] = [];
  const citesOf = (key: string) => {
    const keys = [...new Set(rowParams(key, mission, model).map((v) => v.cite).filter((c): c is CitationKey => !!c))];
    for (const k of keys) if (!order.includes(k)) order.push(k);
    return keys.map((k) => order.indexOf(k) + 1);
  };
  const rowCites = new Map(sections.flatMap((sec) => sec.rows.map((r) => [r.key, citesOf(r.key)] as const)));
  return (
    <span className="block text-[12px] leading-snug">
      <span className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} aria-hidden />
        {m.label}
      </span>
      <span className="mb-2 block text-ink-2">{m.description}</span>
      <span className="mb-2.5 block text-mute">
        Typical planned trip: about <b className="font-semibold text-ink-2">{roughTripMin(mission, model, baselineSec).toFixed(1)} min</b> (rough), before crowds.
      </span>
      {sections.map((s) => (
        <span key={s.title} className="mb-2.5 block last:mb-0">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-faint">{s.title}</span>
          <span className="mb-1 block text-[11px] text-mute">{s.explain}</span>
          {s.rows.map((r) => (
            <span key={r.key} className="grid grid-cols-[1fr_72px_auto] items-center gap-2 py-0.5">
              <span className="text-ink-2">
                {r.label}
                {rowCites.get(r.key)?.length ? <sup className="ml-0.5 text-[9.5px] text-faint">[{rowCites.get(r.key)!.join(',')}]</sup> : null}
              </span>
              {/* meter: track is a light tint of the same hue as the fill */}
              <span className="relative block h-1.5 overflow-hidden rounded-full" style={{ background: `${m.color}2e` }} aria-hidden>
                <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(4, r.fraction * 100)}%`, background: m.color }} />
              </span>
              <span className="tnum text-right text-ink">{r.text}</span>
            </span>
          ))}
        </span>
      ))}
      <span className="mt-2 block border-t border-line pt-2 text-[11px] leading-snug">
        <span className="block font-semibold uppercase tracking-wider text-faint">Sources</span>
        {order.map((k, i) => (
          <span key={k} className="mt-0.5 block text-mute" title={CITATIONS[k].full}>
            [{i + 1}] {CITATIONS[k].short} <span className="text-faint">· {STRENGTH[CITATIONS[k].strength]}</span>
          </span>
        ))}
        <span className="mt-1 block text-faint">
          The studies back the direction of each trait (e.g. goal-driven shoppers stop less); the exact numbers are estimates until calibrated with your own observations. Rows without a number are model assumptions.
          {isEdited(mission, model) ? ' Shows this scenario’s edited values.' : ''} Full references and values are under Advanced settings.
        </span>
      </span>
    </span>
  );
}
