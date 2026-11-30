import { AlertTriangle, ArrowRight, Ban, CheckCircle2, ChevronDown, EyeOff, Lightbulb, Map as MapIcon, Scale, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../components/ui';
import type { DesignNote } from './analysis';

/** How each kind of suggestion looks: an icon, a colour and a short plain label. */
function kindOf(id: string): { label: string; icon: ReactNode; tint: string } {
  if (id.startsWith('crowd-')) return { label: 'Too crowded', icon: <Users size={16} aria-hidden />, tint: 'bg-warn-soft text-warn' };
  if (id === 'hotspot') return { label: 'Busiest spot', icon: <Users size={16} aria-hidden />, tint: 'bg-warn-soft text-warn' };
  if (id.startsWith('cold-')) return { label: 'Hard to find', icon: <EyeOff size={16} aria-hidden />, tint: 'bg-accent-soft text-accent-ink' };
  if (id.startsWith('gap-')) return { label: 'Placement vs demand', icon: <Scale size={16} aria-hidden />, tint: 'bg-accent-soft text-accent-ink' };
  if (id === 'unreachable') return { label: "Can't be reached", icon: <Ban size={16} aria-hidden />, tint: 'bg-bad-soft text-bad' };
  return { label: 'Check the layout', icon: <AlertTriangle size={16} aria-hidden />, tint: 'bg-bad-soft text-bad' };
}

/**
 * The main outcome of the analysis: concrete changes to try in the next layout, one card each, most urgent first.
 * Each card says what to change, what the simulation saw, and links to the map. These are meant to feed the next
 * step (making a new layout), so each stays tied to a fixture, zone or map layer.
 */
export function WhatToChange({ notes, attractivenessOn, onShow }: { notes: DesignNote[]; attractivenessOn: boolean; onShow: (note: DesignNote) => void }) {
  return (
    <section className="soft-panel px-5 py-5" aria-labelledby="what-to-change">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="what-to-change" className="flex items-center gap-2 text-[17px] font-semibold text-ink">
            <Lightbulb size={18} className="text-accent" aria-hidden /> What to change
            {notes.length > 0 && <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-white">{notes.length}</span>}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-mute">Ideas for your next layout, most urgent first. Each one is something the simulation shows clearly on every repeat.</p>
        </div>
        <button
          type="button"
          disabled
          title="Coming soon: the next tab will turn these ideas into a new layout"
          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-[12.5px] font-semibold text-white opacity-40"
        >
          Make a new layout from these <ArrowRight size={14} aria-hidden />
        </button>
      </div>

      {notes.length ? (
        <ol className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {notes.map((o, i) => {
            const k = kindOf(o.id);
            return (
              <li key={o.id} className="soft-panel-low flex flex-col px-4 py-3.5">
                <div className="mb-2 flex items-center gap-2">
                  <span className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-full', k.tint)}>{k.icon}</span>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-faint">{i + 1} · {k.label}</span>
                </div>
                <div className="text-[13.5px] font-semibold leading-snug text-ink">{o.finding}</div>
                {o.change && <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2"><b className="text-ink">Try:</b> {o.change}</p>}
                <details className="group mt-2">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11.5px] text-mute hover:text-ink-2 [&::-webkit-details-marker]:hidden">
                    <ChevronDown size={12} className="transition-transform group-open:rotate-180" aria-hidden /> Why?
                  </summary>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-mute">{o.evidence}</p>
                </details>
                <div className="mt-auto pt-3">
                  <button type="button" onClick={() => onShow(o)} className="inline-flex items-center gap-1.5 rounded-full bg-sunken px-3 py-1 text-[12px] font-medium text-ink-2 hover:bg-sunken/70">
                    <MapIcon size={12} aria-hidden /> Show on map
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="flex items-center gap-3 rounded-xl bg-ok-soft px-4 py-3 text-[13px] text-ink-2">
          <CheckCircle2 size={18} className="shrink-0 text-ok" aria-hidden />
          Nothing stands out: no crowding, no hidden fixtures, and stops follow demand on every repeat.
        </div>
      )}
      <p className="mt-3 text-[10.5px] leading-relaxed text-faint">
        The model covers routes, distance and crowding{attractivenessOn ? ' and the fixture attractiveness you entered' : ', not displays or products'}, so these are ideas to test with a new run, not guarantees.
      </p>
    </section>
  );
}
