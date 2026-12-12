import type React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { cx } from '../components/ui';
import { Bubble, Face, SAYS } from '../components/ShopperFaces';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { SimulationResult } from '../domain/types';
import { headline, type ShopperFilter } from './insight';

const EVERYONE_COLOR = '#9aa1ad';

const more = (d: number, unit: string, digits: number, up: string, down: string) =>
  Math.abs(d) < 0.5 * 10 ** -digits ? null : `${Math.abs(d).toFixed(digits)} ${unit} ${d > 0 ? up : down}`;

/**
 * The shopper picker at the top of Results: a face per kind of shopper (and one for everyone). Every number below
 * follows the pick. One speech bubble says how the picked kind differs from the average shopper, so it adds to the
 * number cards instead of repeating them.
 */
export function ShopperPicker({ result, filter, onFilter, children }: { result: SimulationResult; filter: ShopperFilter; onFilter: (f: ShopperFilter) => void; /** Shown under the picker, in the same card (the numbers that follow the pick). */ children?: React.ReactNode }) {
  const reduceMotion = useReducedMotion();
  const all = headline(result, 'all');
  const total = Math.max(1, all.visitors.mean);
  const options: { id: ShopperFilter; label: string; color: string; n: number }[] = [
    { id: 'all', label: 'Everyone', color: EVERYONE_COLOR, n: all.visitors.mean },
    ...MISSION_ORDER.map((m) => ({ id: m as ShopperFilter, label: MISSIONS[m].label, color: MISSIONS[m].color, n: headline(result, m).visitors.mean })),
  ];
  const picked = options.find((o) => o.id === filter) ?? options[0];

  let story: string;
  if (filter === 'all') {
    const mix = options.slice(1).filter((o) => o.n > 0).sort((a, b) => b.n - a.n);
    story = `We're a mix: ${mix.map((o) => `${Math.round((o.n / total) * 100)}% ${o.label.toLowerCase()}`).join(', ')}. Pick one of us to see how that kind of shopper got on.`;
  } else if (picked.n < 0.5) {
    story = 'None of us came in this run.';
  } else {
    const h = headline(result, filter);
    const stayed = more(h.timeInStoreMin.mean - all.timeInStoreMin.mean, 'min', 1, 'longer', 'shorter');
    const walked = more(h.pathM.mean - all.pathM.mean, 'm', 0, 'further', 'less');
    const parts = [stayed && `stayed ${stayed}`, walked && `walked ${walked}`].filter(Boolean);
    story = `${SAYS[filter]} ${parts.length ? `Compared with the average shopper, I ${parts.join(' and ')}.` : 'I am close to the average shopper.'}`;
  }

  return (
    <section className="soft-panel mb-6 px-4 py-4" aria-label="Choose shoppers">
      <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Who do you want to look at?</div>
      <div className="flex flex-wrap gap-2" role="radiogroup">
        {options.map((o, i) => {
          const on = o.id === picked.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onFilter(o.id)}
              className={cx(
                'flex min-w-[104px] flex-1 flex-col items-center gap-1 rounded-2xl border-2 px-2 pb-2 pt-2.5 transition-[background-color,border-color,box-shadow]',
                on ? 'shadow-[0_6px_16px_-8px_rgba(0,0,0,0.25)]' : 'hover:brightness-[0.98]',
              )}
              style={{ background: `${o.color}${on ? '2e' : '14'}`, borderColor: on ? o.color : 'transparent' }}
            >
              <motion.div
                animate={reduceMotion || !on ? undefined : { y: [0, -4, 0] }}
                transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut', delay: i * 0.3 }}
              >
                <Face color={o.color} still={!!reduceMotion} size={44} />
              </motion.div>
              <span className="text-center text-[12.5px] font-semibold leading-tight text-ink">{o.label}</span>
              <span className="tnum text-[11px] font-medium" style={{ color: o.id === 'all' ? '#6b7280' : o.color, filter: 'brightness(0.7)' }}>{Math.round(o.n).toLocaleString()} shoppers</span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Face color={picked.color} still={!!reduceMotion} size={30} />
        <Bubble grow>{story}</Bubble>
      </div>
      {children && (
        <div className="mt-4 border-t border-line pt-4">
          <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Headline numbers · {picked.label}</div>
          {children}
        </div>
      )}
    </section>
  );
}
