/**
 * The set-up's zone-demand screens, after "Tell us about the store":
 * - DemandLoading: while the AI estimates each zone's pull (its real stages, searches and sources);
 * - DemandReview: every zone's pull from 1 to 10, strongest first, to adjust and confirm.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, Globe, Info, RotateCcw } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { isCheckoutCategory, isCheckoutZone } from '../domain/checkoutArea';
import { PULL_MAX, PULL_MIN, pullLabel } from '../domain/categories';
import { estimateChecked } from '../domain/categoryEstimate';
import type { Category, Zone } from '../domain/types';
import { siteOf, useCategoryEstimate, useEstimateSteps } from '../editor/useCategoryEstimate';
import { formShare, usePullSetter } from '../editor/StoreCategories';
import { useProject } from '../store/projectStore';
import { reviewZoneColour } from './FloorPlanPreview';
import { PlanCard } from './PlanCard';
import { cx } from './ui';

const enter = { duration: 0.28, ease: [0.23, 1, 0.32, 1] as const };

/** Where the estimate is, from the stages the backend sends: 0 read, 1 research, 2 estimate, 3 done. */
function useEstimatePhase() {
  const steps = useEstimateSteps();
  const est = useCategoryEstimate();
  const stage = [...steps].reverse().find((s) => s.type === 'stage');
  const text = stage?.type === 'stage' ? stage.text : '';
  const done = !est.estimating && !est.stale;
  const phase = done ? 3 : /Estimating|Checking/.test(text) ? 2 : 1;
  const searches = steps.filter((s) => s.type === 'search').length;
  const sources = [...new Map(steps.flatMap((s) => (s.type === 'source' ? [[s.url, s] as const] : []))).values()];
  return { phase, checking: /Checking/.test(text), searches, sources, done };
}

