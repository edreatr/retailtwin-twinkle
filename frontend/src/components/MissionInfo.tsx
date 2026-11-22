import { MISSIONS } from '../domain/missions';
import { isEdited, missionProfile, roughTripMin } from '../domain/missionProfile';
import type { ModelParams } from '../domain/model';
import type { MissionType } from '../domain/types';

/**
 * What a shopper mission means, in plain language: its description, then three groups of traits as a meter list
 * (a name, a bar on the parameter's full range, and the value), so missions can be compared by hovering each.
 */
export function MissionInfo({ mission, model, baselineSec }: { mission: MissionType; model: ModelParams; baselineSec?: number }) {
  const m = MISSIONS[mission];
  const sections = missionProfile(mission, model, baselineSec);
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
              <span className="text-ink-2">{r.label}</span>
              {/* meter: track is a light tint of the same hue as the fill */}
              <span className="relative block h-1.5 overflow-hidden rounded-full" style={{ background: `${m.color}2e` }} aria-hidden>
                <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(4, r.fraction * 100)}%`, background: m.color }} />
              </span>
              <span className="tnum text-right text-ink">{r.text}</span>
            </span>
          ))}
        </span>
      ))}
      <span className="mt-2 block border-t border-line pt-2 text-[11px] text-faint">
        {isEdited(mission, model) ? 'Shows this scenario’s edited values. ' : ''}Values are assumptions until calibrated (see the status badges). Change them under Model and run settings → Behavioural model.
      </span>
    </span>
  );
}
