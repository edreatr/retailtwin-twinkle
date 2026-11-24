import { Bot, Check, ChevronDown, Info, Loader2, RotateCcw, Tags } from 'lucide-react';
import { useState } from 'react';
import { CatLabel } from '../components/CatLabel';
import { Badge, Button, cx, Input, NumberInput, Swatch } from '../components/ui';
import { estimateChecked } from '../domain/categoryEstimate';
import { DEFAULT_DWELL_BASELINE } from '../domain/model';
import type { Category } from '../domain/types';
import { STOP_MULT_MAX, STOP_MULT_MIN } from '../sim/inputs';
import { useProject } from '../store/projectStore';
import { useCategoryEstimate } from './useCategoryEstimate';

/**
 * What the store sells, and how much shoppers want each category. The AI estimates every category's popularity, browse
 * time and stop rate by itself (from the category, the store type, the location and anything the designer adds); the
 * designer checks the estimate here, can change any number, and confirms it before continuing to Scenario. Categories
 * themselves are named on the zones ("What is sold in this zone?").
 */
export function StoreCategories() {
  const ctx = useProject((s) => s.project.context);
  const cats = ctx.categories;
  const est = useCategoryEstimate();
  const checked = estimateChecked(ctx);
  const toReview = !!est.estimate && !est.stale && !est.estimating && !checked;
  const [open, setOpen] = useState(false);

  const status = est.estimating
    ? <Badge tone="neutral"><Loader2 size={11} className="mr-1 inline animate-spin" />AI estimating…</Badge>
    : !cats.length
      ? <Badge tone="warn">Draw a zone first</Badge>
      : !est.estimate || est.stale
        ? <Badge tone="warn">{est.ready ? 'Estimate coming…' : 'Name or describe every zone'}</Badge>
        : checked
          ? <Badge tone="ok"><Check size={11} className="mr-1 inline" />Checked</Badge>
          : <Badge tone="warn">Check the estimate</Badge>;

  return (
    // One line under the plan; the review opens as a panel floating over the plan's lower part, so the plan keeps its size.
    <div className={cx('soft-panel-low relative mt-1 rounded-xl border px-3.5 py-2 text-[12.5px]', toReview ? 'border-warn/60' : 'border-transparent')}>
      {open && (
        <div className="soft-panel absolute inset-x-0 bottom-full z-30 mb-2 rounded-xl px-3.5 pb-3 pt-1 shadow-lg">
          <Review />
        </div>
      )}
      <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="flex items-center gap-1.5 font-semibold text-ink"><Tags size={14} className="text-accent-ink" /> Demand per zone</span>
        {status}
        {cats.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <CatLabel cat={c} /> <span className="tnum text-mute">{c.weight.toFixed(0)}%</span>
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1 font-medium text-accent-ink">
          {open ? 'Hide' : toReview ? 'Review' : 'Show'} <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
        </span>
      </button>
    </div>
  );
}

function Review() {
  const ctx = useProject((s) => s.project.context);
  const store = useProject.getState();
  const cats = ctx.categories;
  const est = useCategoryEstimate();
  const checked = estimateChecked(ctx);
  const busy = est.estimating || est.stale;
  // The AI's reason for the row under the pointer (or the last one hovered), shown in a strip under the table.
  const [hoverId, setHoverId] = useState<string | null>(null);
  const shown = cats.find((c) => c.id === hoverId);
  const put = (id: string, patch: Partial<Category>) => store.setCategories(cats.map((q) => (q.id === id ? { ...q, ...patch } : q)), ctx.weightSource);
  // Popularity always totals 100%: the others make room in proportion, so there is never a total to fix by hand.
  const setPopularity = (id: string, v: number) => {
    const w = Math.max(0, Math.min(100, v));
    const rest = cats.filter((c) => c.id !== id).reduce((t, c) => t + c.weight, 0);
    store.setCategories(cats.map((c) => (c.id === id ? { ...c, weight: w, weightEdited: true } : { ...c, weight: rest > 0 ? Math.round(((c.weight / rest) * (100 - w)) * 10) / 10 : (100 - w) / Math.max(1, cats.length - 1) })), ctx.weightSource);
  };
  const mine = 'Set by the designer.';

  if (!cats.length) return <p className="text-[12px] text-mute">Draw a zone, then name it and describe what is there. The AI then estimates demand for it.</p>;

  return (
    <div className="mt-2 max-h-[50vh] overflow-y-auto pt-1">
      <p className="mb-2 text-[12px] text-mute">
        {est.estimating ? 'The AI is estimating how shoppers treat each zone…' : 'Estimated by AI from each zone’s name and description. Change any number, then confirm.'}
      </p>

      <Input
        className="mb-3 h-8 text-[12px]"
        value={ctx.categoryNotes ?? ''}
        maxLength={1500}
        aria-label="Anything you know about your sales (optional)"
        placeholder="Anything you know about your sales? (optional) e.g. powder is half our sales"
        onChange={(e) => store.patchContext({ categoryNotes: e.target.value })}
      />

      <div className="overflow-x-auto">
        <table className={cx('w-full min-w-[520px] text-[12px]', busy && 'opacity-50')}>
          <thead>
            <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
              <th className="py-1 font-medium">Zone</th>
              <th className="font-medium" title="Share of shoppers who come for this zone">Popularity</th>
              <th className="font-medium" title="Time spent at one stop">Browse time</th>
              <th className="font-medium" title="How often passers-by stop, compared with average (1×)">Stops</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => {
              const dwell = c.dwellBaseline ?? DEFAULT_DWELL_BASELINE;
              const mult = c.stopMultiplier?.value ?? 1;
              return (
                <tr key={c.id} className={cx('border-t border-line align-middle transition-colors', hoverId === c.id && c.rationale && 'bg-accent-soft/40')} onPointerEnter={() => setHoverId(c.id)} onFocus={() => setHoverId(c.id)}>
                  <td className="py-1.5 pr-2">
                    <span className="flex items-center gap-1.5">
                      <Swatch color={c.color} /><span className="font-medium text-ink">{c.name}</span>
                      {c.rationale && <Info size={12} className="text-faint" aria-hidden />}
                    </span>
                    {c.description && <span className="block max-w-[260px] truncate pl-4 text-[11px] text-mute" title={c.description}>{c.description}</span>}
                  </td>
                  <td className="pr-2">
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-sunken"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, c.weight)}%`, background: c.color }} /></span>
                      <NumberInput className="w-20" value={c.weight} min={0} max={100} step={1} decimals={0} suffix="%" onChange={(v) => setPopularity(c.id, v)} aria-label={`${c.name} popularity`} />
                    </span>
                  </td>
                  <td className="pr-2">
                    <NumberInput className="w-20" value={dwell.value} min={5} max={600} step={5} decimals={0} suffix="s" onChange={(v) => put(c.id, { dwellBaseline: { value: v, status: 'calibrated', cite: null, note: mine }, dwellRange: undefined })} aria-label={`${c.name} browse time`} />
                  </td>
                  <td className="pr-2">
                    <NumberInput className="w-20" value={mult} min={STOP_MULT_MIN} max={STOP_MULT_MAX} step={0.1} decimals={1} suffix="×" onChange={(v) => put(c.id, { stopMultiplier: { value: Math.min(STOP_MULT_MAX, Math.max(STOP_MULT_MIN, v)), status: 'observed', note: mine } })} aria-label={`${c.name} stops`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-2 min-h-[2.5rem] rounded-lg bg-sunken px-3 py-2 text-[11.5px] leading-snug" aria-live="polite">
        {shown?.rationale ? (
          <>
            <span className="font-semibold text-ink">{shown.name}: </span>
            <span className="text-ink-2">{shown.rationale}</span>
            <span className="text-mute">{shown.confidence ? ` · ${shown.confidence} confidence` : ''}{shown.sources?.length ? ` · Sources (as reported, unverified): ${shown.sources.join('; ')}` : ''}</span>
          </>
        ) : (
          <span className="text-faint"><Bot size={11} className="mr-1 inline" />Hover a zone to see why the AI estimated it this way.</span>
        )}
      </div>
      {est.estimate?.status === 'default-fallback' && !busy && (
        <p className="mt-2 text-[11.5px] text-warn">AI unavailable, so these are placeholders. {est.estimate.error}</p>
      )}
      {est.estimate && !busy && est.estimate.warnings.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[11.5px] leading-snug text-warn">
          {est.estimate.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" disabled={est.estimating || !est.ready} onClick={() => {
          // Re-estimate everything: numbers typed by hand go back to the AI too.
          store.setCategories(cats.map((c) => ({ ...c, weightEdited: false, ...(c.dwellBaseline?.status === 'calibrated' ? { dwellBaseline: undefined } : {}), ...(c.stopMultiplier?.status === 'observed' ? { stopMultiplier: undefined } : {}) })), ctx.weightSource);
          void est.rerun();
        }}>
          <RotateCcw size={13} /> Re-estimate
        </Button>
        <span className="min-w-0 flex-1" />
        {checked
          ? <span className="flex items-center gap-1 text-[12px] font-medium text-ok"><Check size={13} /> Checked</span>
          : <Button size="sm" variant="primary" disabled={busy || !est.estimate} onClick={store.confirmCategoryEstimate}><Check size={13} /> Looks right</Button>}
      </div>
    </div>
  );
}
