import { BookOpen, ChevronDown, Eye, Footprints, Repeat, Route, ShoppingBag, ShoppingCart, Target, Users, UsersRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { InfoTip } from '../components/InfoTip';
import { cx } from '../components/ui';
import { checkoutShare } from '../domain/checkout';
import { CITATIONS, type CitationKey } from '../domain/model';
import type { StoreContext } from '../domain/types';
import { useProject } from '../store/projectStore';

/**
 * "How the simulation works": the engine's logic in plain words, one step at a time, each with the studies it rests
 * on. No formulas or numbers: those are in Advanced settings on the Scenario page, each with its source and status.
 */
interface Step {
  icon: ReactNode;
  title: string;
  text: string;
  sources: CitationKey[];
  /** Where the store-specific input comes from (not a study): shown as a plain note. */
  input?: string;
  /** A per-zone input whose source is worded from where the project's values really came from (`inputSource`). */
  inputKey?: ZoneInput;
}

type ZoneInput = 'weight' | 'dwellBaseline';
const INPUT_LEAD: Record<ZoneInput, [string, string]> = {
  weight: ['Each zone’s pull (1–10)', 'the AI estimate you checked in Design'],
  dwellBaseline: ['How long each zone holds attention', 'part of the AI estimate in Design'],
};

/** Where the zones' pull or dwell came from: the client form (named), the designer's own numbers, or the AI estimate. */
export function inputSource(ctx: StoreContext, key: ZoneInput): string {
  const [lead, ai] = INPUT_LEAD[key];
  const cats = ctx.categories;
  const form = cats.filter((c) => c.from?.[key]?.kind === 'client-form');
  const user = cats.filter((c) => c.from?.[key]?.kind === 'user' || (key === 'weight' && c.weightEdited && !c.from?.weight));
  const file = ctx.clientForm?.file ?? form[0]?.from?.[key]?.file;
  const parts: string[] = [];
  const n = (k: number) => (k === cats.length ? '' : ` for ${k} zone${k === 1 ? '' : 's'}`);
  if (form.length) parts.push(`from the client form ${file ?? ''}`.trim() + n(form.length));
  if (user.length) parts.push(`your numbers in Design${n(user.length)}`);
  const rest = cats.length - form.length - user.length;
  if (rest > 0 || !parts.length) parts.push(parts.length ? `${ai} for the rest` : ai);
  return `${lead}: ${parts.join('; ')}.`;
}

const STEPS: Step[] = [
  {
    icon: <Users size={16} />,
    title: 'Shoppers arrive',
    text: 'People walk in one at a time at random moments, at the rate set for your scenario, busier at the hours your area is busiest. Wider doors take more of them.',
    sources: ['kleinrock1975'],
    input: 'How many come: the Scenario page (lookup table, or the AI for your own scenario).',
  },
  {
    icon: <ShoppingBag size={16} />,
    title: 'Each has a reason for coming',
    text: 'Every shopper is on one of four missions: a quick trip, a considered purchase, browsing, or a social outing. The mission shapes how focused, curious and unhurried they are.',
    sources: ['babin1994', 'williams1985'],
    input: 'The mix of missions: the Scenario page.',
  },
  {
    icon: <UsersRound size={16} />,
    title: 'Some come together',
    text: 'Many people shop with a friend or family: more at weekends and in leisure stores, fewer in errand stores. A group comes in, walks side by side, stops and leaves together, and needs room for all of them. The number of people stays the same; groups just bundle them.',
    sources: ['moussaid2010', 'zanlungo2015', 'james1953'],
    input: 'Who they come with: built in for each occasion and kind of store, or the AI for your own scenario (Scenario page).',
  },
  {
    icon: <Target size={16} />,
    title: 'They choose where to go',
    text: 'Zones with a stronger pull draw more shoppers, and nearer ones are more likely to be picked. Focused shoppers mind the walk more; browsers hardly mind it.',
    sources: ['huff1963'],
    inputKey: 'weight',
  },
  {
    icon: <Footprints size={16} />,
    title: 'They walk the store',
    text: 'Each takes the shortest clear route around shelves and walls, at a normal walking pace (slower in groups), keeping their personal space and stepping round other people. At a shelf they stand where there is room, keeping a polite distance from strangers.',
    sources: ['hart1968', 'bohannon2011', 'zanlungo2014', 'helbing1995', 'hall1966'],
  },
  {
    icon: <Eye size={16} />,
    title: 'Some things catch their eye',
    text: 'Walking past a shelf can lead to an unplanned stop. Shoppers without a fixed goal stop more often and take more detours; focused shoppers mostly stick to their list.',
    sources: ['inman2004', 'larson2005'],
  },
  {
    icon: <Route size={16} />,
    title: 'Crowds and browsing',
    text: 'A shelf that is already crowded gets skipped, and when it gets busy around them shoppers cut their stay short. Shoppers who are enjoying the trip browse longer at each stop than those who are there to get a job done, and a stop made in passing is a shorter look than one they came for.',
    sources: ['eroglu1990', 'harrell1980', 'babin1994', 'inman2004'],
    inputKey: 'dwellBaseline',
  },
  {
    icon: <ShoppingCart size={16} />,
    title: 'Some go to the checkout',
    text: 'When they are done, shoppers who buy queue at the counter with the shortest expected wait, pay (about a minute each, one at a time), then leave. While they queue they may look at the shelves beside the line. {share} of shoppers buy, picked at random, whatever their reason for coming; a group goes if anyone in it buys. This is not a sales forecast: it shows how the walk to the counter and the queue take people past zones, so moving the counter changes which zones they pass.',
    sources: ['conversion', 'payTime', 'kleinrock1975'],
    input: '{why}',
  },
  {
    icon: <Repeat size={16} />,
    title: 'Results you can trust',
    text: 'A full run repeats your scenario many times (20 unless you change it), like living the same day over with different chance events, and reports the average and the range. When you compare two layouts, both are tested on the very same shoppers, so any difference comes from the layout. A difference only counts when it is bigger than the usual variation between repeats.',
    sources: ['sargent2013'],
  },
];


function Source({ k }: { k: CitationKey }) {
  const c = CITATIONS[k];
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-2">
      {c.short}
      <InfoTip label={`Reference: ${c.short}`} size={11} width={320}>
        <span className="block">{c.full}</span>
      </InfoTip>
    </span>
  );
}