export function DemandLoading({ zoneCount, fromForm, onDone, onCancel }: { zoneCount: number; fromForm: boolean; onDone: () => void; onCancel: () => void }) {
  const reduceMotion = useReducedMotion();
  const { phase, checking, searches, sources, done } = useEstimatePhase();
  const [showSources, setShowSources] = useState(false);
  // Stay at least a moment, so the screen reads as a step and not a flash, then move on by itself.
  const shownAt = useRef(Date.now());
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(onDone, Math.max(0, 1400 - (Date.now() - shownAt.current)));
    return () => clearTimeout(t);
  }, [done, onDone]);

  const rows: { title: string; sub: string }[] = [
    { title: 'Read your descriptions', sub: `${zoneCount} zone${zoneCount === 1 ? '' : 's'}` },
    { title: phase > 1 ? 'Researched similar stores' : 'Researching similar stores', sub: searches || sources.length ? `${searches} web search${searches === 1 ? '' : 'es'} · ${sources.length} page${sources.length === 1 ? '' : 's'}` : 'Looking for evidence on stores like this one' },
    { title: 'Estimating each zone', sub: checking ? 'Double-checking the numbers' : fromForm ? 'Checking against the client brief' : 'Scoring each zone from 1 to 10' },
    { title: 'Ready to review', sub: 'Nothing is final until you confirm' },
  ];
  const at = done ? 4 : phase; // rows before `at` are done, `at` is running
  return (
    <motion.div key="estimating" className="arch-step dl" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enter}>
      <h1 className="arch-step-title">{done ? 'Zone demand is ready' : 'Estimating zone demand…'}</h1>
      <p className="arch-step-lede">{done ? 'Opening it now.' : 'Usually about a minute. You can leave this page open.'}</p>
      <section className="dl-card" aria-live="polite">
        <ol className="dl-steps">
          {rows.map((r, i) => (
            <li key={r.title} data-state={i < at ? 'done' : i === at ? 'run' : 'todo'}>
              <span className="dl-mark" aria-hidden>{i < at ? <Check size={12} strokeWidth={3} /> : null}</span>
              <div><strong>{r.title}</strong><span>{r.sub}</span></div>
            </li>
          ))}
        </ol>
        {sources.length > 0 && (
          <div className="dl-sources">
            <button type="button" className="uc-link" onClick={() => setShowSources((v) => !v)}>{showSources ? 'Hide sources' : 'See sources'}</button>
            {showSources && (
              <ul>
                {sources.map((s) => s.type === 'source' && (
                  <li key={s.url}><Globe size={12} aria-hidden /><a href={s.url} target="_blank" rel="noreferrer noopener" title={s.url}>{s.title} <span>· {siteOf(s.url)}</span></a></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
      <button type="button" className="dl-cancel" onClick={onCancel}>Cancel and edit descriptions</button>
    </motion.div>
  );
}

interface Row { cat: Category; zones: Zone[]; n: number; colour: string }

/** The source chip of one zone's value. */
function sourceOf(cat: Category, fallback: boolean): { key: 'form' | 'ai' | 'edited' | 'placeholder'; label: string } {
  if (cat.weightEdited) return { key: 'edited', label: 'Edited' };
  if (formShare(cat) || cat.from?.weight?.kind === 'client-form') return { key: 'form', label: 'Client brief' };
  return fallback ? { key: 'placeholder', label: 'Placeholder' } : { key: 'ai', label: 'AI estimate' };
}

export function DemandReview({ onBack, onContinue, blocked }: { onBack: () => void; onContinue: (event: MouseEvent<HTMLElement>) => void; blocked: ReactNode }) {
  const reduceMotion = useReducedMotion();
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const zones = project.floorPlan.zones;
  const est = useCategoryEstimate();
  const setPull = usePullSetter();
  const [hover, setHover] = useState<string | null>(null);
  const fallback = est.estimate?.status === 'default-fallback';

  // One row per category (zones sharing a name share a pull), numbered and coloured as on the plan.
  const rows = useMemo<Row[]>(() => ctx.categories.flatMap((cat) => {
    // Staff areas, and checkout areas (where shoppers pay, not why they come), have no pull.
    if (cat.role === 'staff' || isCheckoutCategory(cat)) return [];
    const zs = zones.filter((z) => z.categoryId === cat.id && !z.staffOnly && !isCheckoutZone(z));
    if (!zs.length) return [];
    const i = zones.indexOf(zs[0]);
    return [{ cat, zones: zs, n: i + 1, colour: reviewZoneColour(i) }];
  }), [ctx.categories, zones]);
  // Strongest first, in the order they arrived: dragging a slider does not make rows jump.
  const [order] = useState(() => [...rows].sort((a, b) => b.cat.weight - a.cat.weight).map((r) => r.cat.id));
  const sorted = [...rows].sort((a, b) => (order.indexOf(a.cat.id) + 1 || 999) - (order.indexOf(b.cat.id) + 1 || 999));
  const top = [...rows].sort((a, b) => b.cat.weight - a.cat.weight).slice(0, 3);
  const busy = est.estimating || est.stale;

  const go = (event: MouseEvent<HTMLElement>) => {
    if (!estimateChecked(ctx)) useProject.getState().confirmCategoryEstimate();
    onContinue(event);
  };

  return (
    <motion.div key="demand" className="arch-step sd dr" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enter}>
      <header className="sd-head dr-head">
        <div>
          <button type="button" className="sp-back" onClick={onBack}><ArrowLeft size={14} /> Edit descriptions</button>
          <h1 className="arch-step-title">Your zone demand</h1>
          <p className="arch-step-lede">How strongly each zone draws shoppers, from 1 to 10. Drag to adjust.</p>
        </div>
        <div className="dr-legend" aria-label="Where each value comes from">
          <span data-src="form">Client brief</span><span data-src="ai">AI estimate</span><span data-src="edited">Edited</span>
        </div>
      </header>

      <div className="sd-main">
        {fallback && <p className="sd-tip"><Info size={14} /> <span><b>The AI was unavailable,</b> so these are placeholders. Check each one, or try again.</span></p>}
        {!!est.estimate?.warnings.length && !busy && (
          <ul className="dr-warn">{est.estimate.warnings.map((w) => <li key={w}><Info size={12} /> {w}</li>)}</ul>
        )}
        <section className={cx('sd-card dr-list', busy && 'is-busy')}>
          {sorted.map(({ cat, zones: zs, n, colour }) => {
            const v = Math.round(cat.weight);
            const src = sourceOf(cat, fallback);
            const label = pullLabel(v);
            return (
              <div key={cat.id} className="dr-row" data-hot={hover && zs.some((z) => z.id === hover) ? '' : undefined} onMouseEnter={() => setHover(zs[0].id)} onMouseLeave={() => setHover(null)}>
                <div className="dr-top">
                  <span className="sd-n" style={{ background: colour }}>{n}</span>
                  <strong>{zs.length > 1 ? `${cat.name} (${zs.length} zones)` : zs[0].name}</strong>
                  {cat.role && cat.role !== 'service' && <span className="dr-chip">{cat.role === 'destination' ? 'Destination' : 'Impulse'}</span>}
                  <span className="dr-chip" data-src={src.key}>{src.label}</span>
                  <span className="dr-val" data-level={label}><b>{v}</b> {label}</span>
                </div>
                <input
                  type="range"
                  className="dr-range"
                  min={PULL_MIN}
                  max={PULL_MAX}
                  step={1}
                  value={v}
                  disabled={busy}
                  aria-label={`${cat.name} pull, 1 to 10`}
                  style={{ '--p': `${((v - PULL_MIN) / (PULL_MAX - PULL_MIN)) * 100}%` } as CSSProperties}
                  onChange={(e) => setPull(cat.id, Number(e.target.value))}
                />
                {(zs[0].description?.trim() || cat.rationale) && <p className="dr-desc">{zs[0].description?.trim() || cat.rationale}</p>}
              </div>
            );
          })}
        </section>

        <div className="sd-foot">
          <button type="button" className="arch-back" onClick={onBack}><ArrowLeft size={13} /> Edit descriptions</button>
          <div className="dr-foot-right">
            <button type="button" className="arch-link dr-again" disabled={est.estimating || !est.ready} title="Ask the AI again. Values you set go back to the AI’s." onClick={() => {
              const store = useProject.getState();
              store.setCategories(ctx.categories.map((c) => ({ ...c, weightEdited: false })), ctx.weightSource);
              void est.rerun();
            }}><RotateCcw size={12} /> Re-estimate</button>
            <button type="button" className="nz-go" disabled={busy || !!blocked} onClick={go}>Continue to shoppers <ArrowRight size={15} /></button>
          </div>
        </div>
        {blocked && <p className="landing-scale-hint sd-hint"><Info size={12} /> {blocked}</p>}
      </div>

      <aside className="sd-rail">
        <PlanCard fp={project.floorPlan} cats={ctx.categories} showZones paletteZones highlight={hover} />
        {top.length > 0 && (
          <section className="sd-card dr-top3">
            <span className="sd-kicker">Main draws</span>
            <ol>
              {top.map((r) => (
                <li key={r.cat.id}><span className="sd-n" style={{ background: r.colour }}>{r.n}</span><span>{r.zones[0].name}</span><b>{Math.round(r.cat.weight)}<i>/10</i></b></li>
              ))}
            </ol>
          </section>
        )}
      </aside>
    </motion.div>
  );
}
