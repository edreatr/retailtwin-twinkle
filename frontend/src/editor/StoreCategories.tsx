import { isCheckoutCategory } from '../domain/checkoutArea';
import { Check, Globe, Pencil, RotateCcw, Search } from 'lucide-react';
import { SourceChip } from '../components/SourceChip';
import { useEffect, type CSSProperties } from 'react';
import { InfoTip, SourceIcon } from '../components/InfoTip';
import { Button, cx, Swatch } from '../components/ui';
import { demandSource, demandState, estimateChecked, type DemandState } from '../domain/categoryEstimate';
import { PULL_MAX, PULL_MIN, pullLabel } from '../domain/categories';
import { designProgress } from '../domain/progress';
import type { Category, StoreContext, Zone } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { openStep } from './flowState';
import { siteOf, useCategoryEstimate, useEstimateSteps } from './useCategoryEstimate';
import { PixelLoader } from '../components/Activity';

/**
 * Zone demand: how much shoppers want what each zone holds. The AI estimates every zone's pull, browse time and stop
 * rate by itself (from the zone's name and description, and the store type); the designer reviews the estimate in the
 * Design page's "Zone demand" step, can change any pull, and confirms it before continuing to Scenario.
 */

const STATE_TEXT: Record<DemandState, { label: string; title: string }> = {
  waiting: { label: 'Waiting', title: 'Waiting for the AI estimate (every zone needs a name or description first)' },
  estimated: { label: 'Estimated', title: 'Estimated by the AI. Not reviewed yet.' },
  placeholder: { label: 'Placeholder', title: 'The AI was unavailable, so this is a placeholder. Not reviewed yet.' },
  edited: { label: 'Your value', title: 'A value you set. Confirm zone demand to use it.' },
  reviewed: { label: 'Reviewed', title: 'You reviewed and confirmed this value.' },
};

const CONFIDENCE_TEXT = {
  low: 'Low: no specific evidence for this zone',
  medium: 'Medium: some evidence, but not from your store',
  high: 'High: set by your own information',
} as const;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** The "Source" part of a zone's info tip: who set the value, what the AI read to estimate it, and what it cited. */
/**
 * While the AI researches the zones: what it is doing now, and a running log of every web search it sent (the real
 * query) and every page those searches found, linked, so it is plain the estimate is built from real sources.
 */
