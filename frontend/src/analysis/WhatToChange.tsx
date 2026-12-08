import { AlertTriangle, ArrowRight, Ban, CheckCircle2, ChevronDown, EyeOff, Lightbulb, Map as MapIcon, Scale, Users, Wand2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { goto } from '../components/AppShell';
import { ArchPlan } from '../components/ArchPlan';
import { cx } from '../components/ui';
import { fixtureZone } from '../domain/geometry';
import type { Category, FloorPlan, SimulationResult } from '../domain/types';
import { niceName, topCells, type DesignNote, type Priority } from './analysis';
import { PICK } from './ShopperMap';
import { placeWords } from './where';

/** The three importance levels, most urgent first: a colour, and what the level means in one line. */
const LEVELS: { id: Priority; label: string; meaning: string; color: string; soft: string }[] = [
  { id: 'high', label: 'High priority', meaning: 'Shoppers are blocked or turned away. Fix these first.', color: '#c0392b', soft: 'rgba(192, 57, 43, 0.08)' },
  { id: 'medium', label: 'Medium priority', meaning: 'Shoppers miss things they would want.', color: '#d27d12', soft: 'rgba(210, 125, 18, 0.08)' },
  { id: 'low', label: 'Low priority', meaning: 'Worth a look.', color: '#6b7380', soft: 'rgba(107, 115, 128, 0.07)' },
];

export type Kind = 'crowd' | 'cold' | 'fewer' | 'more' | 'hotspot' | 'unreachable' | 'other';

export const kindOfNote = (n: DesignNote): Kind =>
  n.id.startsWith('crowd-') ? 'crowd' : n.id.startsWith('cold-') ? 'cold' : n.id.startsWith('gap-') ? (n.priority === 'low' ? 'more' : 'fewer') : n.id === 'hotspot' ? 'hotspot' : n.id === 'unreachable' ? 'unreachable' : 'other';

/** How each kind looks, what to call one or many, and one short thing to try (said once per card). */
export const KIND: Record<Kind, { label: string; icon: ReactNode; tint: string; one: (x: string) => string; many: (n: number) => string; tryText?: string }> = {
  crowd: { label: 'Too crowded', icon: <Users size={16} aria-hidden />, tint: 'bg-warn-soft text-warn', one: (x) => `${x} gets too crowded`, many: (n) => `${n} fixtures get too crowded`, tryText: 'Give it more room: widen the aisle in front, or swap it with a quieter spot.' },
  cold: { label: 'Hard to find', icon: <EyeOff size={16} aria-hidden />, tint: 'bg-accent-soft text-accent-ink', one: (x) => `Few shoppers walk past ${x}`, many: (n) => `${n} fixtures few shoppers walk past`, tryText: 'Move onto a busier path, or keep it for products people look for anyway.' },
  fewer: { label: 'Quieter than expected', icon: <Scale size={16} aria-hidden />, tint: 'bg-accent-soft text-accent-ink', one: (x) => `${x} is quieter than expected`, many: (n) => `${n} categories are quieter than expected`, tryText: 'Move it nearer the entrance or onto a busier path.' },
  more: { label: 'Busier than expected', icon: <Scale size={16} aria-hidden />, tint: 'bg-sunken text-ink-2', one: (x) => `${x} is busier than expected`, many: (n) => `${n} categories are busier than expected`, tryText: 'Shoppers pass it anyway. Good for impulse buys; no change needed.' },
  hotspot: { label: 'Busiest spot', icon: <Users size={16} aria-hidden />, tint: 'bg-warn-soft text-warn', one: (x) => `Busiest spot: ${x}`, many: (n) => `${n} busy spots`, tryText: 'Widen the aisle here, or move a nearby fixture back.' },
  unreachable: { label: "Can't be reached", icon: <Ban size={16} aria-hidden />, tint: 'bg-bad-soft text-bad', one: (x) => x, many: (n) => `${n} fixtures can't be reached`, tryText: 'Open a way to it, or turn it to face an aisle.' },
  other: { label: 'Check the layout', icon: <AlertTriangle size={16} aria-hidden />, tint: 'bg-bad-soft text-bad', one: (x) => x, many: (n) => `${n} things to check` },
};

/** One thing a card points at on the plan. */
export interface Item {
  note: DesignNote;
  /** Plain words: "Display in men's grooming · back left". */
  label: string;
  objIds: string[];
  zoneIds: string[];
  point?: { x: number; y: number };
}

/** "Display 22" → "Display": the pin number on the little map identifies it. */
const kindWord = (name: string) => niceName(name).replace(/\s*\d+$/, '').trim() || 'Fixture';

export function itemOf(n: DesignNote, r: SimulationResult, plan: FloorPlan, cats: Category[]): Item {
  const k = kindOfNote(n);
  const byId = new Map(plan.objects.map((o) => [o.id, o]));
  const catName = (id: string) => cats.find((c) => c.id === id)?.name ?? 'this category';
  if (k === 'crowd' || k === 'cold') {
    const id = n.id.slice(n.id.indexOf('-') + 1);
    const o = byId.get(id);
    const z = o ? fixtureZone(o, plan.zones) : undefined;
    return { note: n, label: o ? `${kindWord(o.name)}${z ? ` in ${z.name}` : ''} · ${placeWords(o, plan)}` : n.finding, objIds: o ? [id] : [], zoneIds: [] };
  }
  if (k === 'fewer' || k === 'more') {
    const cat = n.id.slice(4);
    const zones = plan.zones.filter((z) => z.categoryId === cat);
    return { note: n, label: `${catName(cat)}${zones[0] ? ` (${placeWords(zones[0], plan)})` : ''}`, objIds: [], zoneIds: zones.map((z) => z.id) };
  }
  if (k === 'hotspot') {
    const hot = topCells(r, 'congestion', 1)[0];
    const z = hot ? plan.zones.find((zz) => zz.id === fixtureZoneOfPoint(hot, plan)) : undefined;
    return { note: n, label: hot ? `${z ? `${z.name} · ` : ''}${placeWords(hot, plan)}` : n.finding, objIds: [], zoneIds: [], point: hot ? { x: hot.x, y: hot.y } : undefined };
  }
  if (k === 'unreachable') {
    const ids = r.fixtures.filter((f) => f.unreachable).map((f) => f.fixtureId).filter((id) => byId.has(id));
    return { note: n, label: n.finding, objIds: ids, zoneIds: [] };
  }
  return { note: n, label: n.finding, objIds: [], zoneIds: [] };
}

const fixtureZoneOfPoint = (p: { x: number; y: number }, plan: FloorPlan) => fixtureZone({ kind: 'shelf', x: p.x, y: p.y }, plan.zones)?.id;

/** The whole store, small, with numbered pins on what a card is about. */
export function Locator({ plan, cats, items }: { plan: FloorPlan; cats: Category[]; items: Item[] }) {
  const byId = new Map(plan.objects.map((o) => [o.id, o]));
  const pin = Math.max(plan.widthM, plan.depthM) / 28;
  const many = items.length > 1;
  return (
    <div className="soft-canvas-shell overflow-hidden rounded-xl p-1">
      <ArchPlan fp={plan} cats={cats} showZones={false} minimal className="block h-[120px] w-full">
        {items.map((it, i) => (
          <g key={it.note.id}>
            {it.zoneIds.map((zid) => {
              const z = plan.zones.find((x) => x.id === zid);
              if (!z) return null;
              return z.polygon?.length ? (
                <polygon key={zid} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} fill={PICK} fillOpacity={0.25} stroke={PICK} strokeWidth={pin / 5} />
              ) : (
                <rect key={zid} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} fill={PICK} fillOpacity={0.25} stroke={PICK} strokeWidth={pin / 5} />
              );
            })}
            {[...it.objIds.map((id) => byId.get(id)).filter((o): o is NonNullable<typeof o> => !!o).map((o) => ({ x: o.x, y: o.y })), ...(it.point ? [it.point] : []), ...it.zoneIds.map((zid) => plan.zones.find((z) => z.id === zid)).filter((z): z is NonNullable<typeof z> => !!z).slice(0, 1).map((z) => ({ x: z.x, y: z.y }))].map((p, j) => (
              <g key={j}>
                <circle cx={p.x} cy={p.y} r={pin} fill={PICK} stroke="#fff" strokeWidth={pin / 4} />
                {many && <text x={p.x} y={p.y} fontSize={pin * 1.2} textAnchor="middle" dominantBaseline="central" fontWeight={700} fill="#fff">{i + 1}</text>}
              </g>
            ))}
          </g>
        ))}
      </ArchPlan>
    </div>
  );
}