export function HowItWorks() {
  const [open, setOpen] = useState(true);
  const ctx = useProject((s) => s.project.context);
  const share = checkoutShare(ctx);
  const fill = (t: string) => t.replace('{share}', `${Math.round(share.rate * 100)}%`).replace('{why}', `The share: ${share.source === 'ai-suggested' ? `the AI’s estimate for your store type. ${share.why}` : share.why}`);
  const studies = new Set(STEPS.flatMap((s) => s.sources)).size;
  return (
    <section className="soft-panel rounded-[20px] px-4 py-3.5">
      <button className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <BookOpen size={16} className="text-accent-ink" />
        <span className="text-[14px] font-semibold text-ink">How the simulation works</span>
        <span className="text-[12px] text-mute">· every step is based on published research ({studies} studies)</span>
        <ChevronDown size={14} className={cx('ml-auto text-mute transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <>
          <ol className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="soft-panel-low flex flex-col rounded-xl px-3 py-2.5">
                <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-ink">{s.icon}</span>
                  <span className="text-faint">{i + 1}.</span> {s.title}
                </span>
                <p className="mt-1.5 flex-1 text-[12px] leading-relaxed text-ink-2">{fill(s.text)}</p>
                {(s.input || s.inputKey) && <p className="mt-1.5 text-[11px] leading-snug text-mute">{s.inputKey ? inputSource(ctx, s.inputKey) : fill(s.input!)}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-faint">Based on</span>
                  {s.sources.map((k) => <Source key={k} k={k} />)}
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-[11.5px] leading-snug text-mute">
            The research sets <b className="font-medium text-ink-2">how</b> shoppers behave; the exact amounts (how fast, how often, how long) are reasonable starting values, not yet measured in your store.
            Each one, with its source, is listed under Advanced settings on the Scenario page. A day of door counts or a few timed observations is the best way to tune them.
          </p>
        </>
      )}
    </section>
  );
}