function EstimateLog() {
  const steps = useEstimateSteps();
  const stage = [...steps].reverse().find((s) => s.type === 'stage');
  const searches = steps.filter((s) => s.type === 'search').length;
  const pages = new Set(steps.flatMap((s) => (s.type === 'source' ? [s.url] : []))).size;
  const log = steps.filter((s) => s.type !== 'stage');
  return (
    <div className="mt-3 rounded-lg border border-line bg-panel px-3 py-2.5" aria-live="polite">
      <div className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
        <PixelLoader /> {stage?.type === 'stage' ? stage.text : 'Starting the research'}…
      </div>
      <div className="mt-1 text-[11.5px] text-mute">
        {searches} web search{searches === 1 ? '' : 'es'} · {pages} page{pages === 1 ? '' : 's'} found so far · usually about a minute
      </div>
      {log.length > 0 && (
        <ol className="mt-2 max-h-52 space-y-1 overflow-y-auto border-t border-line pt-2 text-[12px]">
          {log.map((s, i) => (
            <li key={i} className="flex min-w-0 items-start gap-1.5">
              {s.type === 'search' ? (
                <>
                  <Search size={12} className="mt-0.5 shrink-0 text-accent-ink" aria-hidden />
                  <span className="min-w-0 text-ink-2">Searched <b className="font-medium text-ink">“{s.query}”</b></span>
                </>
              ) : s.type === 'source' ? (
                <>
                  <Globe size={12} className="mt-0.5 shrink-0 text-faint" aria-hidden />
                  <a href={s.url} target="_blank" rel="noreferrer noopener" className="min-w-0 truncate text-ink-2 underline-offset-2 hover:text-ink hover:underline" title={s.url}>
                    {s.title} <span className="text-faint">· {siteOf(s.url)}</span>
                  </a>
                </>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** The data mark beside a zone's value: a stack of records (where the number comes from), with the count of web sources. */
function SourceMark({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold tabular-nums" aria-hidden>
      <SourceIcon size={12} />
      {count > 0 && <span>{count}</span>}
    </span>
  );
}

function DemandSourceInfo({ cat, ctx }: { cat: Category; ctx: StoreContext }) {
  const s = demandSource(cat, ctx);
  return (
    <span className="block border-t border-line pt-2 text-[11.5px] leading-snug first:border-t-0 first:pt-0">
      <span className="block text-[10.5px] font-semibold uppercase tracking-wide text-mute">Source</span>
      <span className="mt-1 block text-ink">
        {s.origin === 'designer' ? (
          <><b className="font-semibold">Your value.</b> {s.aiEstimated ? 'The note above is the AI’s reasoning for its own estimate.' : 'You set it while the AI was unavailable.'}</>
        ) : s.origin === 'placeholder' ? (
          <><b className="font-semibold">Placeholder.</b> The AI was unavailable, so this zone starts at a typical 5. Nothing was estimated.</>
        ) : (
          <><b className="font-semibold">AI estimate</b>{s.model && <> · <span className="font-mono text-[10.5px]">{s.model}</span></>}{s.date && <> · {s.date}</>}</>
        )}
      </span>
      {s.aiEstimated && (
        <>
          <span className="mt-2 block text-mute">What you entered:</span>
          <span className="mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
            {s.inputs.map((i) => (
              <span key={i.label} className="contents">
                <span className="text-mute">{i.label}</span>
                <span className="min-w-0 break-words text-ink-2">{i.value}</span>
              </span>
            ))}
          </span>
          <span className="mt-2 block text-ink-2">
            {s.published.length ? (
              <>
                <span className="block text-mute">{s.published.some((p) => p.url) ? 'Evidence the AI found on the web:' : 'Named by the AI (not checked):'}</span>
                <span className="mt-1 block space-y-1.5">
                  {s.published.map((p) => (
                    <span key={p.url ?? p.title} className="block">
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-medium text-ink underline decoration-current/30 underline-offset-2 hover:decoration-current">{p.title}</a>
                      ) : (
                        <span className="font-medium text-ink">{p.title}</span>
                      )}
                      {p.url && <span className="ml-1 text-[10.5px] text-mute">{hostOf(p.url)}</span>}
                      {p.quote && <span className="mt-0.5 block border-l-2 border-line pl-2 italic text-ink-2">“{p.quote}”</span>}
                    </span>
                  ))}
                </span>
              </>
            ) : (
              <>No web source found for this zone: this is the model’s general knowledge of retail, not data measured in your store.</>
            )}
          </span>
          {s.usedDesignerInfo && <span className="mt-1 block text-ink-2">Your own information was used, and it outranks general knowledge.</span>}
          {s.confidence && <span className="mt-1 block text-ink-2"><span className="text-mute">Confidence:</span> {CONFIDENCE_TEXT[s.confidence]}</span>}
        </>
      )}
    </span>
  );
}

/**
 * One zone's pull as a small pill. Unreviewed values (AI estimates and placeholders) have a dashed outline; values the
 * designer set a solid one; confirmed values are filled with a tick. `withLabel` adds the state in words.
 */
export function DemandValue({ cat, withLabel, stateOnly, className }: { cat: Pick<Category, 'weight' | 'weightEdited'>; withLabel?: boolean; /** The state in words, without the number (when the number is shown next to it). */ stateOnly?: boolean; className?: string }) {
  const ctx = useProject((s) => s.project.context);
  const state = demandState(cat, ctx);
  const v = Math.round(cat.weight);
  const t = STATE_TEXT[state];
  if (state === 'waiting') {
    return <span title={t.title} className={cx('tnum inline-flex h-5 items-center rounded-full px-1.5 text-[11px] text-mute', className)}>{stateOnly ? t.label : '–/10'}</span>;
  }
  return (
    <span
      title={t.title}
      className={cx(
        'tnum inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-[11px] font-medium',
        state === 'reviewed' ? 'border-ok/30 bg-ok-soft text-ink' : state === 'edited' ? 'border-accent/70 text-ink' : 'border-dashed border-warn/80 text-ink-2',
        className,
      )}
    >
      {state === 'reviewed' && <Check size={10} strokeWidth={3} className="text-ok" />}
      {state === 'edited' && <Pencil size={9} className="text-accent-ink" />}
      {stateOnly ? <span className="font-normal">{t.label}</span> : <>{v}/10</>}
      {withLabel && !stateOnly && <span className="font-normal text-ink-2">· {t.label}</span>}
      {!withLabel && !stateOnly && <span className="sr-only">{t.label}</span>}
    </span>
  );
}

const ROLE_TEXT: Record<NonNullable<Category['role']>, string> = { destination: 'Destination', impulse: 'Impulse', service: 'Service', staff: 'Staff only' };
const mins = (s: number) => `${+(s / 60).toFixed(1)}`;

/** The client form's share of sales behind a zone's pull (its `from`, which keeps the client's %), or undefined. */
export const formShare = (cat: Pick<Category, 'from'>) => {
  const w = cat.from?.weight;
  return w?.kind === 'client-form' && w.raw && w.field?.endsWith('share_pct') ? w : undefined;
};

/**
 * A zone's form facts when they were pre-filled (client form) or set by the designer, each with its chip: the brands
 * sold in it (from `zones`, the category's zones), the client's share of sales next to the pull it became, browse time
 * and role.
 */
export function ZoneFormFacts({ cat, zones = [] }: { cat: Category; zones?: Zone[] }) {
  const f = cat.from;
  const dwell = f?.dwellBaseline && cat.dwellBaseline;
  const role = f?.role && cat.role;
  const share = formShare(cat);
  const branded = zones.filter((z) => z.brands?.length);
  const brands = [...new Set(branded.flatMap((z) => z.brands ?? []))];
  if (!dwell && !role && !share && !brands.length) return null;
  const r = cat.dwellRange;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-mute">
      {brands.length > 0 && (
        <span className="flex min-w-0 basis-full flex-wrap items-center gap-x-1 gap-y-0.5">
          Brands <span className="min-w-0 break-words text-ink-2">{brands.join(', ')}</span> <SourceChip from={branded[0].from?.brands} />
        </span>
      )}
      {share && <span className="flex items-center gap-1">Share of sales <span className="tnum text-ink-2">{share.raw} %</span> → pull {Math.round(cat.weight)} <SourceChip from={share} /></span>}
      {dwell && <span className="flex items-center gap-1">Browse time <span className="tnum text-ink-2">{r ? `${mins(r.low)}–${mins(r.high)}` : mins(dwell.value)} min</span> <SourceChip from={f.dwellBaseline} /></span>}
      {role && <span className="flex items-center gap-1">Role <span className="text-ink-2">{ROLE_TEXT[role]}</span> <SourceChip from={f.role} /></span>}
    </div>
  );
}

/** The "Zone demand" step: what a pull means, each zone's pull (a 1-10 slider), and Confirm zone demand. */
export function DemandStep() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const store = useProject.getState();
  // Checkout areas (Cashier, Checkout, Till…) are where shoppers pay, not why they come: no pull to set.
  const cats = ctx.categories.filter((c) => !isCheckoutCategory(c));
  const p = designProgress(project);
  const est = useCategoryEstimate();
  const checked = estimateChecked(ctx);
  const busy = est.estimating || est.stale;
  // Pointing at a zone's row lights the zone up on the plan.
  const setHoverIds = useEditor((s) => s.setHoverIds);
  const zonesOf = (catId: string) => project.floorPlan.zones.filter((z) => z.categoryId === catId).map((z) => z.id);
  useEffect(() => () => setHoverIds([]), [setHoverIds]);
  // A pull is the zone's own 1-10 score: changing one never moves the others.
  const setPull = (id: string, v: number) => {
    const w = Math.max(PULL_MIN, Math.min(PULL_MAX, Math.round(v)));
    store.setCategories(ctx.categories.map((c) => (c.id === id ? { ...c, weight: w, weightEdited: true } : c)), ctx.weightSource);
  };

  if (!p.storeType || !p.zones) {
    return (
      <div className="rounded-lg bg-sunken px-3 py-2.5 text-[12.5px] leading-snug text-ink-2">
        {!p.storeType ? 'Choose the store type first.' : 'Name every zone first.'} The AI needs both to estimate demand.
        <Button size="sm" className="mt-2 w-full" onClick={() => openStep(!p.storeType ? 'storeType' : 'zones')}>
          {!p.storeType ? 'Go to Store type' : 'Go to Zones'}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <p className="text-[12.5px] leading-relaxed text-ink-2">
        <b className="font-semibold text-ink">Pull</b> is how strongly a zone draws shoppers in this type of store: <b className="font-semibold text-ink">1</b> rarely visited, <b className="font-semibold text-ink">10</b> the main reason people come.
        The AI estimated each one from the zone’s name and description. Adjust any that look wrong, then confirm.
      </p>

      {est.estimating && <EstimateLog />}

      <ul className={cx('mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line transition-opacity', busy && 'opacity-50')}>
        {cats.map((c) => {
          const v = Math.round(c.weight);
          const state = demandState(c, ctx);
          // The track fills in the zone's colour up to the value; paler while it is an unreviewed estimate.
          const fill = state === 'estimated' || state === 'placeholder' ? `color-mix(in srgb, ${c.color} 50%, white)` : c.color;
          const rangeStyle = { '--c': fill, '--p': `${((v - PULL_MIN) / (PULL_MAX - PULL_MIN)) * 100}%` } as CSSProperties;
          return (
            <li key={c.id} className="px-3 py-2.5 transition-colors hover:bg-sunken/50" onMouseEnter={() => setHoverIds(zonesOf(c.id))} onMouseLeave={() => setHoverIds([])}>
              {/* The row wraps and the name keeps room for a whole word, so a narrow row moves the chips to the next line
                  instead of breaking the name mid-word ("Men's Groomi / ng"); only a word too long for that breaks. */}
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <Swatch color={c.color} />
                <span className="min-w-[8rem] flex-1 break-words text-[12.5px] font-medium leading-snug text-ink" title={c.name}>{c.name}</span>
                {c.rationale && (
                  <InfoTip
                    label={`Where ${c.name}'s value comes from${c.references?.length ? ` (${c.references.length} web source${c.references.length === 1 ? '' : 's'})` : ''}`}
                    size={12}
                    width={340}
                    icon={<SourceMark count={c.references?.length ?? 0} />}
                  >
                    {ctx.categoryEstimate?.status === 'ai-suggested' && <span className="mb-2.5 block text-ink-2">{c.rationale}</span>}
                    <DemandSourceInfo cat={c} ctx={ctx} />
                  </InfoTip>
                )}
                {/* The client's share of sales shows below with its chip; other pre-filled pulls (a service zone) chip here. */}
                {!formShare(c) && <SourceChip from={c.from?.weight} />}
                <DemandValue cat={c} stateOnly />
              </div>
              <label className="mt-1.5 flex items-center gap-2.5">
                <span className="sr-only">{c.name} pull, 1 to 10</span>
                <input
                  type="range"
                  min={PULL_MIN}
                  max={PULL_MAX}
                  step={1}
                  value={v}
                  disabled={busy}
                  onChange={(e) => setPull(c.id, Number(e.target.value))}
                  className="dp-range min-w-0 flex-1"
                  style={rangeStyle}
                  onFocus={() => setHoverIds(zonesOf(c.id))}
                  onBlur={() => setHoverIds([])}
                />
                <span className="tnum w-5 text-right text-[13px] font-semibold text-ink">{v}</span>
                <span className="w-14 text-[11.5px] text-mute">{pullLabel(c.weight)}</span>
              </label>
              <ZoneFormFacts cat={c} zones={project.floorPlan.zones.filter((z) => z.categoryId === c.id)} />
            </li>
          );
        })}
      </ul>

      {est.estimate?.status === 'default-fallback' && !busy && (
        <p className="mt-2 text-[11.5px] leading-snug text-ink-2"><b className="font-semibold text-warn">AI unavailable:</b> these are placeholders, so check each one. {est.estimate.error}</p>
      )}
      {est.estimate && !busy && est.estimate.warnings.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[11.5px] leading-snug text-ink-2">
          {est.estimate.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}

      <div className="mt-4 flex items-center gap-2">
        <Button size="sm" variant="ghost" disabled={est.estimating || !est.ready} title="Ask the AI again. Values you set go back to the AI’s." onClick={() => {
          // Re-estimate everything: numbers set by hand go back to the AI too.
          store.setCategories(ctx.categories.map((c) => ({ ...c, weightEdited: false, ...(c.dwellBaseline?.status === 'calibrated' ? { dwellBaseline: undefined } : {}), ...(c.stopMultiplier?.status === 'observed' ? { stopMultiplier: undefined } : {}) })), ctx.weightSource);
          void est.rerun();
        }}>
          <RotateCcw size={13} /> Re-estimate
        </Button>
        {checked ? (
          <span className="ml-auto flex items-center gap-1.5 text-[12.5px] font-medium text-ok"><Check size={14} strokeWidth={3} /> Confirmed</span>
        ) : (
          <Button variant="primary" className="ml-auto" disabled={busy || !est.estimate} onClick={store.confirmCategoryEstimate}>
            <Check size={14} /> Confirm zone demand
          </Button>
        )}
      </div>
    </div>
  );
}

/** Set a zone's pull (its own 1-10 score: changing one never moves the others). */
export function usePullSetter() {
  const ctx = useProject((s) => s.project.context);
  return (id: string, v: number) => {
    const w = Math.max(PULL_MIN, Math.min(PULL_MAX, Math.round(v)));
    useProject.getState().setCategories(ctx.categories.map((c) => (c.id === id ? { ...c, weight: w, weightEdited: true } : c)), ctx.weightSource);
  };
}

/**
 * One zone's pull, for the set-up's zone list (under the zone's name and description): the state and source, the 1-10
 * slider and what the client form said. The zone list supplies the name, so it is not repeated here.
 */
export function ZonePull({ cat, zones }: { cat: Category; zones: Zone[] }) {
  const ctx = useProject((s) => s.project.context);
  const est = useCategoryEstimate();
  const busy = est.estimating || est.stale;
  const setPull = usePullSetter();
  const v = Math.round(cat.weight);
  const state = demandState(cat, ctx);
  const fill = state === 'estimated' || state === 'placeholder' ? `color-mix(in srgb, ${cat.color} 50%, white)` : cat.color;
  const rangeStyle = { '--c': fill, '--p': `${((v - PULL_MIN) / (PULL_MAX - PULL_MIN)) * 100}%` } as CSSProperties;
  return (
    <div className={cx('arch-zone-pull transition-opacity', busy && 'opacity-50')}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="text-[11.5px] font-medium text-ink-2">Pull</span>
        {cat.rationale && (
          <InfoTip label={`Where ${cat.name}'s value comes from${cat.references?.length ? ` (${cat.references.length} web source${cat.references.length === 1 ? '' : 's'})` : ''}`} size={12} width={340} icon={<SourceMark count={cat.references?.length ?? 0} />}>
            {ctx.categoryEstimate?.status === 'ai-suggested' && <span className="mb-2.5 block text-ink-2">{cat.rationale}</span>}
            <DemandSourceInfo cat={cat} ctx={ctx} />
          </InfoTip>
        )}
        {!formShare(cat) && <SourceChip from={cat.from?.weight} />}
        <DemandValue cat={cat} stateOnly />
      </div>
      <label className="mt-1 flex items-center gap-2.5">
        <span className="sr-only">{cat.name} pull, 1 to 10</span>
        <input type="range" min={PULL_MIN} max={PULL_MAX} step={1} value={v} disabled={busy} onChange={(e) => setPull(cat.id, Number(e.target.value))} className="dp-range min-w-0 flex-1" style={rangeStyle} />
        <span className="tnum w-5 text-right text-[13px] font-semibold text-ink">{v}</span>
        <span className="w-14 text-[11.5px] text-mute">{pullLabel(cat.weight)}</span>
      </label>
      <ZoneFormFacts cat={cat} zones={zones} />
    </div>
  );
}

/** Under the set-up's zone list once demand is asked for: the AI's progress, its notes, Re-estimate and Confirm. */
export function DemandActions() {
  const ctx = useProject((s) => s.project.context);
  const store = useProject.getState();
  const est = useCategoryEstimate();
  const checked = estimateChecked(ctx);
  const busy = est.estimating || est.stale;
  return (
    <div className="w-full">
      {est.estimating && <EstimateLog />}
      {est.estimate?.status === 'default-fallback' && !busy && (
        <p className="mt-2 text-[11.5px] leading-snug text-ink-2"><b className="font-semibold text-warn">AI unavailable:</b> these are placeholders, so check each one. {est.estimate.error}</p>
      )}
      {est.estimate && !busy && est.estimate.warnings.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[11.5px] leading-snug text-ink-2">{est.estimate.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" variant="ghost" disabled={est.estimating || !est.ready} title="Ask the AI again. Values you set go back to the AI’s." onClick={() => {
          store.setCategories(ctx.categories.map((c) => ({ ...c, weightEdited: false, ...(c.dwellBaseline?.status === 'calibrated' ? { dwellBaseline: undefined } : {}), ...(c.stopMultiplier?.status === 'observed' ? { stopMultiplier: undefined } : {}) })), ctx.weightSource);
          void est.rerun();
        }}>
          <RotateCcw size={13} /> Re-estimate
        </Button>
        {checked ? (
          <span className="ml-auto flex items-center gap-1.5 text-[12.5px] font-medium text-ok"><Check size={14} strokeWidth={3} /> Confirmed</span>
        ) : (
          <Button variant="primary" className="ml-auto" disabled={busy || !est.estimate} onClick={store.confirmCategoryEstimate}><Check size={14} /> Confirm zone demand</Button>
        )}
      </div>
    </div>
  );
}
