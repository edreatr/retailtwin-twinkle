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
export function ShopperPicker({ result, filter, onFilter }: { result: SimulationResult; filter: ShopperFilter; onFilter: (f: ShopperFilter) => void }) {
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
    <section className="soft-panel mb-4 px-4 py-4" aria-label="Choose shoppers">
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
                'flex min-w-[104px] flex-1 flex-col items-center gap-1 rounded-2xl px-2 pb-2 pt-2.5 transition-[background-color,opacity] hover:bg-sunken/50',
                on ? 'bg-sunken/80 ring-1 ring-line' : 'opacity-60 hover:opacity-100',
              )}
            >
              <motion.div
                animate={reduceMotion || !on ? undefined : { y: [0, -4, 0] }}
                transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut', delay: i * 0.3 }}
              >
                <Face color={o.color} still={!!reduceMotion} size={44} />
              </motion.div>
              <span className="text-center text-[12.5px] font-semibold leading-tight text-ink">{o.label}</span>
              <span className="tnum text-[11px] text-mute">{Math.round(o.n).toLocaleString()} shoppers</span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Face color={picked.color} still={!!reduceMotion} size={30} />
        <Bubble grow>{story}</Bubble>
      </div>
    </section>
  );
}
