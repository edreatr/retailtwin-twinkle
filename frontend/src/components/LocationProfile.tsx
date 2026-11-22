import { ExternalLink } from 'lucide-react';
import { Field, Select } from './ui';
import { AREA_ORDER, AREA_PROFILES, areaForStation, areaOf, areaTiltSkipped, buildDemand, DAY_PROFILES, openingOf } from '../domain/demand';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { AreaType, Scenario, StoreContext } from '../domain/types';

const hourOptions = Array.from({ length: 25 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * Store Context: area type (detected from the MRT station, can be overridden), opening hours, and what the area
 * changes, with its justification and sources, shown against the active scenario's mix.
 */
export function LocationProfile({ ctx, scenario, onChange }: { ctx: StoreContext; scenario: Scenario; onChange: (patch: Partial<StoreContext>) => void }) {
  const detected = areaForStation(ctx.mrtStation);
  const area = areaOf(ctx);
  const p = AREA_PROFILES[area];
  const opening = openingOf(ctx);
  // Effect on the active scenario's mix, for a full weekday and a full weekend day.
  const asDay = (dayType: Scenario['dayType']) => buildDemand({ ...scenario, adjustForContext: true, dayType, duration: { kind: 'day', hours: 12 } }, ctx);
  const wk = asDay('weekday');
  const we = asDay('weekend');

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      <div className="grid grid-cols-3 gap-3">
        <Field label="Area type" hint={ctx.areaType ? 'Set manually' : `Detected from ${ctx.mrtStation ?? 'no station'}`} className="col-span-3 sm:col-span-1">
          <Select value={ctx.areaType ?? ''} onChange={(e) => onChange({ areaType: (e.target.value || null) as AreaType | null })}>
            <option value="">Auto: {AREA_PROFILES[detected].label}</option>
            {AREA_ORDER.map((a) => (
              <option key={a} value={a}>{AREA_PROFILES[a].label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Opens" className="col-span-3 sm:col-span-1">
          <Select value={opening.open} onChange={(e) => onChange({ openingHours: { open: Number(e.target.value), close: Math.max(Number(e.target.value) + 1, opening.close) } })}>
            {hourOptions.slice(0, 24).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
          </Select>
        </Field>
        <Field label="Closes" hint="Typical mall hours: 10:00–22:00" className="col-span-3 sm:col-span-1">
          <Select value={opening.close} onChange={(e) => onChange({ openingHours: { open: opening.open, close: Number(e.target.value) } })}>
            {hourOptions.filter((h) => h > opening.open).map((h) => <option key={h} value={h}>{h === 24 ? 'Midnight' : hh(h)}</option>)}
          </Select>
        </Field>
      </div>

      <details className="soft-panel-low rounded-xl px-3 py-2 text-[12px]" open>
        <summary className="cursor-pointer font-semibold text-ink-2">What “{p.label}” changes in the simulation</summary>
        <div className="mt-2 space-y-2.5">
          <p className="leading-relaxed text-ink-2">{p.justification}</p>
          {p.sources.length > 0 && (
            <ul className="space-y-0.5 text-[11px]">
              {p.sources.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">{s.label} <ExternalLink size={10} aria-hidden /></a>
                </li>
              ))}
            </ul>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
            <dt className="text-mute">Shoppers on a weekday</dt><dd className="tnum text-right">× {p.volume.weekday.toFixed(2)}</dd>
            <dt className="text-mute">Shoppers on a weekend day</dt><dd className="tnum text-right">× {p.volume.weekend.toFixed(2)}</dd>
          </dl>
          <table className="w-full text-[11.5px]">
            <thead>
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
                <th className="py-0.5 font-semibold">Mission mix ({scenario.name})</th>
                <th className="text-right font-semibold">Preset</th>
                <th className="text-right font-semibold">Weekday here</th>
                <th className="text-right font-semibold">Weekend here</th>
              </tr>
            </thead>
            <tbody className="tnum">
              {MISSION_ORDER.map((m) => (
                <tr key={m} className="border-t border-line">
                  <td className="py-0.5 font-sans"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: MISSIONS[m].color }} aria-hidden />{MISSIONS[m].label}</td>
                  <td className="text-right">{scenario.missionMix[m]}%</td>
                  <td className="text-right">{wk.mixByDay.weekday?.[m]}%</td>
                  <td className="text-right">{we.mixByDay.weekend?.[m]}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          {areaTiltSkipped(scenario) && (
            <p className="text-[11px] leading-relaxed text-ink-2">
              <b className="font-medium">Area mix tilt skipped:</b> this scenario’s mix is AI-suggested for this location already, so the area does not tilt it again. The area still sets how many shoppers come and when; the day type still tilts the mix.
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-mute">
            <b className="font-medium">Day type:</b> {DAY_PROFILES.weekday.justification} {DAY_PROFILES.weekend.justification}
          </p>
          <p className="text-[11px] text-faint">All multipliers are illustrative assumptions, not measured data. Each scenario can switch these adjustments off.</p>
        </div>
      </details>
    </div>
  );
}