/**
 * The main outcome of the analysis: changes to try in the next layout, grouped by importance. Similar suggestions
 * share one card (said once, with numbered pins); each card shows where things are on a small map of the store and
 * in plain words, since nobody knows which one "Display 22" is.
 */
export function WhatToChange({ notes, attractivenessOn, onShow, r, plan, cats }: {
  notes: DesignNote[];
  attractivenessOn: boolean;
  onShow: (note: DesignNote) => void;
  r: SimulationResult;
  plan: FloorPlan;
  cats: Category[];
}) {
  return (
    <section id="what-to-change-section" className="wtc scroll-mt-4" aria-labelledby="what-to-change">
      <header className="wtc-head">
        <span className="wtc-head-icon" aria-hidden><Lightbulb size={20} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-white/60">The outcome of this run</p>
          <h2 id="what-to-change" className="mt-0.5 flex items-center gap-2 text-[20px] font-semibold tracking-tight text-white">
            What to change
            {notes.length > 0 && <span className="tnum rounded-full bg-white/15 px-2 py-0.5 text-[12px] font-semibold">{notes.length}</span>}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-white/70">Ideas for your next layout, most urgent first.</p>
        </div>
        {notes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {LEVELS.map((lv) => {
              const n = notes.filter((o) => o.priority === lv.id).length;
              return n ? (
                <span key={lv.id} className="wtc-count">
                  <span className="h-2 w-2 rounded-full" style={{ background: lv.color }} aria-hidden />
                  <b className="tnum">{n}</b> {lv.id}
                </span>
              ) : null;
            })}
            <button type="button" onClick={() => goto('generate')} title="Make a new layout from these fixes" className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-ink transition-transform hover:translate-x-0.5">
              New layout <ArrowRight size={14} aria-hidden />
            </button>
          </div>
        )}
      </header>
      <div className="wtc-body">
      {notes.length ? (
        <div className="space-y-4">
          {LEVELS.map((lv) => {
            const level = notes.filter((o) => o.priority === lv.id);
            if (!level.length) return null;
            // One card per kind of problem at this level.
            const groups = new Map<Kind, DesignNote[]>();
            for (const n of level) groups.set(kindOfNote(n), [...(groups.get(kindOfNote(n)) ?? []), n]);
            return (
              <section key={lv.id} className="rounded-2xl px-3 py-3" style={{ background: lv.soft }} aria-label={lv.label}>
                <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 px-1">
                  <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold text-white" style={{ background: lv.color }}>
                    {lv.label} <span className="tnum rounded-full bg-white/25 px-1.5 text-[11px]">{level.length}</span>
                  </span>
                  <span className="text-[12.5px] text-mute">{lv.meaning}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {[...groups.entries()].map(([k, group]) => (
                    <Card key={`${lv.id}-${k}`} kind={k} items={group.map((n) => itemOf(n, r, plan, cats))} color={lv.color} plan={plan} cats={cats} onShow={onShow} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-xl bg-ok-soft px-4 py-3 text-[13px] text-ink-2">
          <CheckCircle2 size={18} className="shrink-0 text-ok" aria-hidden />
          Nothing stands out: no crowding, no hidden fixtures, and stops follow demand.
        </div>
      )}
      {notes.length > 0 && (
        <button
          type="button"
          onClick={() => goto('generate')}
          className="group mt-4 flex w-full items-center gap-4 rounded-2xl bg-ink px-5 py-4 text-left text-white hover:opacity-95"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15"><Wand2 size={19} aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Ready? Make a new layout from these {notes.length} fix{notes.length === 1 ? '' : 'es'}</span>
            <span className="block text-[12.5px] text-white/70">Pick the ones you want, add your own goals, and the app finds and tests a better layout.</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-ink transition-transform group-hover:translate-x-0.5">Start <ArrowRight size={14} aria-hidden /></span>
        </button>
      )}
      <p className="mt-3 text-[10.5px] leading-relaxed text-faint">
        Based on routes, distance and crowding{attractivenessOn ? ' and the fixture attractiveness you entered' : ''}. Ideas to test, not guarantees.
      </p>
      </div>
    </section>
  );
}

function Card({ kind, items, color, plan, cats, onShow }: { kind: Kind; items: Item[]; color: string; plan: FloorPlan; cats: Category[]; onShow: (n: DesignNote) => void }) {
  const k = KIND[kind];
  const many = items.length > 1;
  const tryText = k.tryText ?? items[0].note.change;
  return (
    <article className="soft-panel-low flex flex-col border-l-4 px-4 py-3.5" style={{ borderLeftColor: color }}>
      <div className="mb-2 flex items-center gap-2">
        <span className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-full', k.tint)}>{k.icon}</span>
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-faint">{k.label}</span>
      </div>
      <Locator plan={plan} cats={cats} items={items} />
      <div className="mt-2.5 text-[13px] font-semibold leading-snug text-ink">{many ? k.many(items.length) : k.one(items[0].label)}</div>
      {many && (
        <ol className="mt-1.5 space-y-0.5">
          {items.map((it, i) => (
            <li key={it.note.id}>
              <button type="button" onClick={() => onShow(it.note)} className="flex w-full items-center gap-2 rounded-lg px-1 py-0.5 text-left text-[12.5px] text-ink-2 hover:bg-sunken/60" title="Show on the map">
                <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9.5px] font-bold text-white" style={{ background: PICK }}>{i + 1}</span>
                <span className="min-w-0 truncate">{it.label}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {tryText && <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2"><b className="text-ink">Try:</b> {tryText}</p>}
      <details className="group mt-1.5">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11.5px] text-mute hover:text-ink-2 [&::-webkit-details-marker]:hidden">
          <ChevronDown size={12} className="transition-transform group-open:rotate-180" aria-hidden /> Why?
        </summary>
        <ul className="mt-1 space-y-1 text-[11.5px] leading-relaxed text-mute">
          {items.map((it, i) => <li key={it.note.id}>{many && <b className="font-semibold">{i + 1}. </b>}{it.note.evidence}</li>)}
        </ul>
      </details>
      {!many && (
        <div className="mt-auto pt-3">
          <button type="button" onClick={() => onShow(items[0].note)} className="inline-flex items-center gap-1.5 rounded-full bg-sunken px-3 py-1 text-[12.5px] font-medium text-ink-2 hover:bg-sunken/70">
            <MapIcon size={12} aria-hidden /> Show on map
          </button>
        </div>
      )}
    </article>
  );
}
