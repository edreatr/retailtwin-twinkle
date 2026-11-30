import { Check, ChevronDown, Info, Loader2, RotateCcw, Tags } from 'lucide-react';
import { useState } from 'react';
import { CatLabel } from '../components/CatLabel';
import { InfoTip } from '../components/InfoTip';
import { Badge, Button, cx, Input, NumberInput, Swatch } from '../components/ui';
import { estimateChecked } from '../domain/categoryEstimate';
import { PULL_MAX, PULL_MIN, pullLabel } from '../domain/categories';
import { useProject } from '../store/projectStore';
import { useCategoryEstimate } from './useCategoryEstimate';

/**
 * What the store sells, and how much shoppers want each category. The AI estimates every category's popularity, browse
 * time and stop rate by itself (from the category, the store type, the location and anything the designer adds); the
 * designer checks the estimate here, can change any number, and confirms it before continuing to Scenario. Categories
 * themselves are named on the zones ("What is sold in this zone?").
 */
export function DemandChips() {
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
    // Sits in the bottom bar (position: relative): one line, the chips scroll sideways; the review opens as a panel
    // floating over the plan's lower part, so the plan keeps its size.
    <div className="flex min-w-0 flex-1 items-center gap-x-3 text-[12.5px]">
      {open && (
        <div className="soft-panel absolute inset-x-0 bottom-full z-30 mb-2 whitespace-normal rounded-xl px-3.5 pb-3 pt-1 shadow-lg">
          <Review />
        </div>
      )}
      <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold text-ink"><Tags size={14} className="text-accent-ink" /> Demand per zone</span>
      <div className="flex min-w-0 flex-1 items-center gap-x-3 overflow-x-auto whitespace-nowrap py-1">
        {cats.map((c) => (
          <span key={c.id} className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-2">
            <CatLabel cat={c} /> <span className="tnum text-mute">{Math.round(c.weight)}/10</span>
          </span>
        ))}
      </div>
      <span className="shrink-0 whitespace-nowrap">{status}</span>
      <button className={cx('flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1 font-medium text-accent-ink', toReview && 'ring-1 ring-warn/60')} onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide' : toReview ? 'Review' : 'Show'} <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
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
  // A pull is the zone's own 1-10 score: changing one never moves the others.
  const setPull = (id: string, v: number) => {
    const w = Math.max(PULL_MIN, Math.min(PULL_MAX, Math.round(v)));
    store.setCategories(cats.map((c) => (c.id === id ? { ...c, weight: w, weightEdited: true } : c)), ctx.weightSource);
  };

  if (!cats.length) return <p className="text-[12px] text-mute">Draw a zone, then name it and describe what is there. The AI then estimates demand for it.</p>;

  return (
    <div className="mt-2 max-h-[50vh] overflow-y-auto pt-1">
      <p className="mb-2 text-[12px] text-mute">
        {est.estimating ? 'The AI is estimating demand for each zone…' : 'How strongly each zone draws shoppers in this type of store, from 1 (rarely) to 10 (the main reason people come). Estimated by AI from the zone’s name and description, before location is applied (that happens in Scenario). Change any score, then confirm.'}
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
        <table className={cx('w-full min-w-[360px] text-[12px]', busy && 'opacity-50')}>
          <thead>
            <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
              <th className="py-1 font-medium">Zone</th>
              <th className="font-medium" title="How strongly this zone draws shoppers, 1 to 10, judged on its own">Pull</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => {
              return (
                <tr key={c.id} className="border-t border-line align-middle">
                  <td className="py-1.5 pr-2">
                    <span className="flex items-center gap-1.5">
                      <Swatch color={c.color} /><span className="font-medium text-ink">{c.name}</span>
                      {c.rationale && (
                        <InfoTip label={`Why the AI estimated ${c.name} this way`} size={12} width={300}>
                          <span className="block text-ink-2">{c.rationale}</span>
                          {!!c.sources?.length && (
                            <span className="mt-1 block text-[11px] text-mute">
                              Sources (as reported, unverified): {c.sources.join('; ')}
                            </span>
                          )}
                        </InfoTip>
                      )}
                    </span>
                    {c.description && <span className="block max-w-[420px] whitespace-normal break-words pl-4 text-[11px] leading-snug text-mute">{c.description}</span>}
                  </td>
                  <td className="pr-2">
                    <span className="flex items-center gap-2">
                      <span className="flex gap-[2px]" aria-hidden>
                        {Array.from({ length: PULL_MAX }, (_, i) => (
                          <span key={i} className="h-2.5 w-1.5 rounded-[2px]" style={{ background: i < Math.round(c.weight) ? c.color : 'var(--color-line)' }} />
                        ))}
                      </span>
                      <NumberInput className="w-16" value={Math.round(c.weight)} min={PULL_MIN} max={PULL_MAX} step={1} decimals={0} onChange={(v) => setPull(c.id, v)} aria-label={`${c.name} pull, 1 to 10`} />
                      <span className="w-[68px] text-[11.5px] text-mute">{pullLabel(c.weight)}</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
        <span className="min-w-0 flex-1 text-[11px] text-faint">Hover <Info size={10} className="inline" /> for the AI’s reason.</span>
        {checked
          ? <span className="flex items-center gap-1 text-[12px] font-medium text-ok"><Check size={13} /> Checked</span>
          : <Button size="sm" variant="primary" disabled={busy || !est.estimate} onClick={store.confirmCategoryEstimate}><Check size={13} /> Looks right</Button>}
      </div>
    </div>
  );
}
