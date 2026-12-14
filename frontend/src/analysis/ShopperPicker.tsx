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

/** "Considered Purchase" → "Considered purchase". */
const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/**
 * The shopper picker at the top of Results: a face per kind of shopper (and one for everyone). Every number below
 * follows the pick. One speech bubble says how the picked kind differs from the average shopper, and for everyone,
 * the mix as one bar.
 */
export function ShopperPicker({ result, filter, onFilter, children }: { result: SimulationResult; filter: ShopperFilter; onFilter: (f: ShopperFilter) => void; /** Shown under the picker, in the same card (the numbers that follow the pick). */ children?: React.ReactNode }) {
  const reduceMotion = useReducedMotion();
  const all = headline(result, 'all');
  const total = Math.max(1, all.visitors.mean);
  const options: { id: ShopperFilter; label: string; color: string; n: number }[] = [
    { id: 'all', label: 'Everyone', color: EVERYONE_COLOR, n: all.visitors.mean },
    ...MISSION_ORDER.map((m) => ({ id: m as ShopperFilter, label: sentence(MISSIONS[m].label), color: MISSIONS[m].color, n: headline(result, m).visitors.mean })),
  ];
  const picked = options.find((o) => o.id === filter) ?? options[0];
  const mix = options.slice(1).filter((o) => o.n > 0).sort((a, b) => b.n - a.n);

  let story: string;
  if (filter === 'all') {
    story = `We’re a mix of ${mix.length === 1 ? 'one kind' : `${['', 'one', 'two', 'three', 'four', 'five'][mix.length] ?? mix.length} kinds`} of shopper. Pick one of us to see how we got on.`;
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
    <section className="rs-who" aria-label="Choose shoppers">
      <h2 className="rs-h2">Who do you want to look at?</h2>
      <div className="rs-pick" role="radiogroup">
        {options.map((o, i) => {
          const on = o.id === picked.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onFilter(o.id)}
              className={cx('rs-opt', on && 'is-on')}
              style={{ '--c': o.color } as React.CSSProperties}
            >
              <motion.span
                className="shrink-0"
                animate={reduceMotion || !on ? undefined : { y: [0, -3, 0] }}
                transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut', delay: i * 0.3 }}
              >
                <Face color={o.color} still={!!reduceMotion} size={36} />
              </motion.span>
              <span className="min-w-0 text-left">
                <b>{o.label}</b>
                <small className="tnum">{Math.round(o.n).toLocaleString()} shoppers</small>
              </span>
            </button>
          );
        })}
      </div>
      <div className="rs-inner">
        <div className="flex items-center gap-3">
          <Face color={picked.color} still={!!reduceMotion} size={32} />
          <Bubble grow>{story}</Bubble>
        </div>
        {filter === 'all' && mix.length > 0 && (
          <div className="rs-mix">
            <div className="rs-mix-bar" aria-hidden>
              {mix.map((o) => <i key={o.id} style={{ width: `${(o.n / total) * 100}%`, background: o.color }} />)}
            </div>
            <div className="rs-mix-key">
              {mix.map((o) => <span key={o.id}><i style={{ background: o.color }} />{o.label} {Math.round((o.n / total) * 100)}%</span>)}
            </div>
          </div>
        )}
        {children && (
          <>
            <div className="rs-eyebrow">Headline numbers · {picked.label}</div>
            {children}
          </>
        )}
      </div>
    </section>
  );
}
